const { roomStore } = require('../utils/roomStore');
const { getRandomPrompt } = require('../utils/silenceBreaker');

// Track which socket is in which room
const socketRoomMap = new Map();
// Track silence timers per room
const silenceTimers = new Map();

function resetSilenceTimer(io, roomCode) {
  if (silenceTimers.has(roomCode)) {
    clearTimeout(silenceTimers.get(roomCode));
  }
  const timer = setTimeout(() => {
    const room = roomStore.getRoom(roomCode);
    if (room && room.participants.size >= 2 && room.settings.silenceBreaker) {
      io.to(roomCode).emit('silence:prompt', {
        prompt: getRandomPrompt(),
        timestamp: Date.now()
      });
    }
  }, 12000); // 12 seconds of silence
  silenceTimers.set(roomCode, timer);
}

function setupSocketHandlers(io) {
  io.on('connection', (socket) => {
    console.log(`Socket connected: ${socket.id}`);

    // ─── JOIN ROOM ───
    socket.on('room:join', ({ roomCode, settings = {} }) => {
      const room = roomStore.getRoom(roomCode);
      if (!room) {
        socket.emit('error', { message: 'Room not found', code: 'ROOM_NOT_FOUND' });
        return;
      }
      if (room.isLocked) {
        socket.emit('error', { message: 'Room is locked', code: 'ROOM_LOCKED' });
        return;
      }
      if (room.participants.size >= room.maxParticipants) {
        socket.emit('error', { message: 'Room is full', code: 'ROOM_FULL' });
        return;
      }

      const participant = roomStore.addParticipant(roomCode, socket.id, settings);
      socket.join(roomCode);
      socketRoomMap.set(socket.id, roomCode);

      // Send room state to the joining user
      socket.emit('room:joined', {
        room: roomStore.getRoomInfo(roomCode),
        participant,
        participants: roomStore.getParticipants(roomCode),
        messages: room.messages.slice(-50)
      });

      // Notify others
      socket.to(roomCode).emit('participant:joined', { participant });

      // Reset silence timer
      resetSilenceTimer(io, roomCode);

      console.log(`${participant.name} joined room ${roomCode}`);
    });

    // ─── LEAVE ROOM ───
    socket.on('room:leave', () => {
      handleDisconnect(socket, io);
    });

    // ─── CHAT MESSAGE ───
    socket.on('chat:send', ({ text }) => {
      const roomCode = socketRoomMap.get(socket.id);
      if (!roomCode) return;

      const room = roomStore.getRoom(roomCode);
      if (!room) return;

      const participant = room.participants.get(socket.id);
      if (!participant) return;

      if (!text || text.trim().length === 0 || text.length > 500) return;

      const msg = roomStore.addMessage(roomCode, {
        senderId: participant.id,
        senderName: participant.name,
        senderColor: participant.avatarColor,
        text: text.trim(),
        type: 'text'
      });

      io.to(roomCode).emit('chat:message', msg);
      resetSilenceTimer(io, roomCode);
    });

    // ─── WHISPER (private message) ───
    socket.on('chat:whisper', ({ targetSocketId, text }) => {
      const roomCode = socketRoomMap.get(socket.id);
      if (!roomCode) return;
      const room = roomStore.getRoom(roomCode);
      if (!room) return;
      const sender = room.participants.get(socket.id);
      const target = room.participants.get(targetSocketId);
      if (!sender || !target) return;

      const whisper = {
        id: Date.now().toString(),
        senderId: sender.id,
        senderName: sender.name,
        senderColor: sender.avatarColor,
        text: text.trim(),
        type: 'whisper',
        timestamp: Date.now()
      };

      // Send to target only
      io.to(targetSocketId).emit('chat:whisper', whisper);
      // Confirm to sender
      socket.emit('chat:whisper:sent', { ...whisper, targetName: target.name });
    });

    // ─── REACTIONS ───
    socket.on('reaction:send', ({ emoji, isBomb }) => {
      const roomCode = socketRoomMap.get(socket.id);
      if (!roomCode) return;
      const room = roomStore.getRoom(roomCode);
      if (!room) return;
      const participant = room.participants.get(socket.id);
      if (!participant) return;

      io.to(roomCode).emit('reaction:broadcast', {
        emoji,
        isBomb: !!isBomb,
        senderName: participant.name,
        senderId: socket.id,
        timestamp: Date.now()
      });
    });

    // ─── MEDIA STATE ───
    socket.on('media:update', ({ isMuted, isCameraOff, isScreenSharing }) => {
      const roomCode = socketRoomMap.get(socket.id);
      if (!roomCode) return;
      const room = roomStore.getRoom(roomCode);
      if (!room) return;
      const participant = room.participants.get(socket.id);
      if (!participant) return;

      if (isMuted !== undefined) participant.isMuted = isMuted;
      if (isCameraOff !== undefined) participant.isCameraOff = isCameraOff;
      if (isScreenSharing !== undefined) participant.isScreenSharing = isScreenSharing;

      socket.to(roomCode).emit('media:updated', {
        socketId: socket.id,
        isMuted: participant.isMuted,
        isCameraOff: participant.isCameraOff,
        isScreenSharing: participant.isScreenSharing
      });
    });

    // ─── VIBE SCORE ───
    socket.on('vibe:rate', ({ score }) => {
      const roomCode = socketRoomMap.get(socket.id);
      if (!roomCode) return;
      if (score < 1 || score > 5) return;

      const avg = roomStore.updateVibeScore(roomCode, score);
      io.to(roomCode).emit('vibe:updated', { average: avg });
    });

    // ─── POLL ───
    socket.on('poll:create', ({ question, options }) => {
      const roomCode = socketRoomMap.get(socket.id);
      if (!roomCode) return;
      const room = roomStore.getRoom(roomCode);
      if (!room) return;
      const participant = room.participants.get(socket.id);
      if (!participant) return;

      const poll = {
        id: Date.now().toString(),
        question,
        options: options.map((opt, i) => ({ id: i, text: opt, votes: 0 })),
        createdBy: participant.name,
        createdAt: Date.now(),
        voters: []
      };

      room.currentPoll = poll;
      io.to(roomCode).emit('poll:new', poll);
    });

    socket.on('poll:vote', ({ optionId }) => {
      const roomCode = socketRoomMap.get(socket.id);
      if (!roomCode) return;
      const room = roomStore.getRoom(roomCode);
      if (!room || !room.currentPoll) return;

      const poll = room.currentPoll;
      if (poll.voters.includes(socket.id)) return;

      poll.voters.push(socket.id);
      const option = poll.options.find(o => o.id === optionId);
      if (option) option.votes++;

      io.to(roomCode).emit('poll:updated', poll);
    });

    // ─── RAISE HAND ───
    socket.on('hand:raise', ({ raised }) => {
      const roomCode = socketRoomMap.get(socket.id);
      if (!roomCode) return;
      const room = roomStore.getRoom(roomCode);
      if (!room) return;
      const participant = room.participants.get(socket.id);
      if (!participant) return;

      participant.handRaised = raised;
      io.to(roomCode).emit('hand:updated', {
        socketId: socket.id,
        name: participant.name,
        raised
      });
    });

    // ─── CALL BINGO ───
    socket.on('bingo:mark', ({ phrase }) => {
      const roomCode = socketRoomMap.get(socket.id);
      if (!roomCode) return;
      const room = roomStore.getRoom(roomCode);
      if (!room) return;
      const participant = room.participants.get(socket.id);
      if (!participant) return;

      socket.to(roomCode).emit('bingo:marked', {
        socketId: socket.id,
        name: participant.name,
        phrase
      });
    });

    socket.on('bingo:winner', () => {
      const roomCode = socketRoomMap.get(socket.id);
      if (!roomCode) return;
      const room = roomStore.getRoom(roomCode);
      if (!room) return;
      const participant = room.participants.get(socket.id);
      if (!participant) return;

      io.to(roomCode).emit('bingo:won', { winner: participant.name });
    });

    // ─── CHAOS MODE ───
    socket.on('chaos:trigger', () => {
      const roomCode = socketRoomMap.get(socket.id);
      if (!roomCode) return;
      const room = roomStore.getRoom(roomCode);
      if (!room || !room.settings.chaosMode) return;

      const effects = ['scramble', 'flip', 'rainbow', 'earthquake', 'zoom'];
      const effect = effects[Math.floor(Math.random() * effects.length)];
      io.to(roomCode).emit('chaos:effect', { effect, triggeredBy: socket.id });
    });

    // ─── ROLES ROULETTE ───
    socket.on('roles:spin', () => {
      const roomCode = socketRoomMap.get(socket.id);
      if (!roomCode) return;
      const room = roomStore.getRoom(roomCode);
      if (!room) return;
      const participant = room.participants.get(socket.id);
      if (!participant || participant.role !== 'host') return;

      const roles = ['Moderator','Devil\'s Advocate','Timekeeper','Wildcard','Hype Person','Fact Checker'];
      const participants = roomStore.getParticipants(roomCode);
      const assignments = participants.map((p, i) => ({
        socketId: p.socketId,
        name: p.name,
        role: roles[i % roles.length]
      }));

      io.to(roomCode).emit('roles:assigned', { assignments });
    });

    // ─── WEBRTC SIGNALING ───
    socket.on('signal:offer', ({ targetSocketId, offer }) => {
      io.to(targetSocketId).emit('signal:offer', {
        fromSocketId: socket.id,
        offer
      });
    });

    socket.on('signal:answer', ({ targetSocketId, answer }) => {
      io.to(targetSocketId).emit('signal:answer', {
        fromSocketId: socket.id,
        answer
      });
    });

    socket.on('signal:ice', ({ targetSocketId, candidate }) => {
      io.to(targetSocketId).emit('signal:ice', {
        fromSocketId: socket.id,
        candidate
      });
    });

    // ─── DISCONNECT ───
    socket.on('disconnect', () => {
      handleDisconnect(socket, io);
    });
  });
}

function handleDisconnect(socket, io) {
  const roomCode = socketRoomMap.get(socket.id);
  if (!roomCode) return;

  const room = roomStore.getRoom(roomCode);
  if (room) {
    const participant = room.participants.get(socket.id);
    if (participant) {
      io.to(roomCode).emit('participant:left', {
        socketId: socket.id,
        name: participant.name
      });
      console.log(`${participant.name} left room ${roomCode}`);
    }
    roomStore.removeParticipant(roomCode, socket.id);
  }

  socketRoomMap.delete(socket.id);
  socket.leave(roomCode);
}

module.exports = { setupSocketHandlers };

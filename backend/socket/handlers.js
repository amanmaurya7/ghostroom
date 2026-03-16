const { roomStore } = require('../utils/roomStore');
const { getRandomPrompt } = require('../utils/silenceBreaker');

const socketRoomMap = new Map();
const silenceTimers = new Map();
const spotlightMap = new Map(); // roomCode -> socketId being spotlighted

function resetSilenceTimer(io, roomCode) {
  if (silenceTimers.has(roomCode)) clearTimeout(silenceTimers.get(roomCode));
  const timer = setTimeout(() => {
    const room = roomStore.getRoom(roomCode);
    if (room && room.participants.size >= 2 && room.settings.silenceBreaker) {
      io.to(roomCode).emit('silence:prompt', { prompt: getRandomPrompt(), timestamp: Date.now() });
    }
  }, 12000);
  silenceTimers.set(roomCode, timer);
}

function setupSocketHandlers(io) {
  io.on('connection', (socket) => {

    socket.on('room:join', ({ roomCode, settings = {} }) => {
      const room = roomStore.getRoom(roomCode);
      if (!room) { socket.emit('error', { message: 'Room not found', code: 'ROOM_NOT_FOUND' }); return; }
      if (room.isLocked) { socket.emit('error', { message: 'Room is locked', code: 'ROOM_LOCKED' }); return; }
      if (room.participants.size >= room.maxParticipants) { socket.emit('error', { message: 'Room is full', code: 'ROOM_FULL' }); return; }

      const participant = roomStore.addParticipant(roomCode, socket.id, settings);
      socket.join(roomCode);
      socketRoomMap.set(socket.id, roomCode);

      socket.emit('room:joined', {
        room: roomStore.getRoomInfo(roomCode),
        participant,
        participants: roomStore.getParticipants(roomCode),
        messages: room.messages.slice(-50)
      });
      socket.to(roomCode).emit('participant:joined', { participant });
      resetSilenceTimer(io, roomCode);
    });

    socket.on('room:leave', () => handleDisconnect(socket, io));

    socket.on('chat:send', ({ text }) => {
      const roomCode = socketRoomMap.get(socket.id);
      if (!roomCode) return;
      const room = roomStore.getRoom(roomCode);
      if (!room) return;
      const participant = room.participants.get(socket.id);
      if (!participant || !text || !text.trim() || text.length > 500) return;
      const msg = roomStore.addMessage(roomCode, {
        senderId: participant.id, senderName: participant.name,
        senderColor: participant.avatarColor, text: text.trim(), type: 'text'
      });
      io.to(roomCode).emit('chat:message', msg);
      resetSilenceTimer(io, roomCode);
    });

    socket.on('chat:whisper', ({ targetSocketId, text }) => {
      const roomCode = socketRoomMap.get(socket.id);
      if (!roomCode) return;
      const room = roomStore.getRoom(roomCode);
      if (!room) return;
      const sender = room.participants.get(socket.id);
      const target = room.participants.get(targetSocketId);
      if (!sender || !target || !text.trim()) return;
      const whisper = { id: Date.now().toString(), senderId: sender.id, senderName: sender.name, senderColor: sender.avatarColor, text: text.trim(), type: 'whisper', timestamp: Date.now() };
      io.to(targetSocketId).emit('chat:whisper', whisper);
      socket.emit('chat:whisper:sent', { ...whisper, targetName: target.name });
    });

    socket.on('reaction:send', ({ emoji, isBomb }) => {
      const roomCode = socketRoomMap.get(socket.id);
      if (!roomCode) return;
      const room = roomStore.getRoom(roomCode);
      if (!room) return;
      const participant = room.participants.get(socket.id);
      if (!participant) return;
      io.to(roomCode).emit('reaction:broadcast', { emoji, isBomb: !!isBomb, senderName: participant.name, senderId: socket.id, timestamp: Date.now() });
    });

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
      socket.to(roomCode).emit('media:updated', { socketId: socket.id, isMuted: participant.isMuted, isCameraOff: participant.isCameraOff, isScreenSharing: participant.isScreenSharing });
    });

    socket.on('vibe:rate', ({ score }) => {
      const roomCode = socketRoomMap.get(socket.id);
      if (!roomCode || score < 1 || score > 5) return;
      const avg = roomStore.updateVibeScore(roomCode, score);
      io.to(roomCode).emit('vibe:updated', { average: avg });
    });

    socket.on('poll:create', ({ question, options }) => {
      const roomCode = socketRoomMap.get(socket.id);
      if (!roomCode) return;
      const room = roomStore.getRoom(roomCode);
      if (!room) return;
      const participant = room.participants.get(socket.id);
      if (!participant) return;
      const poll = { id: Date.now().toString(), question, options: options.map((opt, i) => ({ id: i, text: opt, votes: 0 })), createdBy: participant.name, createdAt: Date.now(), voters: [] };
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

    socket.on('hand:raise', ({ raised }) => {
      const roomCode = socketRoomMap.get(socket.id);
      if (!roomCode) return;
      const room = roomStore.getRoom(roomCode);
      if (!room) return;
      const participant = room.participants.get(socket.id);
      if (!participant) return;
      participant.handRaised = raised;
      io.to(roomCode).emit('hand:updated', { socketId: socket.id, name: participant.name, raised });
    });

    // Spotlight a participant
    socket.on('spotlight:set', ({ targetSocketId }) => {
      const roomCode = socketRoomMap.get(socket.id);
      if (!roomCode) return;
      const prev = spotlightMap.get(roomCode);
      if (prev === targetSocketId) {
        spotlightMap.delete(roomCode);
        io.to(roomCode).emit('spotlight:updated', { socketId: null });
      } else {
        spotlightMap.set(roomCode, targetSocketId);
        io.to(roomCode).emit('spotlight:updated', { socketId: targetSocketId });
      }
    });

    // Confetti burst
    socket.on('confetti:send', () => {
      const roomCode = socketRoomMap.get(socket.id);
      if (!roomCode) return;
      const room = roomStore.getRoom(roomCode);
      if (!room) return;
      const participant = room.participants.get(socket.id);
      if (!participant) return;
      io.to(roomCode).emit('confetti:burst', { triggeredBy: participant.name });
    });

    // Roles roulette
    socket.on('roles:spin', () => {
      const roomCode = socketRoomMap.get(socket.id);
      if (!roomCode) return;
      const room = roomStore.getRoom(roomCode);
      if (!room) return;
      const roles = ["The Overthinker","The Chaos Agent","The Vibe Checker","The Devil's Advocate","The Hype Machine","The Silent Observer","The Plot Twister","The Timekeeper"];
      const participants = roomStore.getParticipants(roomCode);
      const shuffled = [...roles].sort(() => Math.random() - 0.5);
      const assignments = participants.map((p, i) => ({ socketId: p.socketId, name: p.name, role: shuffled[i % shuffled.length], color: p.avatarColor }));
      io.to(roomCode).emit('roles:assigned', { assignments });
    });

    // Chaos mode
    socket.on('chaos:trigger', () => {
      const roomCode = socketRoomMap.get(socket.id);
      if (!roomCode) return;
      const room = roomStore.getRoom(roomCode);
      if (!room || !room.settings.chaosMode) return;
      const effects = ['scramble', 'rainbow', 'earthquake', 'flip', 'matrix'];
      const effect = effects[Math.floor(Math.random() * effects.length)];
      io.to(roomCode).emit('chaos:effect', { effect, triggeredBy: socket.id });
    });

    // Drawing on someone's tile
    socket.on('draw:stroke', ({ targetSocketId, stroke }) => {
      const roomCode = socketRoomMap.get(socket.id);
      if (!roomCode) return;
      io.to(roomCode).emit('draw:stroke', { targetSocketId, stroke });
    });

    socket.on('draw:clear', ({ targetSocketId }) => {
      const roomCode = socketRoomMap.get(socket.id);
      if (!roomCode) return;
      io.to(roomCode).emit('draw:clear', { targetSocketId });
    });

    // WebRTC signaling
    socket.on('signal:offer', ({ targetSocketId, offer }) => { io.to(targetSocketId).emit('signal:offer', { fromSocketId: socket.id, offer }); });
    socket.on('signal:answer', ({ targetSocketId, answer }) => { io.to(targetSocketId).emit('signal:answer', { fromSocketId: socket.id, answer }); });
    socket.on('signal:ice', ({ targetSocketId, candidate }) => { io.to(targetSocketId).emit('signal:ice', { fromSocketId: socket.id, candidate }); });

    socket.on('disconnect', () => handleDisconnect(socket, io));
  });
}

function handleDisconnect(socket, io) {
  const roomCode = socketRoomMap.get(socket.id);
  if (!roomCode) return;
  const room = roomStore.getRoom(roomCode);
  if (room) {
    const participant = room.participants.get(socket.id);
    if (participant) io.to(roomCode).emit('participant:left', { socketId: socket.id, name: participant.name });
    roomStore.removeParticipant(roomCode, socket.id);
  }
  socketRoomMap.delete(socket.id);
  socket.leave(roomCode);
}

module.exports = { setupSocketHandlers };

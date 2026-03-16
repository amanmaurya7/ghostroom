/**
 * GhostRoom - Main Room Controller
 */

// State
const state = {
  socket: null,
  rtc: null,
  roomCode: null,
  me: null,
  participants: new Map(),
  isMuted: false,
  isCameraOff: false,
  isScreenSharing: false,
  handRaised: false,
  sidebarOpen: true,
  activeTab: 'chat',
  timerInterval: null,
  expiresAt: null,
  whisperTarget: null,
  vibrated: false,
  chaosEnabled: false,
  currentVoice: 'normal'
};

// ─────────────────────────────────────────
// INIT
// ─────────────────────────────────────────
async function init() {
  const params = new URLSearchParams(window.location.search);
  state.roomCode = params.get('code');
  if (!state.roomCode) { window.location.href = '/'; return; }

  document.getElementById('room-code-display').textContent = state.roomCode;
  document.title = `GhostRoom — ${state.roomCode}`;

  // Init socket
  state.socket = io();
  state.rtc = new WebRTCManager(state.socket);

  setupSocketListeners();
  setupSignalingListeners();
  setupWindowListeners();

  // Get media then join
  const localStream = await state.rtc.getLocalStream();
  addLocalTile(localStream);

  state.socket.emit('room:join', { roomCode: state.roomCode });
}

// ─────────────────────────────────────────
// SOCKET LISTENERS
// ─────────────────────────────────────────
function setupSocketListeners() {
  const s = state.socket;

  s.on('connect', () => console.log('Connected:', s.id));

  s.on('error', ({ message, code }) => {
    alert(`Error: ${message}`);
    if (code === 'ROOM_NOT_FOUND') window.location.href = '/';
  });

  s.on('room:joined', ({ room, participant, participants, messages }) => {
    state.me = participant;
    state.expiresAt = room.expiresAt;
    state.chaosEnabled = room.settings.chaosMode;

    // Show my identity
    const avatarEl = document.getElementById('my-avatar');
    avatarEl.textContent = participant.name.substring(0, 2);
    avatarEl.style.background = hexToRgba(participant.avatarColor, 0.2);
    avatarEl.style.color = participant.avatarColor;
    document.getElementById('my-name').textContent = participant.name;

    // Update local tile name
    const localTile = document.getElementById('tile-local');
    if (localTile) {
      localTile.querySelector('.tile-name').textContent = participant.name + ' (you)';
    }

    // Add existing participants
    participants.forEach(p => {
      if (p.socketId !== s.id) {
        state.participants.set(p.socketId, p);
        addRemoteTile(p);
        state.rtc.createPeer(p.socketId, true);
      }
    });

    updateParticipantCount();

    // Show chaos button if enabled
    if (state.chaosEnabled) {
      document.getElementById('chaos-section').style.display = 'block';
    }

    // Load history messages
    messages.forEach(msg => displayMessage(msg, false));

    // Start timer if set
    if (state.expiresAt) startTimer();
  });

  s.on('participant:joined', ({ participant }) => {
    state.participants.set(participant.socketId, participant);
    addRemoteTile(participant);
    updateParticipantCount();
    addSystemMessage(`${participant.name} joined the room`);
    state.rtc.createPeer(participant.socketId, false);
  });

  s.on('participant:left', ({ socketId, name }) => {
    state.participants.delete(socketId);
    removeTile(socketId);
    state.rtc.removePeer(socketId);
    updateParticipantCount();
    addSystemMessage(`${name} left the room`);
  });

  s.on('chat:message', (msg) => displayMessage(msg));
  s.on('chat:whisper', (msg) => displayWhisper(msg));
  s.on('chat:whisper:sent', ({ targetName, text }) => {
    displaySystemMessage(`You whispered to ${targetName}: "${text}"`);
    document.getElementById('whisper-modal').classList.remove('open');
  });

  s.on('reaction:broadcast', ({ emoji, isBomb, senderName }) => {
    if (isBomb) triggerBombEffect(emoji);
    else showFloatingReaction(emoji, senderName);
  });

  s.on('media:updated', ({ socketId, isMuted, isCameraOff, isScreenSharing }) => {
    const tile = document.getElementById(`tile-${socketId}`);
    if (!tile) return;
    updateTileMediaState(tile, socketId, isMuted, isCameraOff, isScreenSharing);
  });

  s.on('vibe:updated', ({ average }) => {
    document.getElementById('vibe-avg').textContent = average.toFixed(1);
    const pct = (average / 5) * 100;
    document.getElementById('vibe-bar').style.width = pct + '%';
    document.getElementById('vibe-label').textContent = `Room average: ${average.toFixed(1)} / 5`;
  });

  s.on('poll:new', (poll) => displayPoll(poll));
  s.on('poll:updated', (poll) => updatePoll(poll));

  s.on('hand:updated', ({ socketId, name, raised }) => {
    const tile = document.getElementById(`tile-${socketId}`);
    if (!tile) return;
    let hand = tile.querySelector('.tile-hand');
    if (raised) {
      if (!hand) {
        hand = document.createElement('div');
        hand.className = 'tile-hand';
        hand.textContent = '✋';
        tile.appendChild(hand);
      }
    } else if (hand) {
      hand.remove();
    }
    if (raised) addSystemMessage(`${name} raised their hand ✋`);
  });

  s.on('silence:prompt', ({ prompt }) => {
    document.getElementById('silence-prompt').textContent = prompt;
    document.getElementById('silence-overlay').style.display = 'flex';
    setTimeout(() => {
      const el = document.getElementById('silence-overlay');
      if (el) el.style.display = 'none';
    }, 20000);
  });

  s.on('chaos:effect', ({ effect }) => applyChaosEffect(effect));

  s.on('roles:assigned', ({ assignments }) => {
    const list = document.getElementById('roles-list');
    list.innerHTML = '';
    const roleColors = {
      'Moderator': '', 'Devil\'s Advocate': 'wildcard',
      'Timekeeper': 'timekeeper', 'Wildcard': 'wildcard',
      'Hype Person': 'hype', 'Fact Checker': ''
    };
    assignments.forEach(a => {
      const item = document.createElement('div');
      item.className = 'role-item';
      const colorClass = roleColors[a.role] || '';
      item.innerHTML = `<span>${a.name}</span><span class="role-badge ${colorClass}">${a.role}</span>`;
      list.appendChild(item);

      // Update tile badge
      const tile = document.getElementById(`tile-${a.socketId}`);
      if (tile) {
        let badge = tile.querySelector('.tile-role-badge');
        if (!badge) {
          badge = document.createElement('div');
          badge.className = 'tile-role-badge';
          tile.appendChild(badge);
        }
        badge.textContent = a.role;
      }
    });
    document.getElementById('roles-overlay').style.display = 'flex';
  });

  s.on('bingo:marked', ({ name, phrase }) => {
    addSystemMessage(`${name} crossed off: "${phrase}"`);
  });

  s.on('bingo:won', ({ winner }) => {
    document.getElementById('win-message').textContent = `${winner} got BINGO! 🎉`;
    document.getElementById('win-overlay').style.display = 'flex';
  });
}

function setupSignalingListeners() {
  const s = state.socket;
  s.on('signal:offer', async ({ fromSocketId, offer }) => {
    await state.rtc.handleOffer(fromSocketId, offer);
  });
  s.on('signal:answer', async ({ fromSocketId, answer }) => {
    await state.rtc.handleAnswer(fromSocketId, answer);
  });
  s.on('signal:ice', async ({ fromSocketId, candidate }) => {
    await state.rtc.handleIce(fromSocketId, candidate);
  });
}

// Remote stream received
window.addEventListener('remote:stream', ({ detail: { socketId, stream } }) => {
  const tile = document.getElementById(`tile-${socketId}`);
  if (!tile) return;
  let video = tile.querySelector('.tile-video');
  if (!video) {
    video = document.createElement('video');
    video.className = 'tile-video no-flip';
    video.autoplay = true;
    video.playsInline = true;
    tile.prepend(video);
  }
  video.srcObject = stream;
});

// ─────────────────────────────────────────
// VIDEO TILES
// ─────────────────────────────────────────
function addLocalTile(stream) {
  const tile = createTile('local', 'You', '#7c5cfc');
  tile.id = 'tile-local';
  tile.classList.add('local');

  if (stream && stream.getVideoTracks().length > 0) {
    const video = document.createElement('video');
    video.className = 'tile-video';
    video.srcObject = stream;
    video.autoplay = true;
    video.playsInline = true;
    video.muted = true;
    tile.prepend(video);
  }

  document.getElementById('video-grid').appendChild(tile);
  updateGridLayout();
}

function addRemoteTile(participant) {
  if (document.getElementById(`tile-${participant.socketId}`)) return;
  const tile = createTile(participant.socketId, participant.name, participant.avatarColor);
  tile.id = `tile-${participant.socketId}`;
  document.getElementById('video-grid').appendChild(tile);
  updateGridLayout();
}

function createTile(id, name, color) {
  const tile = document.createElement('div');
  tile.className = 'video-tile';
  tile.dataset.socketId = id;

  const avatar = document.createElement('div');
  avatar.className = 'tile-avatar';
  avatar.style.background = hexToRgba(color, 0.2);
  avatar.style.color = color;
  avatar.textContent = name.substring(0, 2).toUpperCase();

  const nameEl = document.createElement('div');
  nameEl.className = 'tile-name';
  nameEl.textContent = name;

  const speakIndicator = document.createElement('div');
  speakIndicator.className = 'speaking-indicator';

  tile.appendChild(avatar);
  tile.appendChild(nameEl);
  tile.appendChild(speakIndicator);

  // Whisper button (only for remote participants)
  if (id !== 'local') {
    const whisperBtn = document.createElement('button');
    whisperBtn.className = 'tile-whisper-btn';
    whisperBtn.textContent = '🤫';
    whisperBtn.title = 'Whisper';
    whisperBtn.onclick = (e) => {
      e.stopPropagation();
      openWhisper(id, name);
    };
    tile.appendChild(whisperBtn);
  }

  return tile;
}

function removeTile(socketId) {
  const tile = document.getElementById(`tile-${socketId}`);
  if (tile) {
    tile.style.animation = 'fade-in 0.2s ease reverse';
    setTimeout(() => { tile.remove(); updateGridLayout(); }, 200);
  }
}

function updateGridLayout() {
  const grid = document.getElementById('video-grid');
  const count = grid.children.length;
  grid.className = `video-grid p${Math.min(count, 12)}`;
}

function updateTileMediaState(tile, socketId, isMuted, isCameraOff, isScreenSharing) {
  const video = tile.querySelector('.tile-video');
  const avatar = tile.querySelector('.tile-avatar');
  const nameEl = tile.querySelector('.tile-name');

  if (isCameraOff !== undefined) {
    if (video) video.classList.toggle('hidden', isCameraOff);
    if (avatar) avatar.style.display = isCameraOff ? 'flex' : 'none';
  }

  if (isMuted !== undefined) {
    let mutedIcon = nameEl.querySelector('.tile-muted-icon');
    if (isMuted) {
      if (!mutedIcon) {
        mutedIcon = document.createElement('span');
        mutedIcon.className = 'tile-muted-icon';
        mutedIcon.textContent = '🔇';
        nameEl.appendChild(mutedIcon);
      }
    } else if (mutedIcon) {
      mutedIcon.remove();
    }
  }

  if (isScreenSharing !== undefined) {
    tile.classList.toggle('screen-sharing', isScreenSharing);
  }
}

function updateParticipantCount() {
  const count = state.participants.size + 1;
  document.getElementById('participants-count').textContent = count;
}

// ─────────────────────────────────────────
// CONTROLS
// ─────────────────────────────────────────
function toggleMic() {
  state.isMuted = !state.isMuted;
  state.rtc.setMicEnabled(!state.isMuted);
  const btn = document.getElementById('btn-mic');
  const icon = document.getElementById('mic-icon');
  btn.classList.toggle('muted-state', state.isMuted);
  icon.textContent = state.isMuted ? '🔇' : '🎤';
  state.socket.emit('media:update', { isMuted: state.isMuted });
}

function toggleCamera() {
  state.isCameraOff = !state.isCameraOff;
  state.rtc.setCameraEnabled(!state.isCameraOff);
  const btn = document.getElementById('btn-cam');
  const icon = document.getElementById('cam-icon');
  btn.classList.toggle('muted-state', state.isCameraOff);
  icon.textContent = state.isCameraOff ? '📵' : '📹';

  const localTile = document.getElementById('tile-local');
  if (localTile) {
    const video = localTile.querySelector('.tile-video');
    const avatar = localTile.querySelector('.tile-avatar');
    if (video) video.classList.toggle('hidden', state.isCameraOff);
    if (avatar) avatar.style.display = state.isCameraOff ? 'flex' : 'none';
  }
  state.socket.emit('media:update', { isCameraOff: state.isCameraOff });
}

async function toggleScreenShare() {
  const btn = document.getElementById('btn-screen');
  if (!state.isScreenSharing) {
    const stream = await state.rtc.startScreenShare();
    if (stream) {
      state.isScreenSharing = true;
      btn.classList.add('active');
      state.socket.emit('media:update', { isScreenSharing: true });
    }
  } else {
    await state.rtc.stopScreenShare();
    state.isScreenSharing = false;
    btn.classList.remove('active');
    state.socket.emit('media:update', { isScreenSharing: false });
  }
}

function toggleHand() {
  state.handRaised = !state.handRaised;
  const btn = document.getElementById('btn-hand');
  btn.classList.toggle('active', state.handRaised);
  state.socket.emit('hand:raise', { raised: state.handRaised });
}

function toggleVoiceMorph() {
  document.getElementById('voice-modal').classList.add('open');
}

function setVoice(mode) {
  state.currentVoice = mode;
  state.rtc.setVoiceMode(mode);
  document.querySelectorAll('.voice-opt').forEach(b => {
    b.classList.toggle('active', b.dataset.voice === mode);
  });
  const btn = document.getElementById('btn-voice');
  btn.classList.toggle('active', mode !== 'normal');
}

function toggleSidebar() {
  state.sidebarOpen = !state.sidebarOpen;
  document.getElementById('sidebar').classList.toggle('collapsed', !state.sidebarOpen);
}

function switchTab(tab) {
  state.activeTab = tab;
  document.querySelectorAll('.tab-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.tab === tab);
  });
  document.querySelectorAll('.tab-content').forEach(c => {
    c.classList.toggle('active', c.id === `tab-${tab}`);
  });
}

function leaveRoom() {
  if (confirm('Leave this room?')) {
    state.socket.emit('room:leave');
    state.rtc.cleanup();
    window.location.href = '/';
  }
}

function copyRoomCode() {
  navigator.clipboard.writeText(state.roomCode).then(() => {
    const btn = document.querySelector('.copy-btn');
    btn.style.color = '#2dffb3';
    setTimeout(() => btn.style.color = '', 1500);
  });
}

// ─────────────────────────────────────────
// CHAT
// ─────────────────────────────────────────
function sendChat() {
  const input = document.getElementById('chat-input');
  const text = input.value.trim();
  if (!text) return;
  state.socket.emit('chat:send', { text });
  input.value = '';
}

function displayMessage(msg, scroll = true) {
  const container = document.getElementById('chat-messages');
  const isOwn = state.me && msg.senderId === state.me.id;

  const wrapper = document.createElement('div');
  wrapper.className = `chat-msg${isOwn ? ' own' : ''}`;

  if (!isOwn) {
    const header = document.createElement('div');
    header.className = 'chat-msg-header';
    const name = document.createElement('span');
    name.className = 'chat-msg-name';
    name.textContent = msg.senderName;
    name.style.color = msg.senderColor || 'var(--accent)';
    const time = document.createElement('span');
    time.className = 'chat-msg-time';
    time.textContent = new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    header.appendChild(name);
    header.appendChild(time);
    wrapper.appendChild(header);
  }

  const text = document.createElement('div');
  text.className = 'chat-msg-text';
  text.textContent = msg.text;
  wrapper.appendChild(text);

  container.appendChild(wrapper);
  if (scroll) container.scrollTop = container.scrollHeight;
}

function displayWhisper(msg) {
  const container = document.getElementById('chat-messages');
  const wrapper = document.createElement('div');
  wrapper.className = 'chat-msg whisper';

  const header = document.createElement('div');
  header.className = 'chat-msg-header';
  const name = document.createElement('span');
  name.className = 'chat-msg-name';
  name.textContent = `🤫 ${msg.senderName} whispered`;
  name.style.color = '#ff9fec';
  header.appendChild(name);

  const text = document.createElement('div');
  text.className = 'chat-msg-text';
  text.textContent = msg.text;

  wrapper.appendChild(header);
  wrapper.appendChild(text);
  container.appendChild(wrapper);
  container.scrollTop = container.scrollHeight;

  // Switch to chat tab
  switchTab('chat');
}

function addSystemMessage(text) {
  const container = document.getElementById('chat-messages');
  const wrapper = document.createElement('div');
  wrapper.className = 'chat-msg system';
  const textEl = document.createElement('div');
  textEl.className = 'chat-msg-text';
  textEl.textContent = text;
  wrapper.appendChild(textEl);
  container.appendChild(wrapper);
  container.scrollTop = container.scrollHeight;
}

function displaySystemMessage(text) { addSystemMessage(text); }

// ─────────────────────────────────────────
// REACTIONS
// ─────────────────────────────────────────
function toggleReactionPicker() {
  const picker = document.getElementById('reaction-picker');
  picker.style.display = picker.style.display === 'none' ? 'flex' : 'none';
}

function sendReaction(emoji) {
  state.socket.emit('reaction:send', { emoji, isBomb: false });
  document.getElementById('reaction-picker').style.display = 'none';
}

function sendReactionBomb(emoji) {
  state.socket.emit('reaction:send', { emoji, isBomb: true });
  document.getElementById('reaction-picker').style.display = 'none';
}

function showFloatingReaction(emoji, senderName) {
  const el = document.createElement('div');
  el.style.cssText = `
    position: fixed; font-size: 32px; z-index: 400; pointer-events: none;
    left: ${Math.random() * 80 + 10}%;
    bottom: 80px;
    animation: float-up 2.5s ease forwards;
  `;
  el.textContent = emoji;

  if (!document.getElementById('float-style')) {
    const style = document.createElement('style');
    style.id = 'float-style';
    style.textContent = `@keyframes float-up { from { transform: translateY(0) scale(0.5); opacity: 1; } to { transform: translateY(-200px) scale(1.2); opacity: 0; } }`;
    document.head.appendChild(style);
  }

  document.body.appendChild(el);
  setTimeout(() => el.remove(), 2500);
}

function triggerBombEffect(emoji) {
  const overlay = document.getElementById('bomb-overlay');
  overlay.style.display = 'block';
  overlay.innerHTML = '';

  for (let i = 0; i < 60; i++) {
    const el = document.createElement('div');
    el.className = 'bomb-emoji';
    el.textContent = emoji;
    el.style.left = `${Math.random() * 100}%`;
    el.style.animationDelay = `${Math.random() * 0.5}s`;
    el.style.animationDuration = `${0.6 + Math.random() * 0.8}s`;
    overlay.appendChild(el);
  }

  setTimeout(() => {
    overlay.style.display = 'none';
    overlay.innerHTML = '';
  }, 1800);
}

// ─────────────────────────────────────────
// VIBE METER
// ─────────────────────────────────────────
function rateVibe(score) {
  if (state.vibrated) return;
  state.vibrated = true;
  state.socket.emit('vibe:rate', { score });

  const stars = document.querySelectorAll('.vibe-stars span');
  stars.forEach((s, i) => s.classList.toggle('lit', i < score));
  document.getElementById('vibe-label').textContent = 'Vote submitted!';
}

// ─────────────────────────────────────────
// POLL
// ─────────────────────────────────────────
function createPoll() {
  const question = document.getElementById('poll-question').value.trim();
  const opt1 = document.getElementById('poll-opt1').value.trim();
  const opt2 = document.getElementById('poll-opt2').value.trim();
  const opt3 = document.getElementById('poll-opt3').value.trim();

  if (!question || !opt1 || !opt2) return;
  const options = [opt1, opt2];
  if (opt3) options.push(opt3);

  state.socket.emit('poll:create', { question, options });
}

function displayPoll(poll) {
  const area = document.getElementById('poll-area');
  const results = document.getElementById('poll-results');
  area.style.display = 'none';
  results.style.display = 'block';

  let hasVoted = false;
  results.innerHTML = `<p style="font-size:13px;font-weight:600;margin-bottom:10px">${poll.question}</p>`;

  poll.options.forEach(opt => {
    const btn = document.createElement('button');
    btn.className = 'poll-vote-btn';
    btn.textContent = opt.text;
    btn.onclick = () => {
      if (!hasVoted) {
        hasVoted = true;
        state.socket.emit('poll:vote', { optionId: opt.id });
      }
    };
    results.appendChild(btn);
  });
}

function updatePoll(poll) {
  const results = document.getElementById('poll-results');
  const total = poll.options.reduce((sum, o) => sum + o.votes, 0);
  results.innerHTML = `<p style="font-size:13px;font-weight:600;margin-bottom:10px">${poll.question}</p>`;

  poll.options.forEach(opt => {
    const pct = total > 0 ? Math.round((opt.votes / total) * 100) : 0;
    const div = document.createElement('div');
    div.className = 'poll-option';
    div.innerHTML = `
      <div class="poll-option-label"><span>${opt.text}</span><span>${pct}%</span></div>
      <div class="poll-bar-wrap"><div class="poll-bar-fill" style="width:${pct}%"></div></div>
    `;
    results.appendChild(div);
  });
  results.style.display = 'block';
  document.getElementById('poll-area').style.display = 'none';
}

// ─────────────────────────────────────────
// WHISPER
// ─────────────────────────────────────────
function openWhisper(socketId, name) {
  state.whisperTarget = socketId;
  document.getElementById('whisper-target-name').textContent = name;
  document.getElementById('whisper-input').value = '';
  document.getElementById('whisper-modal').classList.add('open');
}

function sendWhisper() {
  const text = document.getElementById('whisper-input').value.trim();
  if (!text || !state.whisperTarget) return;
  state.socket.emit('chat:whisper', { targetSocketId: state.whisperTarget, text });
}

// ─────────────────────────────────────────
// ROLES ROULETTE
// ─────────────────────────────────────────
function spinRoles() {
  state.socket.emit('roles:spin');
}

// ─────────────────────────────────────────
// CHAOS
// ─────────────────────────────────────────
function triggerChaos() {
  state.socket.emit('chaos:trigger');
}

function applyChaosEffect(effect) {
  const grid = document.getElementById('video-grid');
  if (effect === 'shake' || effect === 'earthquake') {
    grid.classList.add('chaos-shake');
    setTimeout(() => grid.classList.remove('chaos-shake'), 1500);
  } else if (effect === 'scramble') {
    const tiles = Array.from(grid.children);
    for (let i = tiles.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      grid.appendChild(tiles[j]);
    }
  } else if (effect === 'rainbow') {
    document.body.style.filter = 'hue-rotate(0deg)';
    let deg = 0;
    const interval = setInterval(() => {
      deg += 10;
      document.body.style.filter = `hue-rotate(${deg}deg)`;
      if (deg >= 360) { clearInterval(interval); document.body.style.filter = ''; }
    }, 30);
  }
}

// ─────────────────────────────────────────
// TIMER
// ─────────────────────────────────────────
function startTimer() {
  const display = document.getElementById('timer-display');
  const text = document.getElementById('timer-text');
  display.style.display = 'flex';

  state.timerInterval = setInterval(() => {
    const remaining = state.expiresAt - Date.now();
    if (remaining <= 0) {
      clearInterval(state.timerInterval);
      text.textContent = '00:00';
      display.classList.add('urgent');
      triggerBombEffect('💥');
      setTimeout(() => { alert('Room has expired!'); window.location.href = '/'; }, 2000);
      return;
    }
    const mins = Math.floor(remaining / 60000);
    const secs = Math.floor((remaining % 60000) / 1000);
    text.textContent = `${String(mins).padStart(2,'0')}:${String(secs).padStart(2,'0')}`;
    if (remaining < 60000) display.classList.add('urgent');
  }, 1000);
}

// ─────────────────────────────────────────
// MISC
// ─────────────────────────────────────────
function setupWindowListeners() {
  // Close reaction picker on outside click
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.reaction-btn') && !e.target.closest('.reaction-picker')) {
      document.getElementById('reaction-picker').style.display = 'none';
    }
  });

  // Warn on leave
  window.onbeforeunload = () => {
    state.socket.emit('room:leave');
    state.rtc.cleanup();
  };
}

function hexToRgba(hex, alpha) {
  if (!hex || !hex.startsWith('#')) return `rgba(124,92,252,${alpha})`;
  const r = parseInt(hex.slice(1,3),16);
  const g = parseInt(hex.slice(3,5),16);
  const b = parseInt(hex.slice(5,7),16);
  return `rgba(${r},${g},${b},${alpha})`;
}

// Start
window.addEventListener('DOMContentLoaded', init);

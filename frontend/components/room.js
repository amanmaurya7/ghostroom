/**
 * GhostRoom — Main Room Controller
 * Full room logic: socket events, WebRTC, UI, all crazy features
 */

const S = {
  socket: null, rtc: null,
  roomCode: null, me: null,
  participants: new Map(),
  isMuted: false, isCameraOff: false,
  isScreenSharing: false, handRaised: false,
  sidebarOpen: true, drawMode: false,
  drawColor: '#ff3cac', drawSize: 5,
  whisperTarget: null, vibeVoted: false,
  spotlit: null, chaosEnabled: false,
  currentVoice: 'normal', isDrawing: false,
  lastDrawPoint: null, timerInterval: null, expiresAt: null,
  isMobile: /iPhone|iPad|Android/i.test(navigator.userAgent)
};

// ─── INIT ───
async function init() {
  const params = new URLSearchParams(window.location.search);
  S.roomCode = params.get('code');
  if (!S.roomCode) { window.location.href = '/'; return; }

  document.getElementById('r-code').textContent = S.roomCode;
  document.title = `GhostRoom — ${S.roomCode}`;

  // Show flip button on mobile or multi-camera devices
  if (S.isMobile) document.getElementById('btn-flip').style.display = 'flex';

  S.socket = io();
  S.rtc = new WebRTCManager(S.socket);

  setupSocket();
  setupSignaling();
  setupWindowEvents();
  setupDrawEvents();

  lucide.createIcons();

  // Default sidebar to hidden on mobile
  if (S.isMobile) {
    S.sidebarOpen = false;
    document.getElementById('sidebar').classList.add('hide');
  }

  const stream = await S.rtc.getLocalStream();
  addLocalTile(stream);

  // Check for multiple cameras and show flip btn
  S.rtc.hasMultipleCameras().then(has => {
    if (has) document.getElementById('btn-flip').style.display = 'flex';
  });

  S.socket.emit('room:join', { roomCode: S.roomCode });
}

// ─── SOCKET SETUP ───
function setupSocket() {
  const sk = S.socket;

  sk.on('connect', () => {});

  sk.on('error', ({ message, code }) => {
    alert('Error: ' + message);
    if (code === 'ROOM_NOT_FOUND') window.location.href = '/';
  });

  sk.on('room:joined', ({ room, participant, participants, messages }) => {
    S.me = participant;
    S.expiresAt = room.expiresAt;
    S.chaosEnabled = room.settings.chaosMode;

    // My identity
    const ava = document.getElementById('my-ava');
    ava.textContent = initials(participant.name);
    ava.style.background = hex2rgba(participant.avatarColor, .22);
    ava.style.color = participant.avatarColor;
    document.getElementById('my-name').textContent = participant.name;

    // Update local tile
    const lt = document.getElementById('tile-local');
    if (lt) {
      lt.querySelector('.tile-name').textContent = participant.name + ' (you)';
    }

    participants.forEach(p => {
      if (p.socketId !== sk.id) {
        S.participants.set(p.socketId, p);
        addRemoteTile(p);
        S.rtc.createPeer(p.socketId, true);
      }
    });

    updateCounts();
    updatePeopleList();
    if (S.chaosEnabled) document.getElementById('chaos-section').style.display = 'block';
    messages.forEach(m => showMsg(m, false));
    if (S.expiresAt) startTimer();
  });

  sk.on('participant:joined', ({ participant }) => {
    S.participants.set(participant.socketId, participant);
    addRemoteTile(participant);
    S.rtc.createPeer(participant.socketId, false);
    updateCounts(); updatePeopleList();
    addSysMsg(`${participant.name} joined`);
  });

  sk.on('participant:left', ({ socketId, name }) => {
    S.participants.delete(socketId);
    removeTile(socketId);
    S.rtc.removePeer(socketId);
    updateCounts(); updatePeopleList();
    addSysMsg(`${name} left`);
  });

  sk.on('chat:message', m => showMsg(m));
  sk.on('chat:whisper', m => showWhisper(m));
  sk.on('chat:whisper:sent', ({ targetName, text }) => {
    addSysMsg(`Whispered to ${targetName}: "${text}"`);
    closeModal('whisper-modal');
  });

  sk.on('reaction:broadcast', ({ emoji, isBomb, senderName }) => {
    isBomb ? triggerBomb(emoji) : showFloatRxn(emoji, senderName);
  });

  sk.on('media:updated', ({ socketId, isMuted, isCameraOff, isScreenSharing }) => {
    const tile = document.getElementById('tile-' + socketId);
    if (!tile) return;
    updateTileMedia(tile, isMuted, isCameraOff, isScreenSharing);
  });

  sk.on('vibe:updated', ({ average }) => {
    document.getElementById('vibe-avg').textContent = average.toFixed(1);
    document.getElementById('vibe-bar').style.width = (average / 5 * 100) + '%';
    document.getElementById('vibe-label').textContent = `Room avg: ${average.toFixed(1)} / 5`;
  });

  sk.on('poll:new', p => showPollVote(p));
  sk.on('poll:updated', p => showPollResults(p));

  sk.on('hand:updated', ({ socketId, name, raised }) => {
    const tile = document.getElementById('tile-' + socketId);
    if (!tile) return;
    let h = tile.querySelector('.tile-hand');
    if (raised && !h) { h = document.createElement('div'); h.className = 'tile-hand'; h.textContent = '✋'; tile.appendChild(h); }
    else if (!raised && h) h.remove();
    if (raised) addSysMsg(`${name} raised their hand ✋`);
  });

  sk.on('silence:prompt', ({ prompt }) => {
    document.getElementById('silence-q').textContent = prompt;
    document.getElementById('silence-ov').style.display = 'flex';
    setTimeout(() => { const el = document.getElementById('silence-ov'); if(el) el.style.display='none'; }, 18000);
  });

  sk.on('spotlight:updated', ({ socketId }) => {
    S.spotlit = socketId;
    document.querySelectorAll('.tile').forEach(t => t.classList.remove('spotlit'));
    if (socketId) {
      const t = document.getElementById('tile-' + socketId);
      if (t) t.classList.add('spotlit');
    }
  });

  sk.on('confetti:burst', ({ triggeredBy }) => {
    launchConfetti();
    addSysMsg(`${triggeredBy} fired the confetti cannon! 🎉`);
  });

  sk.on('chaos:effect', ({ effect }) => applyChaos(effect));

  sk.on('roles:assigned', ({ assignments }) => {
    const colors = ['rp-purple','rp-pink','rp-green','rp-amber','rp-purple','rp-pink'];
    const list = document.getElementById('roles-list');
    list.innerHTML = '';
    assignments.forEach((a, i) => {
      const el = document.createElement('div');
      el.className = 'role-item';
      el.innerHTML = `<span>${a.name}</span><span class="role-pip ${colors[i%colors.length]}">${a.role}</span>`;
      list.appendChild(el);
      const tile = document.getElementById('tile-' + a.socketId);
      if (tile) {
        let badge = tile.querySelector('.tile-badge');
        if (!badge) { badge = document.createElement('div'); badge.className = 'tile-badge'; tile.appendChild(badge); }
        badge.textContent = a.role;
      }
    });
    document.getElementById('roles-ov').style.display = 'flex';
  });

  sk.on('draw:stroke', ({ targetSocketId, stroke }) => {
    const tileId = targetSocketId === 'local' ? 'tile-local' : 'tile-' + targetSocketId;
    const canvas = document.querySelector(`#${tileId} .tile-draw-canvas`);
    if (canvas) renderStroke(canvas, stroke);
  });

  sk.on('draw:clear', ({ targetSocketId }) => {
    const tileId = targetSocketId === 'local' ? 'tile-local' : 'tile-' + targetSocketId;
    const canvas = document.querySelector(`#${tileId} .tile-draw-canvas`);
    if (canvas) { const ctx = canvas.getContext('2d'); ctx.clearRect(0,0,canvas.width,canvas.height); }
  });
}

function setupSignaling() {
  const sk = S.socket;
  sk.on('signal:offer', async ({ fromSocketId, offer }) => { await S.rtc.handleOffer(fromSocketId, offer); });
  sk.on('signal:answer', async ({ fromSocketId, answer }) => { await S.rtc.handleAnswer(fromSocketId, answer); });
  sk.on('signal:ice', async ({ fromSocketId, candidate }) => { await S.rtc.handleIce(fromSocketId, candidate); });
}

window.addEventListener('remote:stream', ({ detail: { socketId, stream } }) => {
  const tile = document.getElementById('tile-' + socketId);
  if (!tile) return;
  let vid = tile.querySelector('video');
  if (!vid) { vid = document.createElement('video'); vid.className = 'no-flip'; vid.autoplay = true; vid.playsInline = true; tile.prepend(vid); }
  vid.srcObject = stream;
});

window.addEventListener('local:video:updated', ({ detail: { track } }) => {
  const tile = document.getElementById('tile-local');
  if (!tile) return;
  const vid = tile.querySelector('video');
  if (vid) {
    const newStream = new MediaStream([track, ...S.rtc.localStream.getAudioTracks()]);
    vid.srcObject = newStream;
  }
});

window.addEventListener('screen:ended', () => {
  S.isScreenSharing = false;
  document.getElementById('btn-screen').classList.remove('on');
  lucide.createIcons();
  S.socket.emit('media:update', { isScreenSharing: false });
});

// ─── TILES ───
function addLocalTile(stream) {
  const tile = makeTile('local', 'You', '#6c47ff', true);
  tile.id = 'tile-local';
  tile.classList.add('local-tile');
  if (stream && stream.getVideoTracks().length) {
    const vid = document.createElement('video');
    vid.className = 'mirrored'; vid.autoplay = true; vid.playsInline = true; vid.muted = true;
    vid.srcObject = stream;
    tile.prepend(vid);
  }
  document.getElementById('video-grid').appendChild(tile);
  addCanvasToTile(tile, 'local');
  updateGrid();
}

function addRemoteTile(p) {
  if (document.getElementById('tile-' + p.socketId)) return;
  const tile = makeTile(p.socketId, p.name, p.avatarColor, false);
  tile.id = 'tile-' + p.socketId;
  document.getElementById('video-grid').appendChild(tile);
  addCanvasToTile(tile, p.socketId);
  updateGrid();
}

function makeTile(id, name, color, isLocal) {
  const tile = document.createElement('div');
  tile.className = 'tile';
  tile.dataset.socketId = id;

  const ava = document.createElement('div');
  ava.className = 'tile-avatar';
  ava.style.background = hex2rgba(color, .2);
  ava.style.color = color;
  ava.textContent = initials(name);

  const nameEl = document.createElement('div');
  nameEl.className = 'tile-name';
  nameEl.textContent = name;

  const ring = document.createElement('div');
  ring.className = 'tile-speak-ring';

  tile.append(ava, nameEl, ring);

  // Action buttons on hover
  if (!isLocal) {
    const actions = document.createElement('div');
    actions.className = 'tile-actions';

    const whisperBtn = document.createElement('button');
    whisperBtn.className = 'tile-action-btn';
    whisperBtn.innerHTML = '<i data-lucide="message-circle" style="width:13px;height:13px"></i>';
    whisperBtn.title = 'Whisper';
    whisperBtn.onclick = (e) => { e.stopPropagation(); openWhisperModal(id, name); };

    const spotBtn = document.createElement('button');
    spotBtn.className = 'tile-action-btn';
    spotBtn.innerHTML = '<i data-lucide="maximize-2" style="width:13px;height:13px"></i>';
    spotBtn.title = 'Spotlight';
    spotBtn.onclick = (e) => { e.stopPropagation(); S.socket.emit('spotlight:set', { targetSocketId: id }); };

    actions.append(whisperBtn, spotBtn);
    tile.appendChild(actions);

    // Double-click to spotlight
    tile.ondblclick = () => S.socket.emit('spotlight:set', { targetSocketId: id });
  }

  return tile;
}

function addCanvasToTile(tile, socketId) {
  const canvas = document.createElement('canvas');
  canvas.className = 'tile-draw-canvas';
  canvas.width = 640; canvas.height = 360;

  let drawing = false;
  let lastX = 0, lastY = 0;

  const getPos = (e, canvas) => {
    const rect = canvas.getBoundingClientRect();
    const client = e.touches ? e.touches[0] : e;
    return {
      x: (client.clientX - rect.left) / rect.width * canvas.width,
      y: (client.clientY - rect.top) / rect.height * canvas.height
    };
  };

  const startDraw = (e) => {
    if (!S.drawMode) return;
    e.preventDefault();
    drawing = true;
    const pos = getPos(e, canvas);
    lastX = pos.x; lastY = pos.y;
  };

  const doDraw = (e) => {
    if (!drawing || !S.drawMode) return;
    e.preventDefault();
    const pos = getPos(e, canvas);
    const stroke = { x1:lastX, y1:lastY, x2:pos.x, y2:pos.y, color:S.drawColor, size:S.drawSize };
    renderStroke(canvas, stroke);
    S.socket.emit('draw:stroke', { targetSocketId: socketId, stroke });
    lastX = pos.x; lastY = pos.y;
  };

  const endDraw = () => { drawing = false; };

  canvas.addEventListener('mousedown', startDraw);
  canvas.addEventListener('mousemove', doDraw);
  canvas.addEventListener('mouseup', endDraw);
  canvas.addEventListener('touchstart', startDraw, { passive: false });
  canvas.addEventListener('touchmove', doDraw, { passive: false });
  canvas.addEventListener('touchend', endDraw);

  tile.appendChild(canvas);
}

function renderStroke(canvas, { x1, y1, x2, y2, color, size }) {
  const ctx = canvas.getContext('2d');
  ctx.strokeStyle = color;
  ctx.lineWidth = size;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

function removeTile(socketId) {
  const t = document.getElementById('tile-' + socketId);
  if (t) { t.style.opacity = '0'; t.style.transform = 'scale(.9)'; setTimeout(() => { t.remove(); updateGrid(); }, 200); }
}

function updateGrid() {
  const grid = document.getElementById('video-grid');
  const n = grid.children.length;
  grid.className = 'video-grid vg-' + Math.min(n, 12);
  lucide.createIcons();
}

function updateTileMedia(tile, isMuted, isCameraOff, isScreenSharing) {
  const vid = tile.querySelector('video');
  const ava = tile.querySelector('.tile-avatar');
  if (isCameraOff !== undefined) {
    if (vid) vid.style.display = isCameraOff ? 'none' : '';
    if (ava) ava.style.display = isCameraOff ? 'flex' : 'none';
  }
  const nameEl = tile.querySelector('.tile-name');
  if (isMuted !== undefined && nameEl) {
    let mu = nameEl.querySelector('.mute-ico');
    if (isMuted && !mu) { mu = document.createElement('span'); mu.className='mute-ico'; mu.textContent='🔇'; nameEl.appendChild(mu); }
    else if (!isMuted && mu) mu.remove();
  }
  if (isScreenSharing !== undefined) tile.classList.toggle('screen-tile', isScreenSharing);
}

function updateCounts() {
  document.getElementById('peer-count').textContent = S.participants.size + 1;
}

function updatePeopleList() {
  const list = document.getElementById('people-list');
  if (!list) return;
  list.innerHTML = '';
  const all = [
    ...(S.me ? [{ socketId: S.socket.id, name: S.me.name, avatarColor: S.me.avatarColor, isMe: true }] : []),
    ...Array.from(S.participants.values())
  ];
  all.forEach(p => {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;gap:9px;padding:8px 10px;background:var(--surface2);border-radius:9px;border:1px solid var(--border);';
    const ava = document.createElement('div');
    ava.style.cssText = `width:28px;height:28px;border-radius:50%;background:${hex2rgba(p.avatarColor,.2)};color:${p.avatarColor};display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:800;flex-shrink:0;`;
    ava.textContent = initials(p.name);
    const nm = document.createElement('span');
    nm.style.cssText = 'font-size:12px;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
    nm.textContent = p.name + (p.isMe ? ' (you)' : '');
    row.append(ava, nm);
    if (!p.isMe) {
      const wb = document.createElement('button');
      wb.className = 'icon-btn'; wb.title = 'Whisper';
      wb.innerHTML = '<i data-lucide="message-circle" style="width:12px;height:12px"></i>';
      wb.onclick = () => openWhisperModal(p.socketId, p.name);
      row.appendChild(wb);
    }
    list.appendChild(row);
  });
  lucide.createIcons();
}

// ─── CONTROLS ───
function toggleMic() {
  S.isMuted = !S.isMuted;
  S.rtc.setMicEnabled(!S.isMuted);
  const btn = document.getElementById('btn-mic');
  btn.classList.toggle('off', S.isMuted);
  btn.querySelector('i').setAttribute('data-lucide', S.isMuted ? 'mic-off' : 'mic');
  lucide.createIcons();
  S.socket.emit('media:update', { isMuted: S.isMuted });
}

function toggleCamera() {
  S.isCameraOff = !S.isCameraOff;
  S.rtc.setCameraEnabled(!S.isCameraOff);
  const btn = document.getElementById('btn-cam');
  btn.classList.toggle('off', S.isCameraOff);
  btn.querySelector('i').setAttribute('data-lucide', S.isCameraOff ? 'video-off' : 'video');
  lucide.createIcons();
  const lt = document.getElementById('tile-local');
  if (lt) {
    const vid = lt.querySelector('video');
    const ava = lt.querySelector('.tile-avatar');
    if (vid) vid.style.display = S.isCameraOff ? 'none' : '';
    if (ava) ava.style.display = S.isCameraOff ? 'flex' : 'none';
  }
  S.socket.emit('media:update', { isCameraOff: S.isCameraOff });
}

async function flipCamera() {
  const btn = document.getElementById('btn-flip');
  btn.style.opacity = '.5';
  const ok = await S.rtc.flipCamera();
  btn.style.opacity = '1';
  if (!ok) addSysMsg('Camera flip failed');
}

async function toggleScreen() {
  const btn = document.getElementById('btn-screen');
  if (!S.isScreenSharing) {
    const stream = await S.rtc.startScreenShare();
    if (stream) {
      S.isScreenSharing = true;
      btn.classList.add('on');
      S.socket.emit('media:update', { isScreenSharing: true });
    }
  } else {
    await S.rtc.stopScreenShare();
    S.isScreenSharing = false;
    btn.classList.remove('on');
    S.socket.emit('media:update', { isScreenSharing: false });
  }
}

function toggleHand() {
  S.handRaised = !S.handRaised;
  document.getElementById('btn-hand').classList.toggle('on', S.handRaised);
  S.socket.emit('hand:raise', { raised: S.handRaised });
}

function toggleSidebar() {
  S.sidebarOpen = !S.sidebarOpen;
  document.getElementById('sidebar').classList.toggle('hide', !S.sidebarOpen);
  document.getElementById('btn-sidebar').classList.toggle('on', S.sidebarOpen);
}

// Close sidebar on mobile when clicking outside (on video area)
if (/iPhone|iPad|Android/i.test(navigator.userAgent)) {
  document.addEventListener('click', e => {
    const sidebar = document.getElementById('sidebar');
    const sidebarBtn = document.getElementById('btn-sidebar');
    if (S.sidebarOpen && !sidebar.contains(e.target) && !sidebarBtn.contains(e.target)) {
      S.sidebarOpen = false;
      sidebar.classList.add('hide');
      sidebarBtn.classList.remove('on');
    }
  });
}

function leaveRoom() {
  if (confirm('Leave this room?')) {
    S.socket.emit('room:leave');
    S.rtc.cleanup();
    window.location.href = '/';
  }
}

function copyCode() {
  navigator.clipboard.writeText(S.roomCode).then(() => {
    const btn = document.getElementById('copy-btn');
    btn.innerHTML = '<i data-lucide="check" style="width:13px;height:13px;color:var(--green)"></i>';
    lucide.createIcons();
    setTimeout(() => { btn.innerHTML = '<i data-lucide="copy" style="width:13px;height:13px"></i>'; lucide.createIcons(); }, 1800);
  });
}

function switchTab(tab) {
  document.querySelectorAll('.s-tab').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  document.querySelectorAll('.tab-pane').forEach(p => p.classList.toggle('active', p.id === 'tab-' + tab));
}

// ─── VOICE CHANGER ───
function openVoiceModal() { openModal('voice-modal'); }

async function setVoice(mode) {
  S.currentVoice = mode;
  document.querySelectorAll('.voice-opt').forEach(b => b.classList.toggle('active', b.dataset.v === mode));
  document.getElementById('voice-status').textContent = 'Applying…';
  document.getElementById('btn-voice').classList.toggle('on', mode !== 'normal');
  await S.rtc.applyVoiceEffect(mode);
  const labels = { normal:'Normal', robot:'Robot 🤖', deep:'Deep Demon 👹', chipmunk:'Chipmunk 🐿️', whisper:'Whisper 🤫', alien:'Alien 👽' };
  document.getElementById('voice-status').textContent = 'Voice: ' + (labels[mode] || mode);
}

// ─── DRAW MODE ───
function toggleDrawMode() {
  S.drawMode = !S.drawMode;
  const btn = document.getElementById('draw-toggle-btn');
  const controls = document.getElementById('draw-controls');
  btn.classList.toggle('accent', S.drawMode);
  btn.innerHTML = S.drawMode
    ? '<i data-lucide="pencil-off" style="width:13px;height:13px"></i> Disable Draw Mode'
    : '<i data-lucide="pencil" style="width:13px;height:13px"></i> Enable Draw Mode';
  controls.style.display = S.drawMode ? 'flex' : 'none';
  document.querySelectorAll('.tile-draw-canvas').forEach(c => c.classList.toggle('drawing-mode', S.drawMode));
  lucide.createIcons();
}

function setupDrawEvents() {
  document.getElementById('draw-color').addEventListener('input', e => S.drawColor = e.target.value);
  document.getElementById('draw-size').addEventListener('input', e => S.drawSize = parseInt(e.target.value));
}

function clearAllDrawings() {
  document.querySelectorAll('.tile-draw-canvas').forEach(c => {
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, c.width, c.height);
  });
  S.socket.emit('draw:clear', { targetSocketId: 'all' });
}

// ─── CHAT ───
function sendChat() {
  const inp = document.getElementById('chat-input');
  const text = inp.value.trim();
  if (!text) return;
  S.socket.emit('chat:send', { text });
  inp.value = '';
}

function showMsg(msg, scroll=true) {
  const box = document.getElementById('chat-msgs');
  const isOwn = S.me && msg.senderId === S.me.id;
  const wrap = document.createElement('div');
  wrap.className = 'c-msg' + (isOwn ? ' own' : '');
  if (!isOwn) {
    const head = document.createElement('div');
    head.className = 'c-msg-head';
    const nm = document.createElement('span'); nm.className = 'c-msg-name'; nm.textContent = msg.senderName; nm.style.color = msg.senderColor || 'var(--accent)';
    const tm = document.createElement('span'); tm.className = 'c-msg-time'; tm.textContent = fmtTime(msg.timestamp);
    head.append(nm, tm);
    wrap.appendChild(head);
  }
  const body = document.createElement('div'); body.className = 'c-msg-body'; body.textContent = msg.text;
  wrap.appendChild(body);
  box.appendChild(wrap);
  if (scroll) box.scrollTop = box.scrollHeight;
}

function showWhisper(msg) {
  const box = document.getElementById('chat-msgs');
  const wrap = document.createElement('div'); wrap.className = 'c-msg whisper';
  const head = document.createElement('div'); head.className = 'c-msg-head';
  const nm = document.createElement('span'); nm.className = 'c-msg-name'; nm.style.color = '#ff9fec'; nm.textContent = `🤫 ${msg.senderName} whispered`;
  head.appendChild(nm);
  const body = document.createElement('div'); body.className = 'c-msg-body'; body.textContent = msg.text;
  wrap.append(head, body);
  box.appendChild(wrap);
  box.scrollTop = box.scrollHeight;
  switchTab('chat');
}

function addSysMsg(text) {
  const box = document.getElementById('chat-msgs');
  const wrap = document.createElement('div'); wrap.className = 'c-msg sys';
  const body = document.createElement('div'); body.className = 'c-msg-body'; body.textContent = text;
  wrap.appendChild(body);
  box.appendChild(wrap);
  box.scrollTop = box.scrollHeight;
}

// ─── REACTIONS ───
function toggleRxnPicker() {
  const p = document.getElementById('rxn-picker');
  p.style.display = p.style.display === 'none' ? 'flex' : 'none';
}

function sendRxn(emoji) {
  S.socket.emit('reaction:send', { emoji, isBomb: false });
  document.getElementById('rxn-picker').style.display = 'none';
}

function sendBomb(emoji) {
  S.socket.emit('reaction:send', { emoji, isBomb: true });
  document.getElementById('rxn-picker').style.display = 'none';
}

function showFloatRxn(emoji, sender) {
  const el = document.createElement('div');
  el.style.cssText = `position:fixed;font-size:30px;z-index:400;pointer-events:none;left:${10+Math.random()*80}%;bottom:80px;animation:float-up 2.5s ease forwards;`;
  el.textContent = emoji;
  if (!document.getElementById('float-kf')) {
    const s = document.createElement('style'); s.id='float-kf';
    s.textContent = '@keyframes float-up{from{transform:translateY(0) scale(.5);opacity:1}to{transform:translateY(-200px) scale(1.2);opacity:0}}';
    document.head.appendChild(s);
  }
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 2500);
}

function triggerBomb(emoji) {
  const ov = document.getElementById('bomb-ov');
  ov.innerHTML = '';
  for (let i = 0; i < 70; i++) {
    const el = document.createElement('div');
    el.className = 'b-emoji';
    el.textContent = emoji;
    el.style.setProperty('--dur', (.5 + Math.random() * .9) + 's');
    el.style.left = Math.random() * 100 + '%';
    el.style.animationDelay = Math.random() * .4 + 's';
    ov.appendChild(el);
  }
  setTimeout(() => ov.innerHTML = '', 2000);
}

// ─── CONFETTI ───
function sendConfetti() { S.socket.emit('confetti:send'); }

function launchConfetti() {
  const colors = ['#6c47ff','#ff3cac','#00e5ff','#00ffaa','#ffb830','#ff3355'];
  const ov = document.getElementById('bomb-ov');
  for (let i = 0; i < 120; i++) {
    const el = document.createElement('div');
    el.className = 'confetti-piece';
    el.style.setProperty('--cdur', (1.5 + Math.random() * 1.5) + 's');
    el.style.setProperty('--cx', (Math.random() * 200 - 100) + 'px');
    el.style.left = Math.random() * 100 + '%';
    el.style.background = colors[Math.floor(Math.random() * colors.length)];
    el.style.animationDelay = Math.random() * .5 + 's';
    el.style.transform = `rotate(${Math.random()*360}deg)`;
    el.style.width = (6 + Math.random() * 8) + 'px';
    el.style.height = (6 + Math.random() * 8) + 'px';
    ov.appendChild(el);
  }
  setTimeout(() => { ov.innerHTML = ''; }, 3500);
}

// ─── VIBE ───
function rateVibe(score) {
  if (S.vibeVoted) return;
  S.vibeVoted = true;
  S.socket.emit('vibe:rate', { score });
  document.querySelectorAll('.vibe-star').forEach((s, i) => s.classList.toggle('lit', i < score));
  document.getElementById('vibe-label').textContent = 'Vote submitted!';
}

// ─── POLL ───
function createPoll() {
  const q = document.getElementById('poll-q').value.trim();
  const a = document.getElementById('poll-a').value.trim();
  const b = document.getElementById('poll-b').value.trim();
  const c = document.getElementById('poll-c').value.trim();
  if (!q || !a || !b) return;
  const options = [a, b]; if (c) options.push(c);
  S.socket.emit('poll:create', { question: q, options });
}

function showPollVote(poll) {
  document.getElementById('poll-create-area').style.display = 'none';
  const ra = document.getElementById('poll-results-area');
  ra.style.display = 'block';
  ra.innerHTML = `<p style="font-size:13px;font-weight:700;margin-bottom:9px">${poll.question}</p>`;
  poll.options.forEach(opt => {
    const btn = document.createElement('button');
    btn.className = 'poll-opt-btn'; btn.textContent = opt.text;
    btn.onclick = () => S.socket.emit('poll:vote', { optionId: opt.id });
    ra.appendChild(btn);
  });
}

function showPollResults(poll) {
  const ra = document.getElementById('poll-results-area');
  const total = poll.options.reduce((s, o) => s + o.votes, 0);
  ra.innerHTML = `<p style="font-size:13px;font-weight:700;margin-bottom:9px">${poll.question}</p>`;
  poll.options.forEach(opt => {
    const pct = total > 0 ? Math.round(opt.votes / total * 100) : 0;
    const div = document.createElement('div'); div.className = 'poll-bar-row';
    div.innerHTML = `<div class="poll-bar-labels"><span>${opt.text}</span><span>${pct}%</span></div><div class="poll-track"><div class="poll-fill" style="width:${pct}%"></div></div>`;
    ra.appendChild(div);
  });
  ra.style.display = 'block';
}

// ─── ROLES ───
function spinRoles() { S.socket.emit('roles:spin'); }

// ─── CHAOS ───
function triggerChaos() { S.socket.emit('chaos:trigger'); }

function applyChaos(effect) {
  const grid = document.getElementById('video-grid');
  if (effect === 'earthquake') {
    grid.style.animation = 'quake .5s ease 3';
    if (!document.getElementById('quake-kf')) {
      const s = document.createElement('style'); s.id = 'quake-kf';
      s.textContent = '@keyframes quake{0%,100%{transform:none}20%{transform:translate(-4px,4px)}40%{transform:translate(4px,-4px)}60%{transform:translate(-4px,-4px)}80%{transform:translate(4px,4px)}}';
      document.head.appendChild(s);
    }
    setTimeout(() => grid.style.animation = '', 1600);
  } else if (effect === 'scramble') {
    const tiles = Array.from(grid.children);
    for (let i = tiles.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i+1)); grid.appendChild(tiles[j]); }
  } else if (effect === 'rainbow') {
    let deg = 0;
    const iv = setInterval(() => { deg += 12; document.body.style.filter = `hue-rotate(${deg}deg)`; if (deg >= 360) { clearInterval(iv); document.body.style.filter = ''; } }, 30);
  } else if (effect === 'flip') {
    grid.style.transform = 'scaleX(-1)';
    setTimeout(() => grid.style.transform = '', 3000);
  } else if (effect === 'matrix') {
    document.body.style.filter = 'sepia(1) hue-rotate(90deg) saturate(3)';
    setTimeout(() => document.body.style.filter = '', 2000);
  }
}

// ─── WHISPER ───
function openWhisperModal(socketId, name) {
  S.whisperTarget = socketId;
  document.getElementById('whisper-to').textContent = name;
  document.getElementById('whisper-input').value = '';
  openModal('whisper-modal');
}

function doWhisper() {
  const text = document.getElementById('whisper-input').value.trim();
  if (!text || !S.whisperTarget) return;
  S.socket.emit('chat:whisper', { targetSocketId: S.whisperTarget, text });
}

// ─── TIMER ───
function startTimer() {
  const pill = document.getElementById('timer-pill');
  const txt = document.getElementById('timer-text');
  pill.style.display = 'flex';
  S.timerInterval = setInterval(() => {
    const left = S.expiresAt - Date.now();
    if (left <= 0) {
      clearInterval(S.timerInterval);
      txt.textContent = '00:00';
      pill.classList.add('urgent');
      triggerBomb('💥');
      launchConfetti();
      setTimeout(() => { alert('Room has self-destructed! 💥'); window.location.href = '/'; }, 2500);
      return;
    }
    const m = Math.floor(left / 60000);
    const s = Math.floor((left % 60000) / 1000);
    txt.textContent = String(m).padStart(2,'0') + ':' + String(s).padStart(2,'0');
    if (left < 60000) pill.classList.add('urgent');
  }, 1000);
}

// ─── MISC ───
function setupWindowEvents() {
  document.addEventListener('click', e => {
    if (!e.target.closest('#btn-rxn') && !e.target.closest('#rxn-picker')) {
      document.getElementById('rxn-picker').style.display = 'none';
    }
  });
  window.onbeforeunload = () => { S.socket.emit('room:leave'); S.rtc.cleanup(); };
}

function openModal(id) { document.getElementById(id).classList.add('open'); }
function closeModal(id) { document.getElementById(id).classList.remove('open'); }

document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('.modal-overlay').forEach(o => o.addEventListener('click', e => { if(e.target===o) o.classList.remove('open'); }));
  init();
});

function initials(name) { return (name||'??').replace(/#\d+$/,'').slice(0,2).toUpperCase(); }
function hex2rgba(hex, a) {
  if (!hex || !hex.startsWith('#')) return `rgba(108,71,255,${a})`;
  const r=parseInt(hex.slice(1,3),16),g=parseInt(hex.slice(3,5),16),b=parseInt(hex.slice(5,7),16);
  return `rgba(${r},${g},${b},${a})`;
}
function fmtTime(ts) { return new Date(ts).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}); }

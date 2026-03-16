/**
 * GhostRoom WebRTC Manager
 * - Peer connections
 * - Camera flip (front/back for mobile)
 * - Working voice changer via Web Audio API pitch shifting
 */
class WebRTCManager {
  constructor(socket) {
    this.socket = socket;
    this.localStream = null;       // raw mic + camera
    this.processedStream = null;   // voice-processed audio + video
    this.screenStream = null;
    this.peers = new Map();
    this.audioCtx = null;
    this.sourceNode = null;
    this.gainNode = null;
    this.pitchNode = null;        // ScriptProcessorNode for pitch shift
    this.destinationNode = null;
    this.voiceMode = 'normal';
    this.facingMode = 'user';     // 'user' | 'environment'
    this.isMuted = false;
    this.isCameraOff = false;

    this.iceConfig = {
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' }
      ]
    };
  }

  async getLocalStream() {
    try {
      this.localStream = await navigator.mediaDevices.getUserMedia({
        video: { width:{ideal:1280}, height:{ideal:720}, facingMode: this.facingMode },
        audio: { echoCancellation:true, noiseSuppression:true, sampleRate:44100, channelCount:1 }
      });
    } catch(e) {
      console.warn('Full media failed, trying audio only:', e);
      try {
        this.localStream = await navigator.mediaDevices.getUserMedia({ audio:true, video:false });
      } catch(e2) {
        console.warn('Audio only also failed:', e2);
        this.localStream = new MediaStream();
      }
    }
    this.processedStream = this.localStream;
    return this.localStream;
  }

  // ─── VOICE CHANGER (Web Audio API) ───
  async applyVoiceEffect(mode) {
    this.voiceMode = mode;
    if (!this.localStream) return;

    const audioTracks = this.localStream.getAudioTracks();
    if (!audioTracks.length) return;

    // Clean up previous audio context
    if (this.audioCtx) {
      try { await this.audioCtx.close(); } catch(e){}
    }

    if (mode === 'normal') {
      this.processedStream = this.localStream;
      this._replaceAudioInPeers(audioTracks[0]);
      return;
    }

    try {
      this.audioCtx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 44100 });

      // Source from microphone stream
      this.sourceNode = this.audioCtx.createMediaStreamSource(this.localStream);

      // Gain node (for whisper = low gain, else normal)
      this.gainNode = this.audioCtx.createGain();

      // Destination (virtual output we send to peers)
      this.destinationNode = this.audioCtx.createMediaStreamDestination();

      // Build effect chain based on mode
      let effectNode = null;
      let playbackRate = 1;

      if (mode === 'chipmunk') {
        playbackRate = 1.8;
      } else if (mode === 'deep') {
        playbackRate = 0.55;
      } else if (mode === 'robot') {
        playbackRate = 0.75;
      } else if (mode === 'whisper') {
        this.gainNode.gain.value = 0.35;
        playbackRate = 1.1;
      } else if (mode === 'alien') {
        playbackRate = 1.4;
      }

      // Pitch shifting via offline AudioContext trick
      // We use a ring-modulator + playback rate approach for real-time
      const bufferSize = 4096;
      const pitchProcessor = this.audioCtx.createScriptProcessor(bufferSize, 1, 1);

      // Circular buffer for pitch shifting
      const pitchRatio = playbackRate;
      let inputBuffer = new Float32Array(bufferSize * 4);
      let outputBuffer = new Float32Array(bufferSize * 4);
      let inputWritePos = 0;
      let outputReadPos = 0;
      let outputWritePos = 0;

      pitchProcessor.onaudioprocess = (e) => {
        const input = e.inputBuffer.getChannelData(0);
        const output = e.outputBuffer.getChannelData(0);

        // Write input to circular buffer
        for (let i = 0; i < input.length; i++) {
          inputBuffer[inputWritePos % inputBuffer.length] = input[i];
          inputWritePos++;
        }

        // Read at pitch ratio speed
        const samplesToWrite = Math.floor(input.length * pitchRatio);
        for (let i = 0; i < samplesToWrite; i++) {
          const readPos = Math.floor((inputWritePos - samplesToWrite + i) * (1 / pitchRatio));
          const idx = ((readPos % inputBuffer.length) + inputBuffer.length) % inputBuffer.length;
          outputBuffer[outputWritePos % outputBuffer.length] = inputBuffer[idx];
          outputWritePos++;
        }

        // Output
        for (let i = 0; i < output.length; i++) {
          if (outputReadPos < outputWritePos) {
            output[i] = outputBuffer[outputReadPos % outputBuffer.length];
            outputReadPos++;
          } else {
            output[i] = 0;
          }
        }

        // Robot effect: add ring modulation on top
        if (mode === 'robot') {
          const freq = 50;
          for (let i = 0; i < output.length; i++) {
            const t = (this.audioCtx.currentTime * this.audioCtx.sampleRate + i) / this.audioCtx.sampleRate;
            output[i] *= Math.sin(2 * Math.PI * freq * t) * 0.7 + 0.3;
          }
        }

        // Alien: add tremolo
        if (mode === 'alien') {
          for (let i = 0; i < output.length; i++) {
            const t = i / this.audioCtx.sampleRate;
            output[i] *= (Math.sin(2 * Math.PI * 8 * t) * 0.4 + 0.6);
          }
        }
      };

      this.pitchNode = pitchProcessor;

      // Wire it up: source → pitch → gain → destination
      this.sourceNode.connect(pitchProcessor);
      pitchProcessor.connect(this.gainNode);
      this.gainNode.connect(this.destinationNode);

      // Build processed stream with audio from Web Audio + video from localStream
      const processedAudioTrack = this.destinationNode.stream.getAudioTracks()[0];
      const videoTracks = this.localStream.getVideoTracks();

      this.processedStream = new MediaStream([
        ...(processedAudioTrack ? [processedAudioTrack] : []),
        ...videoTracks
      ]);

      // Replace audio in all existing peer connections
      if (processedAudioTrack) {
        this._replaceAudioInPeers(processedAudioTrack);
      }

    } catch(err) {
      console.error('Voice effect failed:', err);
      this.processedStream = this.localStream;
    }
  }

  _replaceAudioInPeers(newAudioTrack) {
    this.peers.forEach(pc => {
      const sender = pc.getSenders().find(s => s.track && s.track.kind === 'audio');
      if (sender && newAudioTrack) {
        sender.replaceTrack(newAudioTrack).catch(e => console.warn('replaceTrack failed:', e));
      }
    });
  }

  // ─── PEER CONNECTIONS ───
  async createPeer(targetSocketId, isInitiator) {
    if (this.peers.has(targetSocketId)) return this.peers.get(targetSocketId);

    const pc = new RTCPeerConnection(this.iceConfig);
    this.peers.set(targetSocketId, pc);

    // Add tracks from processed stream (includes voice effect)
    const streamToSend = this.processedStream || this.localStream;
    if (streamToSend) {
      streamToSend.getTracks().forEach(track => {
        pc.addTrack(track, streamToSend);
      });
    }

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        this.socket.emit('signal:ice', { targetSocketId, candidate: e.candidate });
      }
    };

    pc.ontrack = (e) => {
      const stream = e.streams[0];
      if (stream) {
        window.dispatchEvent(new CustomEvent('remote:stream', { detail: { socketId: targetSocketId, stream } }));
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        this.peers.delete(targetSocketId);
      }
    };

    if (isInitiator) {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      this.socket.emit('signal:offer', { targetSocketId, offer });
    }

    return pc;
  }

  async handleOffer(fromSocketId, offer) {
    const pc = await this.createPeer(fromSocketId, false);
    await pc.setRemoteDescription(new RTCSessionDescription(offer));
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    this.socket.emit('signal:answer', { targetSocketId: fromSocketId, answer });
  }

  async handleAnswer(fromSocketId, answer) {
    const pc = this.peers.get(fromSocketId);
    if (pc && pc.signalingState !== 'stable') {
      await pc.setRemoteDescription(new RTCSessionDescription(answer));
    }
  }

  async handleIce(fromSocketId, candidate) {
    const pc = this.peers.get(fromSocketId);
    if (pc && candidate) {
      try { await pc.addIceCandidate(new RTCIceCandidate(candidate)); } catch(e) {}
    }
  }

  removePeer(socketId) {
    const pc = this.peers.get(socketId);
    if (pc) { pc.close(); this.peers.delete(socketId); }
  }

  // ─── MEDIA CONTROLS ───
  setMicEnabled(enabled) {
    this.isMuted = !enabled;
    if (this.localStream) {
      this.localStream.getAudioTracks().forEach(t => t.enabled = enabled);
    }
  }

  setCameraEnabled(enabled) {
    this.isCameraOff = !enabled;
    if (this.localStream) {
      this.localStream.getVideoTracks().forEach(t => t.enabled = enabled);
    }
  }

  // ─── CAMERA FLIP (mobile front/back) ───
  async flipCamera() {
    this.facingMode = this.facingMode === 'user' ? 'environment' : 'user';
    try {
      const newStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: this.facingMode, width:{ideal:1280}, height:{ideal:720} },
        audio: false
      });
      const newVideoTrack = newStream.getVideoTracks()[0];

      // Replace in local stream
      const oldVideoTrack = this.localStream.getVideoTracks()[0];
      if (oldVideoTrack) {
        this.localStream.removeTrack(oldVideoTrack);
        oldVideoTrack.stop();
      }
      this.localStream.addTrack(newVideoTrack);

      // Update local video element
      window.dispatchEvent(new CustomEvent('local:video:updated', { detail: { track: newVideoTrack } }));

      // Replace in all peers
      this.peers.forEach(pc => {
        const sender = pc.getSenders().find(s => s.track && s.track.kind === 'video');
        if (sender) sender.replaceTrack(newVideoTrack).catch(e => console.warn(e));
      });

      return true;
    } catch(e) {
      console.error('Camera flip failed:', e);
      this.facingMode = this.facingMode === 'user' ? 'environment' : 'user'; // revert
      return false;
    }
  }

  // Detect if device has multiple cameras
  async hasMultipleCameras() {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const cameras = devices.filter(d => d.kind === 'videoinput');
      return cameras.length > 1;
    } catch(e) { return false; }
  }

  // ─── SCREEN SHARE ───
  async startScreenShare() {
    try {
      this.screenStream = await navigator.mediaDevices.getDisplayMedia({ video:true, audio:true });
      const screenTrack = this.screenStream.getVideoTracks()[0];

      this.peers.forEach(pc => {
        const sender = pc.getSenders().find(s => s.track && s.track.kind === 'video');
        if (sender) sender.replaceTrack(screenTrack);
      });

      screenTrack.onended = () => { window.dispatchEvent(new Event('screen:ended')); };
      return this.screenStream;
    } catch(e) { console.warn('Screen share failed:', e); return null; }
  }

  async stopScreenShare() {
    if (this.screenStream) {
      this.screenStream.getTracks().forEach(t => t.stop());
      this.screenStream = null;
      const camTrack = this.localStream && this.localStream.getVideoTracks()[0];
      if (camTrack) {
        this.peers.forEach(pc => {
          const sender = pc.getSenders().find(s => s.track && s.track.kind === 'video');
          if (sender) sender.replaceTrack(camTrack).catch(e=>{});
        });
      }
    }
  }

  cleanup() {
    this.peers.forEach(pc => pc.close());
    this.peers.clear();
    if (this.localStream) this.localStream.getTracks().forEach(t => t.stop());
    if (this.screenStream) this.screenStream.getTracks().forEach(t => t.stop());
    if (this.audioCtx) { try { this.audioCtx.close(); } catch(e){} }
  }
}

window.WebRTCManager = WebRTCManager;

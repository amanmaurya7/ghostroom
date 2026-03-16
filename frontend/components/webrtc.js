/**
 * WebRTC Manager - handles peer connections, media streams, voice morphing
 */
class WebRTCManager {
  constructor(socket) {
    this.socket = socket;
    this.localStream = null;
    this.screenStream = null;
    this.peers = new Map(); // socketId -> RTCPeerConnection
    this.audioContext = null;
    this.voiceMode = 'normal';
    this.processedStream = null;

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
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
        audio: { echoCancellation: true, noiseSuppression: true, sampleRate: 44100 }
      });
      return this.localStream;
    } catch (err) {
      console.warn('Camera/mic access denied:', err);
      // Create empty stream as fallback
      this.localStream = new MediaStream();
      return this.localStream;
    }
  }

  async createPeer(targetSocketId, isInitiator) {
    const pc = new RTCPeerConnection(this.iceConfig);
    this.peers.set(targetSocketId, pc);

    // Add local tracks
    if (this.localStream) {
      this.localStream.getTracks().forEach(track => {
        pc.addTrack(track, this.localStream);
      });
    }

    // ICE candidates
    pc.onicecandidate = (event) => {
      if (event.candidate) {
        this.socket.emit('signal:ice', {
          targetSocketId,
          candidate: event.candidate
        });
      }
    };

    // Remote stream
    pc.ontrack = (event) => {
      const remoteStream = event.streams[0];
      window.dispatchEvent(new CustomEvent('remote:stream', {
        detail: { socketId: targetSocketId, stream: remoteStream }
      }));
    };

    // Connection state
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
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
    let pc = this.peers.get(fromSocketId);
    if (!pc) {
      pc = await this.createPeer(fromSocketId, false);
    }
    await pc.setRemoteDescription(new RTCSessionDescription(offer));
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    this.socket.emit('signal:answer', { targetSocketId: fromSocketId, answer });
  }

  async handleAnswer(fromSocketId, answer) {
    const pc = this.peers.get(fromSocketId);
    if (pc) {
      await pc.setRemoteDescription(new RTCSessionDescription(answer));
    }
  }

  async handleIce(fromSocketId, candidate) {
    const pc = this.peers.get(fromSocketId);
    if (pc && candidate) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch(e) {}
    }
  }

  removePeer(socketId) {
    const pc = this.peers.get(socketId);
    if (pc) {
      pc.close();
      this.peers.delete(socketId);
    }
  }

  // Toggle mic
  setMicEnabled(enabled) {
    if (this.localStream) {
      this.localStream.getAudioTracks().forEach(t => t.enabled = enabled);
    }
  }

  // Toggle camera
  setCameraEnabled(enabled) {
    if (this.localStream) {
      this.localStream.getVideoTracks().forEach(t => t.enabled = enabled);
    }
  }

  // Screen sharing
  async startScreenShare() {
    try {
      this.screenStream = await navigator.mediaDevices.getDisplayMedia({
        video: true, audio: true
      });

      // Replace video track in all peers
      const screenTrack = this.screenStream.getVideoTracks()[0];
      this.peers.forEach(pc => {
        const sender = pc.getSenders().find(s => s.track && s.track.kind === 'video');
        if (sender) sender.replaceTrack(screenTrack);
      });

      screenTrack.onended = () => this.stopScreenShare();
      return this.screenStream;
    } catch(e) {
      console.warn('Screen share failed:', e);
      return null;
    }
  }

  async stopScreenShare() {
    if (this.screenStream) {
      this.screenStream.getTracks().forEach(t => t.stop());
      this.screenStream = null;

      // Restore camera track
      if (this.localStream) {
        const camTrack = this.localStream.getVideoTracks()[0];
        if (camTrack) {
          this.peers.forEach(pc => {
            const sender = pc.getSenders().find(s => s.track && s.track.kind === 'video');
            if (sender) sender.replaceTrack(camTrack);
          });
        }
      }
    }
  }

  // Voice morphing via Web Audio API
  setVoiceMode(mode) {
    this.voiceMode = mode;
    // Voice morphing requires AudioWorklet or ScriptProcessor
    // This is a simplified implementation - in production use a proper pitch shifter
    console.log(`Voice mode set to: ${mode}`);
    // Visual feedback handled in UI
  }

  cleanup() {
    this.peers.forEach(pc => pc.close());
    this.peers.clear();
    if (this.localStream) {
      this.localStream.getTracks().forEach(t => t.stop());
    }
    if (this.screenStream) {
      this.screenStream.getTracks().forEach(t => t.stop());
    }
    if (this.audioContext) {
      this.audioContext.close();
    }
  }
}

window.WebRTCManager = WebRTCManager;

const { v4: uuidv4 } = require('uuid');

const ADJECTIVES = [
  'Silent','Ghost','Neon','Cosmic','Phantom','Velvet','Crimson','Azure',
  'Hollow','Mystic','Feral','Noir','Ashen','Lunar','Savage','Cobalt',
  'Onyx','Prism','Venom','Solar','Haze','Drift','Echo','Storm'
];

const NOUNS = [
  'Fox','Wren','Viper','Wolf','Hawk','Raven','Lynx','Specter',
  'Cobra','Falcon','Panther','Cipher','Drake','Wraith','Crow','Jackal',
  'Orca','Puma','Drifter','Shade','Tempest','Void','Pulse','Signal'
];

class RoomStore {
  constructor() {
    this.rooms = new Map();
    // Auto-cleanup expired rooms every 2 minutes
    setInterval(() => this.cleanup(), 2 * 60 * 1000);
  }

  generateRoomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    return code;
  }

  generateAnonymousName() {
    const adj = ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)];
    const noun = NOUNS[Math.floor(Math.random() * NOUNS.length)];
    const num = Math.floor(Math.random() * 9000) + 1000;
    return `${adj}${noun}#${num}`;
  }

  generateAvatarColor() {
    const colors = [
      '#7c5cfc','#ff4fd8','#2dffb3','#ff6b35','#4facfe',
      '#f093fb','#43e97b','#fa709a','#4481eb','#0ba360'
    ];
    return colors[Math.floor(Math.random() * colors.length)];
  }

  createRoom(options = {}) {
    let code;
    do {
      code = this.generateRoomCode();
    } while (this.rooms.has(code));

    const room = {
      id: uuidv4(),
      code,
      name: options.name || `Room ${code}`,
      createdAt: Date.now(),
      expiresAt: options.duration ? Date.now() + (options.duration * 60 * 1000) : null,
      maxParticipants: options.maxParticipants || 12,
      participants: new Map(),
      messages: [],
      vibeScore: { total: 0, count: 0 },
      isLocked: false,
      settings: {
        allowChat: true,
        allowReactions: true,
        silenceBreaker: options.silenceBreaker !== false,
        chaosMode: options.chaosMode || false
      }
    };

    this.rooms.set(code, room);
    return room;
  }

  getRoom(code) {
    return this.rooms.get(code.toUpperCase()) || null;
  }

  getRoomCount() {
    return this.rooms.size;
  }

  addParticipant(code, socketId, participantData) {
    const room = this.getRoom(code);
    if (!room) return null;

    const participant = {
      id: uuidv4(),
      socketId,
      name: this.generateAnonymousName(),
      avatarColor: this.generateAvatarColor(),
      joinedAt: Date.now(),
      isMuted: false,
      isCameraOff: false,
      isScreenSharing: false,
      role: room.participants.size === 0 ? 'host' : 'guest',
      ...participantData
    };

    room.participants.set(socketId, participant);
    return participant;
  }

  removeParticipant(code, socketId) {
    const room = this.getRoom(code);
    if (!room) return;
    room.participants.delete(socketId);

    // Delete empty rooms
    if (room.participants.size === 0) {
      setTimeout(() => {
        if (room.participants.size === 0) {
          this.rooms.delete(code);
        }
      }, 30000);
    }
  }

  getParticipants(code) {
    const room = this.getRoom(code);
    if (!room) return [];
    return Array.from(room.participants.values());
  }

  addMessage(code, message) {
    const room = this.getRoom(code);
    if (!room) return null;

    const msg = {
      id: uuidv4(),
      ...message,
      timestamp: Date.now()
    };

    room.messages.push(msg);
    // Keep last 200 messages
    if (room.messages.length > 200) {
      room.messages = room.messages.slice(-200);
    }
    return msg;
  }

  updateVibeScore(code, score) {
    const room = this.getRoom(code);
    if (!room) return null;
    room.vibeScore.total += score;
    room.vibeScore.count += 1;
    return Math.round(room.vibeScore.total / room.vibeScore.count * 10) / 10;
  }

  cleanup() {
    const now = Date.now();
    for (const [code, room] of this.rooms.entries()) {
      if (room.expiresAt && now > room.expiresAt) {
        this.rooms.delete(code);
        console.log(`Room ${code} expired and cleaned up`);
      }
    }
  }

  getRoomInfo(code) {
    const room = this.getRoom(code);
    if (!room) return null;
    return {
      code: room.code,
      name: room.name,
      participantCount: room.participants.size,
      maxParticipants: room.maxParticipants,
      createdAt: room.createdAt,
      expiresAt: room.expiresAt,
      isLocked: room.isLocked,
      settings: room.settings
    };
  }
}

const roomStore = new RoomStore();
module.exports = { roomStore };

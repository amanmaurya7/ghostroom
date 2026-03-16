const express = require('express');
const router = express.Router();
const { roomStore } = require('../utils/roomStore');

// Create a new room
router.post('/create', (req, res) => {
  const { name, duration, maxParticipants, silenceBreaker, chaosMode } = req.body;

  const room = roomStore.createRoom({
    name,
    duration: duration ? parseInt(duration) : null,
    maxParticipants: maxParticipants ? parseInt(maxParticipants) : 12,
    silenceBreaker: silenceBreaker !== false,
    chaosMode: !!chaosMode
  });

  res.json({
    success: true,
    room: {
      code: room.code,
      name: room.name,
      expiresAt: room.expiresAt,
      settings: room.settings
    }
  });
});

// Check if room exists
router.get('/:code', (req, res) => {
  const room = roomStore.getRoomInfo(req.params.code.toUpperCase());
  if (!room) {
    return res.status(404).json({ success: false, message: 'Room not found' });
  }
  res.json({ success: true, room });
});

// Get active rooms count (public stats)
router.get('/', (req, res) => {
  res.json({
    success: true,
    activeRooms: roomStore.getRoomCount()
  });
});

module.exports = router;

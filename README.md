# 👻 GhostRoom — Anonymous Video Conferencing

Anonymous video calls with voice morphing, self-destructing rooms, AI silence breakers, and chaos you didn't know you needed.

---

## 🚀 Quick Start

### 1. Install Dependencies
```bash
cd backend
npm install
```

### 2. Configure Environment
```bash
cp .env.example .env
# Edit .env if needed (default port: 3000)
```

### 3. Start the Server
```bash
# Development (auto-restart)
npm run dev

# Production
npm start
```

### 4. Open in Browser
```
http://localhost:3000
```

---

## 📁 Project Structure

```
ghostroom/
├── backend/
│   ├── server.js              # Express + Socket.IO server
│   ├── package.json
│   ├── .env.example
│   ├── routes/
│   │   └── rooms.js           # REST API: create/join rooms
│   ├── socket/
│   │   └── handlers.js        # All real-time Socket.IO events
│   └── utils/
│       ├── roomStore.js        # In-memory room & participant store
│       └── silenceBreaker.js   # AI conversation prompts
│
└── frontend/
    ├── pages/
    │   ├── index.html          # Landing page
    │   └── room.html           # Call interface
    ├── styles/
    │   ├── base.css            # CSS variables, reset, shared
    │   ├── landing.css         # Landing page styles
    │   └── room.css            # Call interface styles
    └── components/
        ├── webrtc.js           # WebRTC peer connection manager
        ├── room.js             # Main room controller
        └── bingo.js            # Call Bingo game
```

---

## ✨ Features

### Core
- 📹 Multi-participant video calls (up to 12)
- 🎤 Microphone toggle
- 📹 Camera toggle  
- 🖥️ Screen sharing
- 💬 Real-time text chat
- 🔗 Room codes for easy sharing

### Anonymous by Design
- 👻 Auto-generated personas (e.g. SilentFox#4821)
- 🎭 Voice morphing (Robot, Deep, Chipmunk, Whisper)
- Zero accounts, zero logs

### Crazy Features
- 💣 Reaction Bombs — flood the screen with emojis
- 🤫 Whisper Mode — private messages mid-call
- 🤖 AI Silence Breaker — prompts after 8s of silence
- ⏱️ Self-Destruct Rooms — auto-expire timers
- 📊 Live Vibe Meter — anonymous 1-5 room rating
- 🗳️ Anonymous Polls — launch polls mid-call
- 🎲 Roles Roulette — assign random roles
- ✋ Raise Hand — signal attention
- 🃏 Call Bingo — meeting cliches bingo card
- 💥 Chaos Mode — random effects triggered by anyone

---

## 🔧 Tech Stack

| Layer | Technology |
|---|---|
| Server | Node.js + Express |
| Real-time | Socket.IO |
| Video | WebRTC (browser native) |
| Frontend | Pure HTML/CSS/JavaScript |
| State | In-memory (Map) |

---

## 🌐 Deployment

### Deploy to Railway / Render / Fly.io
1. Push to GitHub
2. Connect repo to platform
3. Set PORT env var
4. Deploy

WebRTC requires HTTPS in production — most cloud platforms handle SSL automatically.

---

## 🔒 Privacy

- No user accounts or authentication
- No message persistence after room closes
- No IP logging
- Rooms auto-delete when empty
- WebRTC is peer-to-peer — video never touches the server

---

Made with chaos and anonymity in mind.

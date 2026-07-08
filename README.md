# ConnectHub 📡

> **Real-Time Communication & Collaboration Platform**  
> Zoom + Google Meet + Miro — built from scratch with WebRTC, Socket.io, and Supabase.

[![Node.js](https://img.shields.io/badge/Node.js-18%2B-green)](https://nodejs.org)
[![Supabase](https://img.shields.io/badge/Supabase-PostgreSQL-3ECF8E)](https://supabase.com)
[![WebRTC](https://img.shields.io/badge/WebRTC-P2P-blue)](https://webrtc.org)
[![Socket.io](https://img.shields.io/badge/Socket.io-4.x-black)](https://socket.io)
[![License](https://img.shields.io/badge/License-MIT-yellow)](LICENSE)

---

## 📋 Table of Contents

1. [Overview](#overview)
2. [Features](#features)
3. [Tech Stack](#tech-stack)
4. [Architecture](#architecture)
5. [Project Structure](#project-structure)
6. [Supabase Setup](#supabase-setup)
7. [Installation](#installation)
8. [Environment Variables](#environment-variables)
9. [Running the App](#running-the-app)
10. [API Documentation](#api-documentation)
11. [Socket.io Events](#socketio-events)
12. [WebRTC Workflow](#webrtc-workflow)
13. [Security Features](#security-features)
14. [Deployment Guide](#deployment-guide)
15. [Future Enhancements](#future-enhancements)
16. [Troubleshooting](#troubleshooting)

---

## 🌟 Overview

**ConnectHub** is a production-ready, full-stack real-time communication platform built as an internship capstone project. It combines:

- **Multi-user HD video conferencing** via WebRTC peer-to-peer connections
- **Real-time chat** with typing indicators and file sharing
- **Collaborative whiteboard** synchronized across all participants
- **Screen sharing** with live broadcasting
- **Secure file storage** via Supabase Storage
- **User authentication** with Supabase Auth (JWT)
- **Real-time events** via Socket.io + Supabase Realtime

---

## ✨ Features

### 🔐 Authentication
| Feature | Status |
|---------|--------|
| Sign Up with email + username | ✅ |
| Login / Logout | ✅ |
| Forgot Password + Email Reset | ✅ |
| Session Management (JWT) | ✅ |
| Protected Routes | ✅ |
| Auto-profile creation on signup | ✅ |

### 📹 Video Conferencing
| Feature | Status |
|---------|--------|
| Create & Join Meeting Rooms | ✅ |
| Multi-user Video Grid Layout | ✅ |
| Mute / Unmute Microphone | ✅ |
| Camera On / Off | ✅ |
| Active Speaker Detection | ✅ |
| Participant Grid (1–9+ tiles) | ✅ |
| Pre-join Lobby with Device Setup | ✅ |
| Meeting Timer | ✅ |
| Leave / End Meeting | ✅ |

### 🖥️ Screen Sharing
| Feature | Status |
|---------|--------|
| Share Entire Screen | ✅ |
| Share Browser Window/Tab | ✅ |
| Stop Sharing | ✅ |
| Broadcast to All Participants | ✅ |
| Track Replacement (no reconnect) | ✅ |

### 💬 Real-Time Chat
| Feature | Status |
|---------|--------|
| In-Meeting Chat Panel | ✅ |
| Typing Indicators | ✅ |
| Message Timestamps | ✅ |
| Unread Message Counter | ✅ |
| Chat History Persistence | ✅ |
| File Attachments in Chat | ✅ |

### 📁 File Sharing
| Feature | Status |
|---------|--------|
| Upload Files (50MB max) | ✅ |
| Share in Meeting + Chat | ✅ |
| Download Files | ✅ |
| Drag & Drop Upload | ✅ |
| Supabase Storage Integration | ✅ |

### ✏️ Collaborative Whiteboard
| Feature | Status |
|---------|--------|
| Freehand Drawing (Pen) | ✅ |
| Shapes: Rectangle, Circle, Line | ✅ |
| Text Tool | ✅ |
| Eraser | ✅ |
| Color Picker | ✅ |
| Brush Size Slider | ✅ |
| Undo | ✅ |
| Clear Board | ✅ |
| Real-Time Sync (Socket.io) | ✅ |
| History Replay for Late Joiners | ✅ |

### 🔔 Notifications & Presence
| Feature | Status |
|---------|--------|
| Real-Time Notifications | ✅ |
| Online/Offline Indicators | ✅ |
| Hand Raise | ✅ |
| Emoji Reactions | ✅ |
| Notification Badge Counters | ✅ |

---

## 🛠 Tech Stack

| Layer | Technology |
|-------|-----------|
| **Frontend** | HTML5, CSS3, Vanilla JavaScript (ES Modules) |
| **Backend** | Node.js 18+, Express.js 4 |
| **Database** | Supabase PostgreSQL |
| **Auth** | Supabase Auth (JWT) |
| **Real-Time Signaling** | Socket.io 4 |
| **Media Streaming** | WebRTC (getUserMedia, RTCPeerConnection) |
| **Storage** | Supabase Storage |
| **Encryption** | Web Crypto API + HTTPS architecture |
| **Security** | Helmet.js, CORS, Rate Limiting, Input Sanitization |

---

## 🏗 Architecture

```
Browser A ←——— WebRTC (P2P) ————→ Browser B
    ↑                                   ↑
    |         Socket.io (Signaling)      |
    └——————→ Express + Socket.io ←——————┘
                    ↓
               Supabase
          ┌────────────────┐
          │  PostgreSQL DB │
          │  Auth Service  │
          │  Storage (S3)  │
          │  Realtime      │
          └────────────────┘
```

### WebRTC Flow
```
User A joins room → Socket.io 'join-room'
  → Server sends existing participants to A
  → A creates RTCPeerConnection for each participant
  → A sends SDP Offer via Socket.io 'offer' event
  → Participant receives offer, sends SDP Answer
  → ICE Candidates exchange via 'ice-candidate' events
  → P2P media stream established
```

---

## 📁 Project Structure

```
connecthub/
├── backend/
│   ├── config/
│   │   ├── supabase.js          # Supabase client setup
│   │   └── corsOptions.js       # CORS configuration
│   ├── controllers/
│   │   ├── authController.js    # Auth: signup, login, logout, forgot-pw
│   │   ├── roomController.js    # Room CRUD, messages, files
│   │   ├── profileController.js # Profile management, avatar upload
│   │   └── fileController.js   # File upload/delete
│   ├── middleware/
│   │   ├── auth.js             # JWT validation middleware
│   │   ├── rateLimiter.js      # Rate limiting per endpoint
│   │   └── validate.js         # Input sanitization + validation
│   ├── routes/
│   │   ├── auth.js             # /api/auth/*
│   │   ├── rooms.js            # /api/rooms/*
│   │   ├── profiles.js         # /api/profiles/*
│   │   ├── files.js            # /api/files/*
│   │   └── clientConfig.js     # /config.js (injects env to browser)
│   ├── socket/
│   │   └── socketServer.js     # Socket.io server, all events
│   ├── utils/
│   │   └── logger.js           # Structured logging
│   └── server.js               # Express server entrypoint
├── frontend/
│   ├── css/
│   │   ├── globals.css         # Design system, tokens, components
│   │   ├── auth.css            # Auth pages styles
│   │   ├── dashboard.css       # Dashboard styles
│   │   └── meeting.css         # Meeting room styles
│   ├── js/
│   │   ├── config.js           # Client config (reads window.__vars__)
│   │   ├── utils.js            # Toast, formatters, API helper
│   │   ├── auth.js             # Supabase auth client wrapper
│   │   ├── dashboard.js        # Dashboard app controller
│   │   ├── meeting.js          # Meeting room orchestrator
│   │   ├── webrtc.js           # WebRTC manager (P2P, media, screen)
│   │   ├── socketClient.js     # Socket.io client event manager
│   │   └── whiteboard.js       # Canvas-based whiteboard
│   ├── pages/
│   │   ├── login.html
│   │   ├── signup.html
│   │   ├── forgot-password.html
│   │   ├── dashboard.html
│   │   └── meeting.html
│   └── index.html              # Landing page
├── database.sql                # Complete Supabase schema
├── package.json
├── .env.example
└── README.md
```

---

## 🗄 Supabase Setup

### 1. Create a Supabase Project

1. Go to [supabase.com](https://supabase.com) → **New Project**
2. Choose your organization, project name, and database password
3. Select a region close to your users
4. Wait for the project to be ready (~2 minutes)

### 2. Install the Database Schema

1. In Supabase Dashboard → **SQL Editor**
2. Click **New Query**
3. Open `connecthub/database.sql` from this project
4. Copy the **entire file** and paste into the SQL Editor
5. Click **Run** ▶️
6. You should see: `ConnectHub database schema installed successfully!`

### 3. Get Your API Keys

In Supabase Dashboard → **Settings** → **API**:

| Variable | Where to find |
|----------|---------------|
| `SUPABASE_URL` | Project URL |
| `SUPABASE_ANON_KEY` | `anon` `public` key |
| `SUPABASE_SERVICE_ROLE_KEY` | `service_role` `secret` key ⚠️ |

> ⚠️ **Never expose** the `service_role` key in the browser. It's only used server-side.

### 4. Configure Email Templates (Optional)

In Supabase Dashboard → **Auth** → **Email Templates**:
- Customize your confirm email and password reset templates
- Set Site URL to your deployment URL

---

## 💻 Installation

### Prerequisites

- **Node.js** 18 or higher
- **npm** 9 or higher
- A **Supabase** project with the schema installed

### Steps

```bash
# Clone or download the project
cd connecthub

# Install dependencies
npm install

# Copy environment file
cp .env.example .env

# Edit .env with your values
# (See Environment Variables section below)

# Start development server
npm run dev
```

---

## 🔑 Environment Variables

Copy `.env.example` to `.env` and fill in all values:

```env
# Server
NODE_ENV=development
PORT=3000
FRONTEND_URL=http://localhost:3000

# Supabase (from Dashboard → Settings → API)
SUPABASE_URL=https://your-project-id.supabase.co
SUPABASE_ANON_KEY=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...
SUPABASE_SERVICE_ROLE_KEY=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...

# CORS - comma-separated allowed origins
ALLOWED_ORIGINS=http://localhost:3000

# Security
JWT_SECRET=generate-with-openssl-rand-base64-32
```

---

## 🚀 Running the App

### Development
```bash
npm run dev
# Starts with nodemon, auto-restarts on changes
# Server: http://localhost:3000
```

### Production
```bash
NODE_ENV=production npm start
```

### Application URLs
| URL | Description |
|-----|-------------|
| `http://localhost:3000` | Landing page |
| `http://localhost:3000/pages/login.html` | Login |
| `http://localhost:3000/pages/signup.html` | Sign Up |
| `http://localhost:3000/pages/dashboard.html` | Dashboard |
| `http://localhost:3000/pages/meeting.html?room=CODE` | Meeting |
| `http://localhost:3000/api/health` | Health check |

---

## 📡 API Documentation

### Auth

| Method | Endpoint | Description | Auth |
|--------|----------|-------------|------|
| `POST` | `/api/auth/signup` | Create account | — |
| `POST` | `/api/auth/login` | Sign in | — |
| `POST` | `/api/auth/logout` | Sign out | ✅ |
| `POST` | `/api/auth/forgot-password` | Send reset email | — |
| `GET` | `/api/auth/me` | Get current user | ✅ |

### Rooms

| Method | Endpoint | Description | Auth |
|--------|----------|-------------|------|
| `POST` | `/api/rooms` | Create meeting room | ✅ |
| `GET` | `/api/rooms` | List user's rooms | ✅ |
| `GET` | `/api/rooms/:code` | Get room by code | ✅ |
| `PATCH` | `/api/rooms/:id/end` | End meeting | ✅ Host |
| `GET` | `/api/rooms/:id/messages` | Chat history | ✅ |
| `GET` | `/api/rooms/:id/files` | Shared files | ✅ |

### Profiles

| Method | Endpoint | Description | Auth |
|--------|----------|-------------|------|
| `GET` | `/api/profiles/me` | Own profile | ✅ |
| `GET` | `/api/profiles/:userId` | Any profile | — |
| `PATCH` | `/api/profiles/me` | Update profile | ✅ |
| `POST` | `/api/profiles/avatar` | Upload avatar | ✅ |

### Files

| Method | Endpoint | Description | Auth |
|--------|----------|-------------|------|
| `POST` | `/api/files/upload` | Upload file | ✅ |
| `DELETE` | `/api/files/:id` | Delete file | ✅ Owner |

---

## 🔌 Socket.io Events

### Client → Server

| Event | Payload | Description |
|-------|---------|-------------|
| `join-room` | `{ roomId, roomCode }` | Join a meeting room |
| `leave-room` | — | Leave the current room |
| `offer` | `{ targetSocketId, offer }` | WebRTC SDP offer |
| `answer` | `{ targetSocketId, answer }` | WebRTC SDP answer |
| `ice-candidate` | `{ targetSocketId, candidate }` | ICE candidate |
| `media-state-change` | `{ isMuted, isVideoOff }` | Mute/video state |
| `screen-share-started` | — | Started sharing screen |
| `screen-share-stopped` | — | Stopped sharing screen |
| `chat-message` | `{ roomId, content, messageType, fileData }` | Send chat message |
| `typing-start` | — | User started typing |
| `typing-stop` | — | User stopped typing |
| `whiteboard-draw` | `{ roomId, eventData }` | Drawing event |
| `whiteboard-clear` | `{ roomId }` | Clear the board |
| `whiteboard-sync-request` | `{ roomId }` | Request board history |
| `file-shared` | `{ roomId, fileData }` | File shared notification |
| `reaction` | `{ emoji }` | Send emoji reaction |
| `raise-hand` | `{ raised }` | Raise/lower hand |
| `speaking` | `{ isSpeaking }` | Audio speaking state |

### Server → Client

| Event | Payload | Description |
|-------|---------|-------------|
| `room-participants` | `{ participants }` | Existing participants on join |
| `user-connected` | `{ socketId, userId, profile }` | New participant joined |
| `user-disconnected` | `{ socketId, userId }` | Participant left |
| `offer` | `{ offer, fromSocketId, fromProfile }` | Incoming WebRTC offer |
| `answer` | `{ answer, fromSocketId }` | Incoming WebRTC answer |
| `ice-candidate` | `{ candidate, fromSocketId }` | Incoming ICE candidate |
| `user-media-state` | `{ socketId, isMuted, isVideoOff }` | Remote media state change |
| `user-speaking` | `{ socketId, isSpeaking }` | Active speaker update |
| `screen-share-started` | `{ socketId, userId, profile }` | Remote screen share started |
| `screen-share-stopped` | `{ socketId, userId }` | Remote screen share stopped |
| `chat-message` | `{ message }` | Incoming chat message |
| `user-typing` | `{ socketId, userId, profile }` | Typing indicator |
| `user-stopped-typing` | `{ socketId, userId }` | Typing stopped |
| `whiteboard-draw` | `{ socketId, userId, eventData }` | Remote drawing event |
| `whiteboard-clear` | `{ userId }` | Board cleared |
| `whiteboard-sync` | `{ events }` | Board history for replay |
| `file-shared` | `{ userId, profile, fileData }` | File shared |
| `reaction` | `{ socketId, emoji }` | Emoji reaction |
| `hand-raised` | `{ socketId, profile, raised }` | Hand raised/lowered |
| `error` | `{ message }` | Server error |

---

## 🎥 WebRTC Workflow

```
1. User opens meeting room URL with room code
2. Pre-join lobby: getUserMedia() captures camera + mic
3. User clicks "Join Meeting"
4. Socket.io connects with JWT authentication
5. Client emits 'join-room' with roomId
6. Server:
   a. Validates JWT
   b. Fetches room from DB
   c. Adds participant to room state
   d. Sends 'room-participants' to new joiner (existing users)
   e. Sends 'user-connected' to all others
7. For each existing participant:
   a. Joiner creates RTCPeerConnection
   b. Adds local media tracks
   c. Creates SDP offer
   d. Sends via Socket.io 'offer' event
8. Each existing participant:
   a. Receives offer
   b. Creates RTCPeerConnection
   c. Sets remote description
   d. Creates SDP answer
   e. Sends via Socket.io 'answer' event
9. ICE candidate exchange via 'ice-candidate' events
10. P2P connection established — media flows directly
11. ontrack fires → remote video tile added to grid
12. Audio analysis detects active speaker → highlights tile
```

---

## 🔒 Security Features

| Feature | Implementation |
|---------|---------------|
| **JWT Validation** | Every API route validates Supabase JWT via `auth.js` middleware |
| **Row Level Security** | All Supabase tables have RLS policies — users can only access their data |
| **Socket.io Auth** | JWT validated on socket connection via middleware |
| **Rate Limiting** | Auth: 10 req/15min, API: 200 req/15min, Upload: 20/min, Rooms: 30/hr |
| **CORS** | Strict origin whitelist via environment variable |
| **Helmet.js** | HTTP security headers (CSP, XSS, HSTS, etc.) |
| **XSS Protection** | All user input sanitized server-side + HTML escaped client-side |
| **Input Validation** | UUID, room code, field presence validation on all endpoints |
| **File Validation** | MIME type whitelist + 50MB size limit |
| **Environment Isolation** | Service role key never exposed to browser — only anon key via `/config.js` |

---

## 🚢 Deployment Guide

### Deploy to Railway

```bash
# Install Railway CLI
npm install -g @railway/cli

# Login and deploy
railway login
railway init
railway up

# Set environment variables in Railway dashboard
```

### Deploy to Render

1. Connect your GitHub repo at [render.com](https://render.com)
2. **New Web Service** → select your repo
3. Build Command: `npm install`
4. Start Command: `node backend/server.js`
5. Add environment variables from `.env`

### Deploy to VPS (Nginx)

```nginx
server {
    listen 80;
    server_name yourdomain.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl;
    server_name yourdomain.com;

    ssl_certificate /etc/letsencrypt/live/yourdomain.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/yourdomain.com/privkey.pem;

    location / {
        proxy_pass http://localhost:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_cache_bypass $http_upgrade;
    }
}
```

> ⚠️ **WebRTC requires HTTPS** in production. Use Let's Encrypt (`certbot`).

---

## 🔮 Future Enhancements

- [ ] Meeting recording (MediaRecorder API)
- [ ] Background blur / virtual backgrounds
- [ ] Breakout rooms
- [ ] Meeting scheduling with calendar integration
- [ ] Polls and Q&A in meetings
- [ ] Cloud recording storage
- [ ] TURN server for restrictive networks
- [ ] Meeting analytics dashboard
- [ ] Mobile apps (React Native)
- [ ] AI-powered meeting transcription
- [ ] Webhook integrations (Slack, Teams)

---

## 🔧 Troubleshooting

### Camera/Mic not working
- Ensure the page is served over **HTTPS** or `localhost`
- Check browser permissions for camera/microphone
- Try a different browser (Chrome recommended for WebRTC)

### Socket.io connection fails
- Verify `SUPABASE_URL` and `SUPABASE_ANON_KEY` are set in `.env`
- Ensure the JWT token is valid (try logging out and back in)
- Check server logs for authentication errors

### Video grid not showing remote users
- Both users must be on the same room code
- Check browser console for WebRTC errors
- Ensure STUN servers are reachable (check firewall rules)

### Database errors
- Verify the `database.sql` was executed fully in Supabase SQL Editor
- Check RLS policies are enabled on all tables
- Ensure `SUPABASE_SERVICE_ROLE_KEY` is correct in `.env`

### "CORS error" in browser
- Add your domain to `ALLOWED_ORIGINS` in `.env`
- Restart the server after changing `.env`

---

## 📄 License

MIT License — Free for personal and commercial use.

---

## 👥 Credits

Built as an **internship capstone project** demonstrating:
- WebRTC peer-to-peer communication
- Real-time event broadcasting with Socket.io
- Supabase backend-as-a-service integration
- Secure full-stack Node.js application architecture
- Production-grade security practices

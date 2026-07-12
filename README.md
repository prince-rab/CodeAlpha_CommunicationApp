# 📡 ConnectHub

ConnectHub is a premium, real-time collaboration and video conferencing platform. Built with a modern Node.js/Express backend and a responsive glassmorphic HTML/CSS/JS frontend, it integrates multi-peer WebRTC video/audio meetings, collaborative whiteboards, instant chat, real-time notifications, and gated file sharing with owner-approval permission workflows.

<p align="center">
  <img src="https://img.shields.io/badge/Node.js-18.x-339933?style=for-the-badge&logo=node.js&logoColor=white" alt="Node.js" />
  <img src="https://img.shields.io/badge/Socket.io-4.x-010101?style=for-the-badge&logo=socket.io&logoColor=white" alt="Socket.io" />
  <img src="https://img.shields.io/badge/WebRTC-Conferencing-FF6F00?style=for-the-badge&logo=webrtc&logoColor=white" alt="WebRTC" />
  <img src="https://img.shields.io/badge/Supabase-PostgreSQL-3ECF8E?style=for-the-badge&logo=supabase&logoColor=white" alt="Supabase" />
  <img src="https://img.shields.io/badge/Frontend-Vanilla%20JS-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black" alt="JavaScript" />
</p>

---

## 🌟 Key Features

### 🎥 WebRTC Video & Audio Conferencing
- **Multi-Peer Calling**: High-quality, low-latency video and audio streams.
- **Device Management**: Change input camera, microphone, and output speaker devices on the fly.
- **Controls**: Easy toggles for camera (on/off), mic (mute/unmute), and screen sharing.

### 🎨 Collaborative Whiteboard
- **Draw Together**: Real-time collaborative canvas synchronized across participants.
- **Rich Toolkit**: Pen, brush sizing, color picker, shapes (lines, rectangles, circles), text tool, and eraser.
- **History Control**: Undo actions and clear board functionalities.

### 💬 Integrated Meeting Chat & Lobby
- **Lobby Control**: Hosts approve or deny participant requests to join the meeting.
- **Instant Chat**: End-to-end meeting chat supporting messages, emojis, and system alerts.
- **Typing Indicators**: Real-time typing indicators for active chatters.

### 📁 Advanced File Sharing Upgrades (New!)
- **Shared-in-Meeting Tracking**: Uploaded files show the meeting code in the dashboard files list.
- **Gated File Access**: Other users must click **Save** to request access.
- **Right-side Timeline Popup**: File owners receive a right-side notification popup with a **15-second countdown timeline**. If approved, access is granted; otherwise, it is automatically denied.
- **Accessed Files Log**: A dedicated dashboard tab displays saved files with details on the File Owner, Meeting Code, and access timestamp.

---

## 🔄 File Access Permission Flow

```mermaid
sequenceDiagram
    autonumber
    actor Requester as User B (Requester)
    actor Owner as User A (Owner)
    participant Server as Socket Server & API
    
    Note over Requester: Clicks "Save" on shared file
    Requester->>Server: Emit "request-file-access"
    Server->>Owner: Relay "file-access-request"
    
    Note over Owner: Shows right-side popup with 15s progress bar
    alt Owner clicks "Accept"
        Owner->>Server: Emit "approve-file-access"
        Server->>Requester: Relay "file-access-response" (Approved)
        Requester->>Server: REST POST "/api/files/access"
        Server-->>Requester: Access logged in database
        Note over Requester: Downloads file & changes button to "Saved"
    else Owner clicks "Deny" OR 15s timer expires
        Owner->>Server: Emit "deny-file-access" (or Server auto-denies)
        Server->>Requester: Relay "file-access-response" (Denied)
        Note over Requester: Shows "Access Denied" toast
    end
```

---

## 💻 Tech Stack

- **Frontend**: HTML5, Vanilla CSS3 (Custom Variables, CSS Transitions, Dark Theme, Glassmorphism), Vanilla JavaScript (ES Modules).
- **Backend**: Node.js, Express.js.
- **Real-time Networking**: Socket.io (WebSocket client-server signaling, whiteboard synchronization, chats, permission events).
- **Media Streaming**: WebRTC (RTCPeerConnection, MediaDevices APIs).
- **Database & Services**: Supabase (PostgreSQL database, Supabase Auth, Supabase Storage buckets).

---

## ⚙️ Configuration & Environment

Create a `.env` file in the project root based on the following environment variables:

| Variable | Description | Example / Default |
| --- | --- | --- |
| `PORT` | Local server port | `3000` |
| `NODE_ENV` | Running environment | `development` |
| `FRONTEND_URL` | Application root URL | `http://localhost:3000` |
| `SUPABASE_URL` | Supabase project API URL | `https://your-proj.supabase.co` |
| `SUPABASE_ANON_KEY` | Supabase client anon public API key | `eyJhbGciOiJIUzI1Ni...` |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase service role secret API key (bypasses RLS) | `eyJhbGciOiJIUzI1Ni...` |
| `ALLOWED_ORIGINS` | Allowed CORS request origins (comma-separated) | `http://localhost:3000` |
| `JWT_SECRET` | Secret key for auth token signatures | `your-jwt-secret-string` |

---

## 🚀 Setup & Quick Start

### 1. Run Database Scripts
Import and execute the SQL scripts located in the `Database Files` directory in your Supabase SQL Editor in the following order:
1. `Database Files/database.sql` — Initializes core profiles, rooms, participants, chat, and files schemas.
2. `Database Files/database_additions.sql` — Adds scheduled meetings, reactions, password checks, and views.
3. `Database Files/file_sharing_upgrades.sql` — Creates the `file_accesses` logging schema, indexes, and RLS policies.

### 2. Install Project Dependencies
Run the install command in the project root directory:
```bash
npm install
```

### 3. Setup Environment variables
Copy the template file to `.env` and fill in your Supabase credentials:
```bash
cp .env.example .env
```

### 4. Start Development Server
Launch the server locally with nodemon reload:
```bash
npm run dev
```

### 5. Access the Platform
Open your browser and navigate to:
```text
http://localhost:3000
```
Log in or sign up to create your dashboard session and start/join meeting rooms!

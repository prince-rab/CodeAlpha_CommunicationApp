/**
 * ConnectHub — WebRTC Manager
 * Handles all peer-to-peer connections, media streams, and WebRTC signaling
 */
import { WEBRTC_CONFIG } from './config.js';

export class WebRTCManager {
  constructor(socketManager) {
    this.socket = socketManager;
    this.localStream = null;
    this.screenStream = null;
    this.peers = new Map(); // socketId -> RTCPeerConnection
    this.onRemoteStream = null; // Callback(socketId, stream, profile)
    this.onPeerDisconnected = null; // Callback(socketId)
    this.onSpeakingChange = null; // Callback(socketId, isSpeaking)

    this._audioContext = null;
    this._analyserNodes = new Map();
    this._speakingTimers = new Map();
  }

  // ── Local Media ─────────────────────────────────────────────

  async getLocalStream(audioDeviceId = null, videoDeviceId = null) {
    const constraints = {
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        ...(audioDeviceId ? { deviceId: { exact: audioDeviceId } } : {})
      },
      video: {
        width: { min: 640, ideal: 1280, max: 1920 },
        height: { min: 480, ideal: 720, max: 1080 },
        frameRate: { ideal: 30 },
        ...(videoDeviceId ? { deviceId: { exact: videoDeviceId } } : {})
      }
    };

    try {
      this.localStream = await navigator.mediaDevices.getUserMedia(constraints);
      this._startAudioAnalysis(this.localStream, 'local');
      return this.localStream;
    } catch (err) {
      console.warn('Failed to get high-quality media, trying with default constraints:', err.message);
      try {
        const fallbackConstraints = {
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
            ...(audioDeviceId ? { deviceId: { exact: audioDeviceId } } : {})
          },
          video: {
            width: { ideal: 640 },
            height: { ideal: 480 },
            ...(videoDeviceId ? { deviceId: { exact: videoDeviceId } } : {})
          }
        };
        this.localStream = await navigator.mediaDevices.getUserMedia(fallbackConstraints);
        this._startAudioAnalysis(this.localStream, 'local');
        return this.localStream;
      } catch (fallbackErr) {
        console.warn('Failed to get standard video, trying audio-only:', fallbackErr.message);
        try {
          this.localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
          return this.localStream;
        } catch (e) {
          console.warn('Could not access camera or microphone:', e.message);
          // Create an empty MediaStream so the app can continue to join without permissions
          this.localStream = new MediaStream();
          return this.localStream;
        }
      }
    }
  }

  async getAvailableDevices() {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return {
      audio: devices.filter(d => d.kind === 'audioinput'),
      video: devices.filter(d => d.kind === 'videoinput'),
      speaker: devices.filter(d => d.kind === 'audiooutput')
    };
  }

  // ── Peer Connection ──────────────────────────────────────────

  createPeerConnection(targetSocketId) {
    if (this.peers.has(targetSocketId)) {
      this.peers.get(targetSocketId).close();
    }

    const pc = new RTCPeerConnection(WEBRTC_CONFIG);
    this.peers.set(targetSocketId, pc);

    // Add local tracks to connection or setup recvonly transceivers
    const audioTrack = this.localStream ? this.localStream.getAudioTracks()[0] : null;
    if (audioTrack) {
      pc.addTrack(audioTrack, this.localStream);
    } else {
      pc.addTransceiver('audio', { direction: 'recvonly' });
    }

    const videoTrack = this.localStream ? this.localStream.getVideoTracks()[0] : null;
    if (videoTrack && this.screenStream) {
      const screenTrack = this.screenStream.getVideoTracks()[0];
      if (screenTrack) {
        pc.addTrack(screenTrack, this.screenStream);
      } else {
        pc.addTrack(videoTrack, this.localStream);
      }
    } else if (videoTrack) {
      pc.addTrack(videoTrack, this.localStream);
    } else {
      pc.addTransceiver('video', { direction: 'recvonly' });
    }

    // ICE candidate handling
    pc.onicecandidate = (event) => {
      if (event.candidate) {
        this.socket.sendICECandidate(targetSocketId, event.candidate);
      }
    };

    // Connection state monitoring
    pc.onconnectionstatechange = () => {
      console.log(`[WebRTC] ${targetSocketId} state: ${pc.connectionState}`);
      if (pc.connectionState === 'failed') {
        this._restartICE(targetSocketId, pc);
      }
      if (pc.connectionState === 'disconnected' || pc.connectionState === 'closed') {
        this._cleanupPeer(targetSocketId);
      }
    };

    // Remote track received
    pc.ontrack = (event) => {
      const [remoteStream] = event.streams;
      if (remoteStream && this.onRemoteStream) {
        this.onRemoteStream(targetSocketId, remoteStream);
        this._startAudioAnalysis(remoteStream, targetSocketId);
      }
    };

    return pc;
  }

  // Create offer and send to remote peer
  async createOffer(targetSocketId) {
    const pc = this.createPeerConnection(targetSocketId);
    try {
      const offer = await pc.createOffer({
        offerToReceiveAudio: true,
        offerToReceiveVideo: true
      });
      await pc.setLocalDescription(offer);
      this.socket.sendOffer(targetSocketId, offer);
    } catch (err) {
      console.error('[WebRTC] createOffer error:', err);
      this._cleanupPeer(targetSocketId);
    }
  }

  // Handle incoming offer, create answer
  async handleOffer(fromSocketId, offer, profile) {
    const pc = this.createPeerConnection(fromSocketId);
    try {
      await pc.setRemoteDescription(new RTCSessionDescription(offer));
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      this.socket.sendAnswer(fromSocketId, answer);
    } catch (err) {
      console.error('[WebRTC] handleOffer error:', err);
      this._cleanupPeer(fromSocketId);
    }
  }

  // Handle incoming answer
  async handleAnswer(fromSocketId, answer) {
    const pc = this.peers.get(fromSocketId);
    if (!pc) return;
    try {
      if (pc.signalingState !== 'have-local-offer') return;
      await pc.setRemoteDescription(new RTCSessionDescription(answer));
    } catch (err) {
      console.error('[WebRTC] handleAnswer error:', err);
    }
  }

  // Handle incoming ICE candidate
  async handleICECandidate(fromSocketId, candidate) {
    const pc = this.peers.get(fromSocketId);
    if (!pc) return;
    try {
      await pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch (err) {
      if (!err.message.includes('ice')) console.error('[WebRTC] ICE candidate error:', err);
    }
  }

  async toggleAudio(muted, audioDeviceId = null) {
    if (!this.localStream) {
      this.localStream = new MediaStream();
    }

    if (muted) {
      // Stop and remove audio tracks to turn off mic hardware light
      this.localStream.getAudioTracks().forEach(track => {
        track.stop();
        this.localStream.removeTrack(track);
      });

      // Update all peer connections to stop sending audio
      this.peers.forEach(pc => {
        const transceiver = pc.getTransceivers().find(t => t.receiver.track.kind === 'audio');
        if (transceiver) {
          transceiver.direction = 'recvonly';
          transceiver.sender.replaceTrack(null);
        }
      });
    } else {
      // If we don't have an active audio track, request it
      if (this.localStream.getAudioTracks().length === 0) {
        const constraints = {
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
            ...(audioDeviceId ? { deviceId: { exact: audioDeviceId } } : {})
          }
        };
        const stream = await navigator.mediaDevices.getUserMedia(constraints);
        const newTrack = stream.getAudioTracks()[0];
        if (newTrack) {
          this.localStream.addTrack(newTrack);
          this._startAudioAnalysis(this.localStream, 'local');

          // Update peers with the new track
          this.peers.forEach((pc, socketId) => {
            const transceiver = pc.getTransceivers().find(t => t.receiver.track.kind === 'audio');
            if (transceiver) {
              transceiver.direction = 'sendrecv';
              transceiver.sender.replaceTrack(newTrack);
              this.createOffer(socketId); // Trigger renegotiation
            } else {
              pc.addTrack(newTrack, this.localStream);
              this.createOffer(socketId);
            }
          });
        }
      }
    }
  }

  async toggleVideo(off, videoDeviceId = null) {
    if (!this.localStream) {
      this.localStream = new MediaStream();
    }

    if (off) {
      // Stop and remove video tracks to turn off camera hardware light
      this.localStream.getVideoTracks().forEach(track => {
        track.stop();
        this.localStream.removeTrack(track);
      });

      // Update all peer connections to stop sending video
      this.peers.forEach(pc => {
        const transceiver = pc.getTransceivers().find(t => t.receiver.track.kind === 'video');
        if (transceiver) {
          transceiver.direction = 'recvonly';
          transceiver.sender.replaceTrack(null);
        }
      });
    } else {
      // If we don't have an active video track, request it
      if (this.localStream.getVideoTracks().length === 0) {
        const constraints = {
          video: {
            width: { min: 640, ideal: 1280, max: 1920 },
            height: { min: 480, ideal: 720, max: 1080 },
            frameRate: { ideal: 30 },
            ...(videoDeviceId ? { deviceId: { exact: videoDeviceId } } : {})
          }
        };
        let stream;
        try {
          stream = await navigator.mediaDevices.getUserMedia(constraints);
        } catch (err) {
          console.warn('Failed to get high-quality video track, trying default constraints:', err.message);
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              width: { ideal: 640 },
              height: { ideal: 480 },
              ...(videoDeviceId ? { deviceId: { exact: videoDeviceId } } : {})
            }
          });
        }
        const newTrack = stream.getVideoTracks()[0];
        if (newTrack) {
          this.localStream.addTrack(newTrack);

          // Update peers with the new track (unless screensharing is active)
          this.peers.forEach((pc, socketId) => {
            if (this.screenStream) return;
            const transceiver = pc.getTransceivers().find(t => t.receiver.track.kind === 'video');
            if (transceiver) {
              transceiver.direction = 'sendrecv';
              transceiver.sender.replaceTrack(newTrack);
              this.createOffer(socketId); // Trigger renegotiation
            } else {
              pc.addTrack(newTrack, this.localStream);
              this.createOffer(socketId);
            }
          });
        }
      }
    }
  }

  // ── Screen Sharing ───────────────────────────────────────────

  async startScreenShare(onStop) {
    try {
      this.screenStream = await navigator.mediaDevices.getDisplayMedia({
        video: { cursor: 'always' },
        audio: {
          echoCancellation: true,
          noiseSuppression: false,
          sampleRate: 44100
        }
      });

      // Replace video track in all peer connections
      const screenTrack = this.screenStream.getVideoTracks()[0];
      this.peers.forEach(pc => {
        const transceiver = pc.getTransceivers().find(t => t.receiver.track.kind === 'video');
        if (transceiver) {
          transceiver.direction = 'sendrecv';
          transceiver.sender.replaceTrack(screenTrack);
        }
      });

      // Handle user stopping screen share via browser UI
      screenTrack.onended = () => {
        this.stopScreenShare();
        if (onStop) onStop();
      };

      return this.screenStream;
    } catch (err) {
      if (err.name === 'NotAllowedError') throw new Error('Screen share permission denied');
      throw err;
    }
  }

  async stopScreenShare() {
    if (!this.screenStream) return;
    this.screenStream.getTracks().forEach(t => t.stop());
    this.screenStream = null;

    // Restore camera track
    if (this.localStream) {
      const cameraTrack = this.localStream.getVideoTracks()[0];
      this.peers.forEach(pc => {
        const transceiver = pc.getTransceivers().find(t => t.receiver.track.kind === 'video');
        if (transceiver) {
          if (cameraTrack) {
            transceiver.direction = 'sendrecv';
            transceiver.sender.replaceTrack(cameraTrack);
          } else {
            transceiver.direction = 'recvonly';
            transceiver.sender.replaceTrack(null);
          }
        }
      });
    }
  }

  // ── Audio Analysis (Active Speaker Detection) ────────────────

  _startAudioAnalysis(stream, id) {
    try {
      if (!this._audioContext) {
        this._audioContext = new (window.AudioContext || window.webkitAudioContext)();
      }
      const audioTracks = stream.getAudioTracks();
      if (!audioTracks.length) return;

      const source = this._audioContext.createMediaStreamSource(stream);
      const analyser = this._audioContext.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.3;
      source.connect(analyser);

      this._analyserNodes.set(id, analyser);
      this._pollSpeaking(id, analyser);
    } catch (err) {
      console.warn('[WebRTC] Audio analysis setup failed:', err.message);
    }
  }

  _pollSpeaking(id, analyser) {
    const dataArray = new Uint8Array(analyser.frequencyBinCount);
    let isSpeaking = false;

    const check = () => {
      analyser.getByteFrequencyData(dataArray);
      const avg = dataArray.reduce((sum, v) => sum + v, 0) / dataArray.length;
      const newSpeaking = avg > 15;

      if (newSpeaking !== isSpeaking) {
        isSpeaking = newSpeaking;
        if (this.onSpeakingChange) this.onSpeakingChange(id, isSpeaking);
        if (id !== 'local') {
          this.socket.sendSpeaking(isSpeaking);
        }
      }
    };

    const interval = setInterval(check, 200);
    this._speakingTimers.set(id, interval);
  }

  // ── ICE Restart ──────────────────────────────────────────────

  async _restartICE(targetSocketId, pc) {
    try {
      console.log('[WebRTC] Attempting ICE restart for', targetSocketId);
      const offer = await pc.createOffer({ iceRestart: true });
      await pc.setLocalDescription(offer);
      this.socket.sendOffer(targetSocketId, offer);
    } catch (err) {
      console.error('[WebRTC] ICE restart failed:', err);
    }
  }

  // ── Cleanup ──────────────────────────────────────────────────

  _cleanupPeer(socketId) {
    const pc = this.peers.get(socketId);
    if (pc) {
      pc.close();
      this.peers.delete(socketId);
    }
    const interval = this._speakingTimers.get(socketId);
    if (interval) {
      clearInterval(interval);
      this._speakingTimers.delete(socketId);
    }
    this._analyserNodes.delete(socketId);
    if (this.onPeerDisconnected) this.onPeerDisconnected(socketId);
  }

  disconnectAll() {
    this.peers.forEach((pc, id) => this._cleanupPeer(id));
    this._speakingTimers.forEach(i => clearInterval(i));
    this._speakingTimers.clear();

    if (this.localStream) {
      this.localStream.getTracks().forEach(t => t.stop());
      this.localStream = null;
    }
    if (this.screenStream) {
      this.screenStream.getTracks().forEach(t => t.stop());
      this.screenStream = null;
    }
    if (this._audioContext) {
      this._audioContext.close();
      this._audioContext = null;
    }
  }
}

/**
 * webrtc.js — Real-time voice chat via WebRTC.
 *
 * Uses STUN/TURN servers fetched from the backend.
 * Mesh topology: each pair of peers gets a direct RTCPeerConnection.
 */

const VoiceChat = {
  socket: null,
  localStream: null,
  peers: {},        // socketId -> RTCPeerConnection
  active: false,
  iceServers: [],

  async init(socket) {
    this.socket = socket;
    try {
      const r = await fetch('/api/ice-servers');
      const data = await r.json();
      this.iceServers = data.iceServers || [];
    } catch {
      this.iceServers = [{ urls: 'stun:stun.l.google.com:19302' }];
    }

    // Listen for signals
    socket.on('rtc:signal', async ({ from, data }) => {
      await this.handleSignal(from, data);
    });

    socket.on('rtc:user-joined', ({ socketId }) => {
      if (this.active && socketId !== this.socket.id) {
        // The newcomer should initiate; existing peers will respond
      }
    });
  },

  async start() {
    if (this.active) return;
    this.localStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false,
    });
    this.active = true;
    this.socket.emit('rtc:join');
    this.syncPeers();
  },

  stop() {
    Object.values(this.peers).forEach(pc => pc.close());
    this.peers = {};
    this.localStream?.getTracks().forEach(t => t.stop());
    this.localStream = null;
    this.active = false;
    // Clean up audio elements
    document.querySelectorAll('audio[data-peer]').forEach(el => el.remove());
  },

  syncPeers(playerIds) {
    if (!this.active) return;
    const ids = (playerIds || []).filter(id => id !== this.socket.id);

    // Create new peer connections
    ids.forEach(id => {
      if (!this.peers[id]) {
        this.ensurePeer(id, this.socket.id < id);
      }
    });

    // Remove stale peers
    Object.keys(this.peers).forEach(id => {
      if (!ids.includes(id)) {
        this.peers[id].close();
        delete this.peers[id];
        const audio = document.getElementById('audio-' + id);
        if (audio) audio.remove();
      }
    });
  },

  ensurePeer(peerId, initiate) {
    if (this.peers[peerId]) return this.peers[peerId];

    const config = { iceServers: this.iceServers };
    const pc = new RTCPeerConnection(config);

    // Add local tracks
    this.localStream?.getTracks().forEach(track => {
      pc.addTrack(track, this.localStream);
    });

    // ICE candidates
    pc.onicecandidate = e => {
      if (e.candidate) {
        this.socket.emit('rtc:signal', { to: peerId, data: { candidate: e.candidate } });
      }
    };

    // Remote stream
    pc.ontrack = e => {
      let audio = document.getElementById('audio-' + peerId);
      if (!audio) {
        audio = document.createElement('audio');
        audio.id = 'audio-' + peerId;
        audio.dataset.peer = 'true';
        audio.autoplay = true;
        audio.controls = false;
        document.body.appendChild(audio);
      }
      audio.srcObject = e.streams[0];
    };

    // Connection state
    pc.onconnectionstatechange = () => {
      console.log(`[rtc] ${peerId}: ${pc.connectionState}`);
      if (pc.connectionState === 'failed') {
        pc.restartIce();
      }
    };

    this.peers[peerId] = pc;

    if (initiate) {
      this.createOffer(peerId);
    }

    return pc;
  },

  async createOffer(peerId) {
    const pc = this.ensurePeer(peerId, false);
    const offer = await pc.createOffer({ offerToReceiveAudio: true });
    await pc.setLocalDescription(offer);
    this.socket.emit('rtc:signal', { to: peerId, data: { description: pc.localDescription } });
  },

  async handleSignal(from, data) {
    if (!this.active) return;
    const pc = this.ensurePeer(from, false);

    if (data.description) {
      await pc.setRemoteDescription(data.description);
      if (data.description.type === 'offer') {
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        this.socket.emit('rtc:signal', { to: from, data: { description: pc.localDescription } });
      }
    }

    if (data.candidate) {
      try { await pc.addIceCandidate(data.candidate); }
      catch (e) { /* ignore duplicate/stale candidates */ }
    }
  },
};

if (typeof window !== 'undefined') {
  window.VoiceChat = VoiceChat;
}

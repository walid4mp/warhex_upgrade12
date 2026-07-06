/**
 * server.js — Warhex Online Arena
 *
 * Full multiplayer backend:
 *  • PostgreSQL / JSON-fallback data layer
 *  • JWT auth with bcrypt
 *  • Socket.IO real-time rooms + game state
 *  • WebRTC signalling (STUN + TURN config served to clients)
 *  • Rate limiting + helmet security
 *  • Match saving + leaderboard
 */
require('dotenv').config();
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const cors = require('cors');
const { v4: uuidv4 } = require('uuid');

const db = require('./db');

// ──────────────── Config ────────────────
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '7d';
const NODE_ENV = process.env.NODE_ENV || 'development';

db.initPg();

// ──────────────── ICE servers ────────────────
function getIceServers() {
  const ice = [{ urls: process.env.STUN_URL || 'stun:stun.l.google.com:19302' }];
  if (process.env.TURN_URL) {
    ice.push({
      urls: process.env.TURN_URL,
      username: process.env.TURN_USERNAME || '',
      credential: process.env.TURN_CREDENTIAL || '',
    });
  }
  return ice;
}

// ──────────────── App ────────────────
const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: process.env.CLIENT_ORIGIN || '*', methods: ['GET', 'POST'] },
  maxHttpBufferSize: 1e6,
});

app.set('trust proxy', 1);
app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));
app.use(cors({ origin: process.env.CLIENT_ORIGIN || '*' }));
app.use(express.json({ limit: '100kb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ──────────────── Rate limiters ────────────────
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 30, message: { error: 'طلبات كثيرة، حاول لاحقًا' } });
const apiLimiter = rateLimit({ windowMs: 60 * 1000, max: 60, message: { error: 'طلبات كثيرة' } });
app.use('/api/', apiLimiter);
app.use('/api/login', authLimiter);
app.use('/api/register', authLimiter);

// ──────────────── Auth helpers ────────────────
function signToken(username) {
  return jwt.sign({ username }, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });
}
function verifyToken(token) {
  try { return jwt.verify(token, JWT_SECRET); }
  catch { return null; }
}

// ──────────────── REST API ────────────────
app.get('/api/health', (_, res) => res.json({ ok: true, db: db.isPG() ? 'postgresql' : 'json', ts: Date.now() }));

app.get('/api/ice-servers', (_, res) => res.json({ iceServers: getIceServers() }));

app.post('/api/register', async (req, res) => {
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');
  if (username.length < 3 || username.length > 32) return res.status(400).json({ error: 'الاسم لازم 3-32 حرف' });
  if (password.length < 4) return res.status(400).json({ error: 'كلمة المرور قصيرة جدًا' });
  if (await db.findUser(username)) return res.status(409).json({ error: 'الاسم مستخدم بالفعل' });
  const hash = bcrypt.hashSync(password, 12);
  const user = await db.createUser(username, hash);
  const token = signToken(username);
  res.json({ token, user: await db.safeUser(user) });
});

app.post('/api/login', async (req, res) => {
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');
  const user = await db.findUser(username);
  if (!user || !bcrypt.compareSync(password, user.password_hash || user.password)) {
    return res.status(401).json({ error: 'اسم المستخدم أو كلمة المرور غير صحيحة' });
  }
  const token = signToken(username);
  await db.updateUserStats(username, {});
  res.json({ token, user: await db.safeUser(user) });
});

app.get('/api/profile', async (req, res) => {
  const decoded = verifyToken(req.headers.authorization?.replace('Bearer ', ''));
  if (!decoded) return res.status(401).json({ error: 'غير مصرح' });
  const user = await db.findUser(decoded.username);
  if (!user) return res.status(404).json({ error: 'غير موجود' });
  res.json({ user: await db.safeUser(user) });
});

app.get('/api/leaderboard', async (_, res) => {
  res.json({ leaderboard: await db.getLeaderboard(20) });
});

app.get('/api/history/:username', async (req, res) => {
  const history = await db.getMatchHistory(req.params.username, 20);
  res.json({ history });
});

// ──────────────── Rooms (in-memory) ────────────────
const rooms = new Map();
const socketToRoom = new Map();
const socketToUser = new Map();

function roomSnapshot(room) {
  return {
    code: room.code,
    name: room.name,
    gameType: room.gameType,
    hostId: room.hostId,
    players: room.players,
    chat: room.chat.slice(-50),
    gameState: room.gameState || null,
    startedAt: room.startedAt || null,
  };
}
function emitRoom(room) {
  io.to(room.code).emit('room:update', roomSnapshot(room));
}

async function finishMatch(room) {
  if (!room.gameState || room.finished) return;
  room.finished = true;
  const gs = room.gameState;
  const winnerUsername = gs.winnerUsername || gs.winner;
  const isDraw = gs.winner === 'draw' || !gs.winner || gs.winner === 'forfeit' && !winnerUsername;

  // For forfeit: winner is winnerUsername (the remaining player), loser is the one who left
  const allPlayerNames = Object.keys(gs.playerColors || {});
  // Include players who may have already left (from playerColors)
  const playerList = room.players.length > 0 ? room.players : allPlayerNames.map(name => ({ username: name }));

  const players = playerList.map(p => {
    const isWinner = p.username === winnerUsername || gs.winner === (gs.playerColors?.[p.username]);
    const result = isDraw ? 'draw' : isWinner ? 'win' : 'loss';
    return {
      username: p.username,
      color: gs.playerColors?.[p.username] || p.color || null,
      result,
    };
  });
  const matchId = await db.saveMatch({
    game_type: room.gameType,
    room_code: room.code,
    players,
    winner: gs.winnerUsername || gs.winner || null,
    state_snapshot: gs,
    duration_sec: room.startedAt ? Math.floor((Date.now() - room.startedAt) / 1000) : 0,
  });
  // Update stats for each player
  for (const p of players) {
    await db.updateUserStats(p.username, {
      win: p.result === 'win',
      loss: p.result === 'loss',
      draw: p.result === 'draw',
      xpGain: p.result === 'win' ? 100 : p.result === 'draw' ? 30 : 10,
    });
  }
  console.log(`[match] #${matchId} saved — ${room.gameType} — winner: ${gs.winner || 'draw'}`);
}

// ──────────────── Socket.IO ────────────────
io.on('connection', socket => {
  console.log('[io] connect', socket.id);

  // ── Auth ──
  socket.on('session:auth', token => {
    const decoded = verifyToken(token);
    if (!decoded) return socket.emit('session:auth:error', 'توكن غير صالح');
    socket.data.username = decoded.username;
    socketToUser.set(socket.id, decoded.username);
    socket.emit('session:auth:ok', { username: decoded.username, socketId: socket.id });
  });

  function ensureAuth() { return !!socket.data.username; }
  function me() { return socket.data.username; }

  // ── Room management ──
  socket.on('room:create', ({ gameType, name }) => {
    if (!ensureAuth()) return socket.emit('room:error', 'سجّل دخول أولاً');
    const code = crypto.randomBytes(4).toString('hex').slice(0, 6).toUpperCase();
    const room = {
      code,
      name: name || `${gameType} room`,
      gameType: gameType || 'chess',
      hostId: socket.id,
      players: [{ socketId: socket.id, username: me(), ready: false }],
      chat: [{ sender: 'System', text: `تم إنشاء غرفة ${gameType}`, ts: Date.now() }],
      gameState: null,
      startedAt: null,
      finished: false,
    };
    rooms.set(code, room);
    socket.join(code);
    socketToRoom.set(socket.id, code);
    emitRoom(room);
  });

  socket.on('room:join', code => {
    if (!ensureAuth()) return socket.emit('room:error', 'سجّل دخول أولاً');
    const room = rooms.get(String(code || '').toUpperCase());
    if (!room) return socket.emit('room:error', 'الغرفة غير موجودة');
    const maxPlayers = { chess: 2, ludo: 4, jackaroo: 4, warhex: 2, connect4: 2 }[room.gameType] || 4;
    if (room.players.length >= maxPlayers) return socket.emit('room:error', 'الغرفة ممتلئة');
    if (room.players.some(p => p.username === me())) return;
    room.players.push({ socketId: socket.id, username: me(), ready: false });
    room.chat.push({ sender: 'System', text: `${me()} دخل الغرفة`, ts: Date.now() });
    socket.join(room.code);
    socketToRoom.set(socket.id, room.code);
    emitRoom(room);
  });

  socket.on('room:leave', () => leaveRoom(socket));

  socket.on('room:chat', text => {
    const code = socketToRoom.get(socket.id);
    const room = rooms.get(code);
    if (!room || !text) return;
    room.chat.push({ sender: me(), text: String(text).slice(0, 500), ts: Date.now() });
    emitRoom(room);
  });

  socket.on('player:ready', () => {
    const code = socketToRoom.get(socket.id);
    const room = rooms.get(code);
    if (!room) return;
    const p = room.players.find(x => x.socketId === socket.id);
    if (p) p.ready = !p.ready;
    emitRoom(room);
  });

  // ── Game start (host only) ──
  socket.on('game:start', () => {
    const code = socketToRoom.get(socket.id);
    const room = rooms.get(code);
    if (!room || room.hostId !== socket.id) return;
    if (room.players.length < 2) return socket.emit('room:error', 'لازم لاعبين على الأقل');
    // Client will send initial game state via game:state
    room.startedAt = Date.now();
    room.finished = false;
    room.gameState = null;
    emitRoom(room);
    io.to(room.code).emit('game:start', { gameType: room.gameType, players: room.players });
  });

  // ── Game state sync (authoritative host model) ──
  socket.on('game:state', state => {
    const code = socketToRoom.get(socket.id);
    const room = rooms.get(code);
    if (!room || room.hostId !== socket.id) return;
    room.gameState = state;
    emitRoom(room);
    if (state.winner) finishMatch(room);
  });

  // ── Game action relay ──
  socket.on('game:action', payload => {
    const code = socketToRoom.get(socket.id);
    const room = rooms.get(code);
    if (!room) return;
    // Relay to host who applies the action authoritatively
    io.to(room.hostId).emit('game:action', {
      ...payload,
      senderSocketId: socket.id,
      sender: me(),
    });
    // Also echo to all so non-hosts see immediately if host processes
    socket.to(room.code).emit('game:action', {
      ...payload,
      senderSocketId: socket.id,
      sender: me(),
    });
  });

  // ── WebRTC signalling ──
  socket.on('rtc:signal', ({ to, data }) => {
    if (!to || !data) return;
    io.to(to).emit('rtc:signal', { from: socket.id, data, sender: me() });
  });

  socket.on('rtc:join', () => {
    const code = socketToRoom.get(socket.id);
    const room = rooms.get(code);
    if (!room) return;
    // Notify others in room that this user has voice enabled
    socket.to(room.code).emit('rtc:user-joined', { socketId: socket.id, username: me() });
  });

  // ── Disconnect ──
  socket.on('disconnect', () => {
    console.log('[io] disconnect', socket.id);
    leaveRoom(socket);
    socketToUser.delete(socket.id);
  });
});

function leaveRoom(socket) {
  const code = socketToRoom.get(socket.id);
  if (!code) return;
  const room = rooms.get(code);
  socketToRoom.delete(socket.id);
  if (!room) return;
  room.players = room.players.filter(p => p.socketId !== socket.id);
  if (room.players.length === 0) {
    rooms.delete(code);
    return;
  }
  if (room.hostId === socket.id) room.hostId = room.players[0].socketId;
  room.chat.push({ sender: 'System', text: `${socket.data.username || 'لاعب'} غادر`, ts: Date.now() });
  // If game in progress, mark as forfeit — the leaving player loses
  if (room.gameState && !room.gameState.winner) {
    room.gameState.winner = 'forfeit';
    // The player who left forfeits — the remaining player wins
    const remainingPlayer = room.players[0];
    const leftUsername = socket.data.username;
    room.gameState.winnerUsername = remainingPlayer?.username || null;
    // Update playerColors so result mapping works: winner = remaining, loser = left
    if (!room.gameState.playerColors) room.gameState.playerColors = {};
    room.gameState.playerColors[leftUsername] = 'forfeit_loser';
    if (remainingPlayer) room.gameState.playerColors[remainingPlayer.username] = 'forfeit_winner';
    finishMatch(room);
  }
  emitRoom(room);
}

// ──────────────── SPA fallback ────────────────
app.get('*', (_, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

server.listen(PORT, () => {
  console.log(`\n  ⚔  Warhex Online Arena  —  http://localhost:${PORT}`);
  console.log(`  DB: ${db.isPG() ? 'PostgreSQL' : 'JSON fallback'}  |  ENV: ${NODE_ENV}\n`);
});

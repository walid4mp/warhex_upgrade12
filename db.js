/**
 * db.js — Unified data layer.
 *
 * Uses PostgreSQL (pg) when DATABASE_URL is available.
 * Falls back to JSON files in /data for zero-config local dev.
 *
 * Every method returns a Promise.
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

const DATA_DIR = path.join(__dirname, 'data');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const MATCHES_FILE = path.join(DATA_DIR, 'matches.json');

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(USERS_FILE)) fs.writeFileSync(USERS_FILE, '[]');
if (!fs.existsSync(MATCHES_FILE)) fs.writeFileSync(MATCHES_FILE, '[]');

let pool = null;
let usePG = false;
let pgVerified = false; // true only after a successful round-trip

function initPg() {
  const cs = process.env.DATABASE_URL;
  if (!cs || cs.includes('user:password@localhost')) {
    console.log('[db] No valid DATABASE_URL — using JSON fallback.');
    return false;
  }
  try {
    pool = new Pool({
      connectionString: cs,
      ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : undefined,
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000,
    });
    // Test the connection asynchronously; fall back on failure
    pool.query('SELECT 1').then(() => {
      usePG = true;
      pgVerified = true;
      console.log('[db] PostgreSQL connected and verified.');
    }).catch(err => {
      console.warn('[db] PG connection failed, using JSON fallback:', err.message);
      usePG = false;
      pool = null;
    });
    // Optimistically set usePG so first request doesn't race; will be corrected by test
    usePG = true;
    return true;
  } catch (e) {
    console.warn('[db] PG init failed, using JSON fallback:', e.message);
    return false;
  }
}

// Wrap PG calls with automatic fallback
async function pgQuery(text, params) {
  if (!pool) throw new Error('no pool');
  try {
    return await pool.query(text, params);
  } catch (err) {
    console.warn('[db] PG query failed, falling back to JSON:', err.message);
    usePG = false;
    throw err;
  }
}

// ──────────────── Helpers (JSON mode) ────────────────
function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { return []; }
}
function writeJson(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

// ──────────────── Users ────────────────
async function findUser(username) {
  if (usePG && pool) {
    try {
      const r = await pgQuery('SELECT * FROM users WHERE LOWER(username) = LOWER($1)', [username]);
      return r.rows[0] || null;
    } catch { /* fall through to JSON */ }
  }
  return readJson(USERS_FILE).find(u => u.username.toLowerCase() === username.toLowerCase()) || null;
}

async function createUser(username, passwordHash) {
  if (usePG && pool) {
    try {
      const r = await pgQuery(
        `INSERT INTO users (username, password_hash)
         VALUES ($1, $2) RETURNING id, username, avatar, coins, gems, level, wins, losses, draws`,
        [username, passwordHash]
      );
      return r.rows[0];
    } catch { /* fall through */ }
  }
  const users = readJson(USERS_FILE);
  const user = {
    id: users.length + 1,
    username,
    password: passwordHash,
    avatar: '♞',
    coins: 127150,
    gems: 10255,
    level: 1,
    xp: 0,
    wins: 0,
    losses: 0,
    draws: 0,
    created_at: new Date().toISOString(),
  };
  users.push(user);
  writeJson(USERS_FILE, users);
  return user;
}

async function updateUserStats(username, { win, loss, draw, xpGain }) {
  if (usePG && pool) {
    try {
      await pgQuery(
        `UPDATE users SET
           wins   = wins   + COALESCE($2, 0),
           losses = losses + COALESCE($3, 0),
           draws  = draws  + COALESCE($4, 0),
           xp     = xp     + COALESCE($5, 0),
           level  = GREATEST(1, (xp + COALESCE($5,0)) / 500 + 1)::int,
           coins  = coins  + COALESCE($6, 0),
           last_login = NOW()
         WHERE LOWER(username) = LOWER($1)`,
        [username,
         win ? 1 : 0,
         loss ? 1 : 0,
         draw ? 1 : 0,
         xpGain || 0,
         win ? 50 : (draw ? 15 : 0)]
      );
      return;
    } catch { /* fall through */ }
  }
  const users = readJson(USERS_FILE);
  const u = users.find(x => x.username.toLowerCase() === username.toLowerCase());
  if (u) {
    if (win)  { u.wins++; u.coins += 50; }
    if (loss) { u.losses++; }
    if (draw) { u.draws++; u.coins += 15; }
    u.xp = (u.xp || 0) + (xpGain || 0);
    u.level = Math.max(1, Math.floor((u.xp || 0) / 500) + 1);
    u.last_login = new Date().toISOString();
    writeJson(USERS_FILE, users);
  }
}

async function safeUser(user) {
  return {
    id: user.id,
    username: user.username,
    avatar: user.avatar || '♞',
    coins: user.coins || 0,
    gems: user.gems || 0,
    level: user.level || 1,
    xp: user.xp || 0,
    wins: user.wins || 0,
    losses: user.losses || 0,
    draws: user.draws || 0,
  };
}

async function getLeaderboard(limit = 20) {
  if (usePG && pool) {
    try {
      const r = await pgQuery('SELECT * FROM leaderboard LIMIT $1', [limit]);
      return r.rows;
    } catch { /* fall through */ }
  }
  const users = readJson(USERS_FILE).map(u => ({
    username: u.username,
    wins: u.wins || 0,
    losses: u.losses || 0,
    draws: u.draws || 0,
    total_games: (u.wins || 0) + (u.losses || 0) + (u.draws || 0),
    win_rate: (u.wins || u.losses) ? Math.round((u.wins||0) / ((u.wins||0) + (u.losses||0)) * 1000) / 10 : 0,
    level: u.level || 1,
    coins: u.coins || 0,
  }));
  return users.sort((a, b) => b.wins - a.wins).slice(0, limit);
}

// ──────────────── Matches ────────────────
async function saveMatch(match) {
  if (usePG && pool) {
    try {
      const r = await pgQuery(
        `INSERT INTO matches (game_type, room_code, players, winner, state_snapshot, duration_sec)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [match.game_type, match.room_code, JSON.stringify(match.players), match.winner,
         JSON.stringify(match.state_snapshot), match.duration_sec || 0]
      );
      const matchId = r.rows[0].id;
      for (const p of match.players) {
        await pgQuery(
          'INSERT INTO match_players (match_id, username, color, result) VALUES ($1,$2,$3,$4)',
          [matchId, p.username, p.color, p.result]
        );
      }
      return matchId;
    } catch { /* fall through */ }
  }
  const matches = readJson(MATCHES_FILE);
  const m = { id: matches.length + 1, ...match, finished_at: new Date().toISOString() };
  matches.push(m);
  writeJson(MATCHES_FILE, matches);
  return m.id;
}

async function getMatchHistory(username, limit = 20) {
  if (usePG && pool) {
    try {
      const r = await pgQuery(
        `SELECT m.* FROM matches m
         JOIN match_players mp ON mp.match_id = m.id
         WHERE LOWER(mp.username) = LOWER($1)
         ORDER BY m.finished_at DESC LIMIT $2`,
        [username, limit]
      );
      return r.rows;
    } catch { /* fall through */ }
  }
  return readJson(MATCHES_FILE)
    .filter(m => m.players.some(p => p.username.toLowerCase() === username.toLowerCase()))
    .sort((a, b) => new Date(b.finished_at) - new Date(a.finished_at))
    .slice(0, limit);
}

module.exports = {
  initPg,
  findUser,
  createUser,
  updateUserStats,
  safeUser,
  getLeaderboard,
  saveMatch,
  getMatchHistory,
  isPG: () => usePG,
};

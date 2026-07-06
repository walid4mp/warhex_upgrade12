/**
 * app.js — Warhex Online Arena main client logic.
 *
 * Handles auth, rooms, game dispatching, and voice chat.
 */

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];

const state = {
  token: localStorage.getItem('warhex_token') || '',
  user: JSON.parse(localStorage.getItem('warhex_user') || 'null'),
  socket: null,
  room: null,
  selectedGame: 'chess',
  voiceActive: false,
};

// ──────────────── API ────────────────
async function api(path, body, method = 'POST') {
  const opts = { method, headers: { 'Content-Type': 'application/json' } };
  if (body) opts.body = JSON.stringify(body);
  if (state.token) opts.headers['Authorization'] = 'Bearer ' + state.token;
  const r = await fetch(path, opts);
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || 'خطأ');
  return j;
}

// ──────────────── Auth ────────────────
function setUserSession(payload) {
  state.token = payload.token;
  state.user = payload.user;
  localStorage.setItem('warhex_token', state.token);
  localStorage.setItem('warhex_user', JSON.stringify(state.user));
  showApp();
  connectSocket();
}

function logout() {
  VoiceChat?.stop();
  localStorage.removeItem('warhex_token');
  localStorage.removeItem('warhex_user');
  if (state.socket) state.socket.disconnect();
  state.token = '';
  state.user = null;
  state.room = null;
  state.voiceActive = false;
  $('#authSection').classList.remove('hidden');
  $('#appSection').classList.add('hidden');
  $('#profileBox').classList.add('hidden');
}

function showApp() {
  $('#authSection').classList.add('hidden');
  $('#appSection').classList.remove('hidden');
  $('#profileBox').classList.remove('hidden');
  renderProfile();
}

function renderProfile() {
  if (!state.user) return;
  const u = state.user;
  $('#profileBox').innerHTML = `
    <div><strong>${u.avatar} ${u.username}</strong></div>
    <div class="profile-stats">
      <span>🏆 ${u.wins || 0}ف</span>
      <span>❌ ${u.losses || 0}خ</span>
      <span>🤝 ${u.draws || 0}ت</span>
    </div>`;
  $('#coinsLabel').textContent = u.coins || 0;
  $('#gemsLabel').textContent = u.gems || 0;
  $('#levelLabel').textContent = u.level || 1;
}

// ──────────────── Socket ────────────────
function connectSocket() {
  if (state.socket) state.socket.disconnect();
  state.socket = io();

  state.socket.on('connect', () => {
    state.socket.emit('session:auth', state.token);
    VoiceChat.init(state.socket);
  });

  state.socket.on('session:auth:ok', (payload) => {
    if (state.user) {
      state.user.username = payload.username;
      localStorage.setItem('warhex_user', JSON.stringify(state.user));
      renderProfile();
    }
  });

  state.socket.on('session:auth:error', () => logout());

  state.socket.on('room:update', (room) => {
    state.room = room;
    render();
    if (state.voiceActive) {
      VoiceChat.syncPeers(room.players.map(p => p.socketId));
    }
  });

  state.socket.on('room:error', (msg) => alert(msg));

  state.socket.on('game:start', () => {
    // Host will create and send initial state
  });

  state.socket.on('game:action', (payload) => {
    if (!state.room?.gameState) return;
    if (isHost() && payload.senderSocketId !== state.socket.id) {
      // Host applies action authoritatively
      const next = applyGameAction(JSON.parse(JSON.stringify(state.room.gameState)), payload.action, payload.sender);
      if (next) {
        state.room.gameState = next;
        state.socket.emit('game:state', next);
        renderGame();
      }
    }
  });
}

function isHost() {
  return state.room && state.socket && state.room.hostId === state.socket.id;
}
function me() { return state.user?.username; }

// ──────────────── Render ────────────────
function render() {
  renderProfile();
  renderRoom();
  renderGame();
  $('#gameHint').textContent = state.room
    ? `اللعبة: ${gameLabel(state.room.gameType)}`
    : 'اختر/أنشئ غرفة';
  $('#voiceBtn').textContent = state.voiceActive ? '🎤 إيقاف المايك' : '🔇 تشغيل المايك';
  $('#voiceBtn').classList.toggle('active-voice', state.voiceActive);
}

function gameLabel(type) {
  return { chess: 'شطرنج', ludo: 'لودو', jackaroo: 'جاكارو', warhex: 'Warhex', connect4: 'Connect 4' }[type] || type;
}

function renderRoom() {
  if (!state.room) {
    $('#roomMeta').textContent = 'لا توجد غرفة';
    $('#roomBox').innerHTML = '<span class="muted">ادخل أو أنشئ غرفة للبدء.</span>';
    $('#chatBox').innerHTML = '';
    return;
  }
  const r = state.room;
  $('#roomMeta').textContent = `${r.code} • ${gameLabel(r.gameType)}`;
  $('#roomBox').innerHTML = `
    <div><b>${r.name}</b></div>
    <div class="muted">اللاعبون (${r.players.length})</div>
    <div>${r.players.map(p =>
      `<span class="pill">${p.username}${p.socketId === r.hostId ? ' 👑' : ''}${p.ready ? ' ✓' : ''}</span>`
    ).join(' ')}</div>`;
  $('#chatBox').innerHTML = r.chat.map(c =>
    `<div class="chat-item"><b>${c.sender}:</b> ${c.text}</div>`
  ).join('');
  $('#chatBox').scrollTop = $('#chatBox').scrollHeight;
}

// ──────────────── Game dispatch ────────────────
function createGame(type, players) {
  if (type === 'chess')     return ChessEngine.createChess(players);
  if (type === 'ludo')      return LudoEngine.createLudo(players);
  if (type === 'jackaroo')  return JackarooEngine.createJackaroo(players);
  if (type === 'warhex')    return WarhexEngine.createWarhex(players);
  if (type === 'connect4')  return Connect4Engine.createConnect4(players);
  return null;
}

function applyGameAction(game, action, actor) {
  if (!game) return null;
  if (game.type === 'chess')     return ChessEngine.applyChessAction(game, action, actor);
  if (game.type === 'ludo')      return LudoEngine.applyLudoAction(game, action, actor);
  if (game.type === 'jackaroo')  return JackarooEngine.applyJackarooAction(game, action, actor);
  if (game.type === 'warhex')    return WarhexEngine.applyWarhexAction(game, action, actor);
  if (game.type === 'connect4')  return Connect4Engine.applyConnect4Action(game, action, actor);
  return null;
}

function renderGame() {
  const mount = $('#gameMount');
  if (!state.room || !state.room.gameState) {
    mount.innerHTML = '<div class="muted game-empty">لا توجد مباراة نشطة. اضغط "ابدأ المباراة" (المضيف فقط).</div>';
    return;
  }
  const game = state.room.gameState;
  if (game.type === 'chess')     return ChessEngine.renderChess(game, me(), playAction);
  if (game.type === 'ludo')      return LudoEngine.renderLudo(game, me(), playAction);
  if (game.type === 'jackaroo')  return JackarooEngine.renderJackaroo(game, me(), playAction);
  if (game.type === 'warhex')    return WarhexEngine.renderWarhex(game, me(), playAction);
  if (game.type === 'connect4')  return Connect4Engine.renderConnect4(game, me(), playAction);
}

function playAction(action) {
  if (!state.room?.gameState) return;
  if (isHost()) {
    const clone = JSON.parse(JSON.stringify(state.room.gameState));
    const next = applyGameAction(clone, action, me());
    if (next) {
      state.room.gameState = next;
      state.socket.emit('game:state', next);
      renderGame();
    }
  } else {
    state.socket.emit('game:action', { type: 'game', action });
  }
}

// ──────────────── Voice ────────────────
async function toggleVoice() {
  try {
    if (state.voiceActive) {
      VoiceChat.stop();
      state.voiceActive = false;
    } else {
      await VoiceChat.start();
      state.voiceActive = true;
      if (state.room) {
        VoiceChat.syncPeers(state.room.players.map(p => p.socketId));
      }
    }
    render();
  } catch (e) {
    alert('تعذر تشغيل المايك: ' + e.message);
  }
}

// ──────────────── Leaderboard ────────────────
async function showLeaderboard() {
  try {
    const data = await api('/api/leaderboard', null, 'GET');
    const lb = data.leaderboard || [];
    let html = '<table class="lb-table"><tr><th>#</th><th>اللاعب</th><th>فوز</th><th>خسارة</th><th>تعادل</th><th>نسبة</th><th>مستوى</th></tr>';
    lb.forEach((p, i) => {
      html += `<tr><td>${i + 1}</td><td>${p.username}</td><td>${p.wins}</td><td>${p.losses}</td><td>${p.draws}</td><td>${p.win_rate || 0}%</td><td>${p.level}</td></tr>`;
    });
    html += '</table>';
    $('#modalBody').innerHTML = html;
    $('#modalTitle').textContent = '🏆 لوحة المتصدرين';
    $('#modal').classList.remove('hidden');
  } catch (e) {
    alert(e.message);
  }
}

// ──────────────── Match history ────────────────
async function showHistory() {
  if (!state.user) return;
  try {
    const data = await api(`/api/history/${state.user.username}`, null, 'GET');
    const hist = data.history || [];
    if (hist.length === 0) {
      $('#modalBody').innerHTML = '<p class="muted">لا توجد مباريات سابقة</p>';
    } else {
      let html = '<div class="history-list">';
      hist.forEach(m => {
        const date = new Date(m.finished_at).toLocaleString('ar');
        const players = (m.players || []).map(p => `${p.username}(${p.result})`).join(' vs ');
        html += `<div class="history-item">
          <div><b>${gameLabel(m.game_type)}</b> — ${m.winner ? 'فائز: ' + m.winner : 'تعادل'}</div>
          <small class="muted">${players}</small>
          <small class="muted">${date}</small>
        </div>`;
      });
      html += '</div>';
      $('#modalBody').innerHTML = html;
    }
    $('#modalTitle').textContent = '📜 سجل المباريات';
    $('#modal').classList.remove('hidden');
  } catch (e) {
    alert(e.message);
  }
}

function closeModal() {
  $('#modal').classList.add('hidden');
}

// ──────────────── Event listeners ────────────────
$('#loginBtn').onclick = async () => {
  try {
    setUserSession(await api('/api/login', {
      username: $('#loginUser').value,
      password: $('#loginPass').value,
    }));
  } catch (e) { alert(e.message); }
};

$('#registerBtn').onclick = async () => {
  try {
    setUserSession(await api('/api/register', {
      username: $('#registerUser').value,
      password: $('#registerPass').value,
    }));
  } catch (e) { alert(e.message); }
};

$('#logoutBtn').onclick = logout;
$('#createRoomBtn').onclick = () => {
  state.socket?.emit('room:create', {
    gameType: state.selectedGame,
    name: $('#roomName').value || `${state.selectedGame} room`,
  });
};
$('#joinRoomBtn').onclick = () => {
  state.socket?.emit('room:join', $('#roomCodeInput').value.trim().toUpperCase());
};
$('#leaveRoomBtn').onclick = () => {
  VoiceChat.stop();
  state.voiceActive = false;
  state.socket?.emit('room:leave');
  state.room = null;
  render();
};
$('#sendChatBtn').onclick = () => {
  const v = $('#chatInput').value.trim();
  if (v) { state.socket?.emit('room:chat', v); $('#chatInput').value = ''; }
};
$('#chatInput').addEventListener('keydown', e => {
  if (e.key === 'Enter') $('#sendChatBtn').click();
});
$('#startGameBtn').onclick = () => {
  if (!isHost() || !state.room) return;
  if (state.room.players.length < 2) return alert('لازم لاعبين على الأقل');
  const game = createGame(state.room.gameType, state.room.players);
  state.room.gameState = game;
  state.socket.emit('game:state', game);
  renderGame();
};
$('#voiceBtn').onclick = toggleVoice;
$('#leaderboardBtn').onclick = showLeaderboard;
$('#historyBtn').onclick = showHistory;
$('#modalClose').onclick = closeModal;

$$('.game-card[data-game]').forEach(btn => {
  btn.onclick = () => {
    $$('.game-card[data-game]').forEach(b => b.classList.remove('selected'));
    btn.classList.add('selected');
    state.selectedGame = btn.dataset.game;
  };
});

// ──────────────── Auto-login ────────────────
if (state.token && state.user) {
  // Verify token is still valid
  api('/api/profile', null, 'GET')
    .then(data => {
      state.user = data.user;
      localStorage.setItem('warhex_user', JSON.stringify(state.user));
      showApp();
      connectSocket();
    })
    .catch(() => logout());
}

render();

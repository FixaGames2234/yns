const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const cookieParser = require('cookie-parser');
const bcrypt = require('bcryptjs');
const { Server } = require('socket.io');
const { v4: uuidv4 } = require('uuid');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const PORT = process.env.PORT || 3000;
const DATA = path.join(__dirname, 'data');
const SESSIONS = new Map();
const onlineUsers = new Map();
const queue = [];
const liveRooms = new Map();

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(path.join(DATA, file), 'utf8')); } catch { return fallback; }
}
function writeJson(file, data) {
  fs.writeFileSync(path.join(DATA, file), JSON.stringify(data, null, 2));
}
function users() { return readJson('users.json', []); }
function saveUsers(list) { writeJson('users.json', list); }
function questions() { return readJson('questions.json', []); }
function matches() { return readJson('matches.json', []); }
function saveMatches(list) { writeJson('matches.json', list); }

app.use(express.json());
app.use(cookieParser());
app.use((req,res,next)=>{
  if (req.path.endsWith('.js') || req.path.endsWith('.css') || req.path === '/' || req.path.endsWith('.html')) {
    res.set('Cache-Control','no-store');
  }
  next();
});
app.use(express.static(path.join(__dirname, 'public')));


function currentUserFromReq(req) {
  const token = req.cookies?.qa_session;
  const uid = token && SESSIONS.get(token);
  return users().find(u => u.id === uid) || null;
}

function auth(req, res, next) {
  const token = req.cookies.qa_session;
  const user = currentUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'Unauthorized' });
  req.user = user;
  req.sessionToken = token;
  next();
}

app.post('/api/register', (req, res) => {
  const { email, password, name } = req.body || {};
  if (!email || !password || !name) return res.status(400).json({ error: 'Missing fields' });
  const list = users();
  if (list.some(u => u.email.toLowerCase() === email.toLowerCase())) return res.status(400).json({ error: 'Email already used' });
  const user = {
    id: uuidv4(), email, name, passwordHash: bcrypt.hashSync(password, 10), guest: false, admin: false,
    xp: 0, rank: 'Scribe', avatar: 'sigil-guest', badges: [], stats: { wins: 0, losses: 0, streak: 0, soloBest: 0, matches: 0 }
  };
  list.push(user); saveUsers(list);
  const token = uuidv4(); SESSIONS.set(token, user.id);
  res.cookie('qa_session', token, { httpOnly: true, sameSite: 'lax' }).json({ ok: true, user: safe(user) });
});

app.post('/api/login', (req, res) => {
  const { email, password } = req.body || {};
  const user = users().find(u => u.email.toLowerCase() === String(email).toLowerCase());
  if (!user || !bcrypt.compareSync(password || '', user.passwordHash)) return res.status(400).json({ error: 'Invalid credentials' });
  const token = uuidv4(); SESSIONS.set(token, user.id);
  res.cookie('qa_session', token, { httpOnly: true, sameSite: 'lax' }).json({ ok: true, user: safe(user) });
});

app.post('/api/guest', (req, res) => {
  const { name } = req.body || {};
  const guest = {
    id: uuidv4(), email: `${Date.now()}@guest.local`, name: name || `Guest ${Math.floor(Math.random()*900+100)}`,
    passwordHash: '', guest: true, admin: false, xp: 0, rank: 'Pilgrim', avatar: 'sigil-guest', badges: [],
    stats: { wins: 0, losses: 0, streak: 0, soloBest: 0, matches: 0 }
  };
  const list = users(); list.push(guest); saveUsers(list);
  const token = uuidv4(); SESSIONS.set(token, guest.id);
  res.cookie('qa_session', token, { httpOnly: true, sameSite: 'lax' }).json({ ok: true, user: safe(guest) });
});

app.post('/api/logout', auth, (req, res) => {
  SESSIONS.delete(req.sessionToken); res.clearCookie('qa_session').json({ ok: true });
});
app.get('/api/bootstrap', (req, res) => {
  const user = currentUserFromReq(req);
  res.json({
    ok: true,
    version: 'v14-study-final',
    user: user ? safe(user) : null,
    guestAvailable: true,
    features: { solo: true, multiplayer: true, chat: true, prematch: true }
  });
});
app.get('/api/me', (req, res) => { const user = currentUserFromReq(req); res.json({ user: user ? safe(user) : null }); });
app.get('/api/questions', (req, res) => res.json({ questions: questions() }));
app.get('/api/leaderboard', (req, res) => res.json({ users: users().sort((a,b)=>b.xp-a.xp).slice(0,20).map(safe) }));
app.get('/api/matches', (req, res) => { const user = currentUserFromReq(req); if (!user) return res.json({ matches: [] }); res.json({ matches: matches().filter(m => m.players.some(p => p.id === user.id)).slice(-20).reverse() }); });
app.get('/api/health', (_, res) => res.json({ ok: true, version: 'v14-study-final' }));

function safe(u) {
  return { id: u.id, email: u.email, name: u.name, guest: u.guest, admin: u.admin, xp: u.xp, rank: u.rank, avatar: u.avatar, badges: u.badges, stats: u.stats };
}

function randomSet(n=10){
  const arr=[...questions()].sort(()=>Math.random()-0.5).slice(0,n);
  return arr;
}

function makeRoom(players, settings={}){
  const id = Math.random().toString(36).slice(2,8).toUpperCase();
  const room = {
    id,
    state: 'lobby',
    hostId: players[0].id,
    players: players.map(p=>({ id:p.id, name:p.name, score:0, ready:false, socketId: onlineUsers.get(p.id), connected:true })),
    spectators: [],
    chat: [],
    settings: Object.assign({ mode: 'Classic', questionCount: 8, timer: 20, modifiers:['Torchlight'], ranked:false, chatEnabled:true }, settings),
    questions: [],
    index: 0,
    answered: {}
  };
  liveRooms.set(id, room);
  return room;
}

function emitRoom(room,event,payload){ room.players.forEach(p=> p.socketId && io.to(p.socketId).emit(event,payload)); room.spectators.forEach(s=> s.socketId && io.to(s.socketId).emit(event,payload)); }
function startMatch(room){
  room.state='battle'; room.questions = randomSet(room.settings.questionCount); room.index=0; room.answered={};
  emitRoom(room,'room:update',roomView(room));
  sendQuestion(room);
}
function roomView(room){
  return {
    id: room.id, state: room.state, hostId: room.hostId,
    players: room.players.map(({id,name,score,ready,connected})=>({id,name,score,ready,connected})),
    spectators: room.spectators.map(({id,name})=>({id,name})), chat: room.chat.slice(-40), settings: room.settings,
    index: room.index, totalQuestions: room.questions.length, reveal: room.reveal || null, answeredIds: Object.keys(room.answered || {})
  };
}

function clearRoomTimers(room){
  if (room.questionTimeout) clearTimeout(room.questionTimeout);
  if (room.revealTimeout) clearTimeout(room.revealTimeout);
  room.questionTimeout = null;
  room.revealTimeout = null;
}

function revealQuestion(room){
  const q = room.questions[room.index];
  if(!q || room.reveal) return;
  room.reveal = {
    correctAnswer: q.answerIndex,
    explanation: q.explanation,
    responses: room.players.map(pl=>({
      playerId: pl.id,
      name: pl.name,
      score: pl.score,
      answerIndex: room.answered[pl.id]?.answerIndex,
      correct: !!room.answered[pl.id]?.correct
    }))
  };
  emitRoom(room,'battle:reveal',{
    roomId: room.id,
    correctAnswer: q.answerIndex,
    explanation: q.explanation,
    responses: room.reveal.responses,
    players: room.players.map(({id,name,score})=>({id,name,score}))
  });
  room.index += 1;
  clearRoomTimers(room);
  room.revealTimeout = setTimeout(()=> sendQuestion(room), 3200);
}

function sendQuestion(room){
  const q = room.questions[room.index];
  if(!q) return finish(room);
  clearRoomTimers(room);
  room.answered = {};
  room.reveal = null;
  room.questionStartedAt = Date.now();
  room.questionEndsAt = room.questionStartedAt + ((room.settings.timer || 20) * 1000);
  emitRoom(room,'battle:question',{
    roomId: room.id,
    questionNumber: room.index+1,
    totalQuestions: room.questions.length,
    timeLimit: room.settings.timer || 20,
    startedAt: room.questionStartedAt,
    endsAt: room.questionEndsAt,
    question: { id:q.id, category:q.category, prompt:q.prompt, options:q.options, difficulty:q.difficulty }
  });
  room.questionTimeout = setTimeout(()=> revealQuestion(room), (room.settings.timer || 20) * 1000);
}
function finish(room){
  room.state='results';
  const sorted = [...room.players].sort((a,b)=>b.score-a.score);
  const winner = sorted[0];
  const list = users();
  room.players.forEach(p=>{
    const u = list.find(x=>x.id===p.id); if(!u) return;
    u.stats.matches += 1;
    if (p.id===winner.id) { u.stats.wins +=1; u.xp += 35; u.stats.streak += 1; }
    else { u.stats.losses +=1; u.xp += 10; u.stats.streak = 0; }
    u.rank = rankForXp(u.xp);
  });
  saveUsers(list);
  const all = matches(); all.push({ id: uuidv4(), roomId: room.id, playedAt: new Date().toISOString(), players: room.players.map(p=>({id:p.id,name:p.name,score:p.score})), winnerId: winner.id, settings: room.settings }); saveMatches(all);
  emitRoom(room,'battle:finished',{ roomId: room.id, winner, players: room.players, settings: room.settings });
}
function rankForXp(xp){ if(xp>=500) return 'King'; if(xp>=350) return 'Chronicler'; if(xp>=220) return 'Prophet'; if(xp>=120) return 'Elder'; if(xp>=40) return 'Scribe'; return 'Pilgrim'; }

io.use((socket,next)=>{
  const raw = socket.handshake.headers.cookie || '';
  const match = /qa_session=([^;]+)/.exec(raw);
  const uid = match && SESSIONS.get(match[1]);
  const user = users().find(u=>u.id===uid);
  if(!user) return next(new Error('unauthorized'));
  socket.user = safe(user);
  next();
});

io.on('connection', socket => {
  onlineUsers.set(socket.user.id, socket.id);
  socket.emit('presence',{ online:[...onlineUsers.keys()] });

  socket.on('queue:join', ()=>{
    if(queue.includes(socket.user.id)) return;
    queue.push(socket.user.id);
    socket.emit('queue:status',{status:'waiting'});
    if(queue.length>=2){
      const aId = queue.shift(), bId = queue.shift();
      const list = users();
      const a = list.find(u=>u.id===aId), b = list.find(u=>u.id===bId);
      if(!a || !b) return;
      const room = makeRoom([a,b], { ranked:true, mode:'Ranked Duel', modifiers:['Torchlight','Dust Storm'] });
      emitRoom(room,'battle:started',{ room: roomView(room) });
    }
  });

  socket.on('room:create',(settings={}, cb)=>{
    const me = users().find(u=>u.id===socket.user.id);
    const room = makeRoom([me], settings);
    cb?.({ ok:true, room: roomView(room) });
    emitRoom(room,'battle:started',{ room: roomView(room) });
  });

  socket.on('room:join',(code, cb)=>{
    const room = liveRooms.get((code||'').toUpperCase());
    if(!room) return cb?.({ ok:false, error:'Room not found' });
    const existing = room.players.find(p=>p.id===socket.user.id);
    if(existing){ existing.socketId = socket.id; existing.connected=true; }
    else if(room.state==='lobby'){ room.players.push({ id:socket.user.id, name:socket.user.name, score:0, ready:false, socketId:socket.id, connected:true }); }
    else { room.spectators.push({ id:socket.user.id, name:socket.user.name, socketId:socket.id }); }
    cb?.({ ok:true, room: roomView(room) });
    emitRoom(room,'room:update',roomView(room));
  });

  socket.on('room:ready',(roomId, ready)=>{
    const room = liveRooms.get(roomId); if(!room) return;
    const p = room.players.find(x=>x.id===socket.user.id); if(!p) return;
    p.ready = !!ready; emitRoom(room,'room:update',roomView(room));
  });
  socket.on('room:updateSettings',(roomId, settings)=>{
    const room = liveRooms.get(roomId); if(!room || room.hostId!==socket.user.id || room.state!=='lobby') return;
    room.settings = Object.assign(room.settings, settings || {}); emitRoom(room,'room:update',roomView(room));
  });
  socket.on('room:start',(roomId)=>{
    const room = liveRooms.get(roomId); if(!room || room.hostId!==socket.user.id || room.state!=='lobby') return;
    if(room.players.length<1) return;
    startMatch(room);
  });
  socket.on('chat:send',({roomId,text,reaction})=>{
    const room = liveRooms.get(roomId); if(!room || !room.settings.chatEnabled) return;
    const msg = { id: uuidv4(), user: socket.user.name, text: String(text||'').slice(0,180), reaction: reaction || null, at: Date.now() };
    room.chat.push(msg); emitRoom(room,'chat:update',room.chat.slice(-40));
  });
  socket.on('battle:answer',({roomId,answerIndex})=>{
    const room = liveRooms.get(roomId); if(!room || room.state!=='battle') return;
    if(room.reveal) return;
    if(room.answered[socket.user.id]) return;
    const q = room.questions[room.index]; if(!q) return;
    const p = room.players.find(x=>x.id===socket.user.id); if(!p) return;
    const correct = q.answerIndex === answerIndex;
    room.answered[socket.user.id] = { answerIndex, correct };
    if(correct) p.score += 10;
    io.to(socket.id).emit('battle:locked',{ roomId: room.id, playerId:p.id, correct, selectedAnswer: answerIndex });
    emitRoom(room,'battle:status',{ roomId: room.id, answeredIds: Object.keys(room.answered), players: room.players.map(({id,name,score})=>({id,name,score})) });
    if(Object.keys(room.answered).length >= room.players.length){
      revealQuestion(room);
    }
  });
  socket.on('battle:rematch',(roomId)=>{
    const room = liveRooms.get(roomId); if(!room) return;
    room.players.forEach(p=>{p.score=0; p.ready=false;}); room.state='lobby'; room.index=0; room.questions=[]; emitRoom(room,'room:update',roomView(room));
  });

  socket.on('disconnect',()=>{
    onlineUsers.delete(socket.user.id);
    liveRooms.forEach(room=>{
      room.players.forEach(p=>{ if(p.id===socket.user.id) { p.connected=false; p.socketId=null; } });
      emitRoom(room,'room:update',roomView(room));
    });
  });
});

app.get('*', (_, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
server.listen(PORT, () => console.log(`Quiz Arena V14 Study Final running on http://localhost:${PORT}`));

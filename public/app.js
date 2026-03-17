const state = { user:null, socket:null, room:null, currentQuestion:null, sound:true, reduced:false, battle:{ locked:false, revealed:false, selected:null, correctAnswer:null, explanation:'', responses:[], answeredIds:[], endsAt:null, timer:0, timerHandle:null }, solo:{ pool:[], idx:0, score:0, streak:0, mode:'Classic', modifiers:['Torchlight'], timerHandle:null, timeLeft:0, timeUp:false } };
const screens = { landing: q('#landing'), hub: q('#hub'), content: q('#content') };
const MODIFIERS = ['Torchlight','Dust Storm','Double XP','No Skip','Hidden Score','Sacred Rush','Quiet Hall','Crowns of Fire','Sudden Death','Blessed Streak'];
const CORE_MODES = ['Classic','Professor Mode','Survival','Daily Challenge','Weekly Boss','Prophets Rush','Passage Hunt','Wisdom Gauntlet','Kings Clash'];

window.addEventListener('load', async () => {
  const hideVeil = () => q('#veil')?.classList.remove('show');
  hideVeil();
  q('#showLogin').onclick = ()=> q('#authPanel').classList.toggle('hidden');
  q('#showTutorial').onclick = showTutorial;
  q('#loginBtn').onclick = login;
  q('#registerBtn').onclick = register;
  q('#guestBtn').onclick = guest;
  q('#quickGuestBtn') && (q('#quickGuestBtn').onclick = guest);
  q('#soundBtn').onclick = ()=>{ state.sound=!state.sound; toast(`Sound ${state.sound?'enabled':'muted'}`); };
  q('#motionBtn').onclick = ()=>{ state.reduced=!state.reduced; document.body.classList.toggle('reduced', state.reduced); localStorage.setItem('qa-reduced', state.reduced?'1':'0'); };
  q('#logoutBtn').onclick = logout;
  if(localStorage.getItem('qa-reduced')==='1'){ state.reduced=true; document.body.classList.add('reduced'); }
  q('#authPanel')?.classList.remove('hidden');
  try {
    const boot = await api('/api/bootstrap');
    if (boot.user) {
      state.user = boot.user;
      afterAuth();
    }
  } catch {
    toast('Startup recovered. Sign in or enter as guest.');
  }
});

document.addEventListener('click', e => {
  const btn = e.target.closest('.menu-btn'); if(!btn) return;
  document.querySelectorAll('.menu-btn').forEach(b=>b.classList.remove('active')); btn.classList.add('active');
  renderView(btn.dataset.view);
});

function q(s){ return document.querySelector(s); }
function html(strings,...vals){ return strings.map((s,i)=>s+(vals[i]??'')).join(''); }
function toast(text){ const el=document.createElement('div'); el.className='toast'; el.textContent=text; document.body.appendChild(el); setTimeout(()=>el.remove(),2400); }
async function api(url, opts={}){ const res = await fetch(url,{ headers:{'Content-Type':'application/json'}, credentials:'same-origin', ...opts }); const data = await res.json().catch(()=>({})); if(!res.ok){ const err = new Error(data.error||'Request failed'); err.status = res.status; throw err; } return data; }


function stopTimer(key){
  const t = state[key]?.timerHandle;
  if (t) clearInterval(t);
  if (state[key]) state[key].timerHandle = null;
}
function startBattleTimer(endsAt){
  stopTimer('battle');
  state.battle.endsAt = endsAt;
  const tick = () => {
    const left = Math.max(0, Math.ceil((endsAt - Date.now())/1000));
    state.battle.timer = left;
    const el = document.querySelector('#battleTimer');
    if (el) el.textContent = `${left}s`;
    if (left <= 0) stopTimer('battle');
  };
  tick();
  state.battle.timerHandle = setInterval(tick, 250);
}
function startSoloTimer(seconds){
  stopTimer('solo');
  state.solo.timeLeft = seconds;
  state.solo.timeUp = false;
  const tick = () => {
    state.solo.timeLeft = Math.max(0, state.solo.timeLeft - 1);
    const el = document.querySelector('#soloTimer');
    if (el) el.textContent = `${state.solo.timeLeft}s`;
    if (state.solo.timeLeft <= 0){
      stopTimer('solo');
      state.solo.timeUp = true;
      const current = state.solo.pool[state.solo.idx];
      if (!current) return;
      const holder = q('#soloStage');
      holder.querySelectorAll('.option').forEach((b)=> b.disabled=true);
      q('#soloFeedback').textContent = `Time is up — ${current.explanation}`;
      setTimeout(()=>{ state.solo.idx += 1; drawSoloQuestion(); }, 1400);
    }
  };
  const el = document.querySelector('#soloTimer');
  if (el) el.textContent = `${seconds}s`;
  state.solo.timerHandle = setInterval(tick, 1000);
}
async function login(){ try{ const data=await api('/api/login',{method:'POST', body:JSON.stringify({email:q('#loginEmail').value,password:q('#loginPassword').value})}); state.user=data.user; afterAuth(); }catch(err){ toast(err.message);} }
async function register(){ try{ const data=await api('/api/register',{method:'POST', body:JSON.stringify({name:q('#registerName').value,email:q('#registerEmail').value,password:q('#registerPassword').value})}); state.user=data.user; afterAuth(); }catch(err){ toast(err.message);} }
async function guest(){ try{ const data=await api('/api/guest',{method:'POST', body:JSON.stringify({name:q('#guestName').value})}); state.user=data.user; afterAuth(); }catch(err){ toast(err.message);} }
async function logout(){ await api('/api/logout',{method:'POST'}); location.reload(); }

function afterAuth(){
  q('#landing').classList.add('hidden'); q('#hub').classList.remove('hidden'); q('#logoutBtn').hidden=false;
  q('#profileName').textContent = state.user.name; q('#profileMeta').textContent = `${state.user.rank} · ${state.user.xp} XP`; q('#avatarBadge').textContent = rankGlyph(state.user.rank);
  connectSocket(); renderView('single');
}
function rankGlyph(rank){ return ({Pilgrim:'✢',Scribe:'✠',Elder:'✧',Prophet:'☩',Chronicler:'✥',King:'♛'})[rank] || '✠'; }

function connectSocket(){
  state.socket = io();
  state.socket.on('battle:started', ({room})=>{ state.room=room; renderMultiplayer(); toast(`Entered chamber ${room.id}`); });
  state.socket.on('room:update', room=>{ state.room=room; renderMultiplayer(); });
  state.socket.on('chat:update', msgs=>{ if(state.room) state.room.chat=msgs; renderMultiplayer(); });
  state.socket.on('battle:question', payload=>{ state.currentQuestion=payload; state.battle={ locked:false, revealed:false, selected:null, correctAnswer:null, explanation:'', responses:[], answeredIds:[], endsAt:payload.endsAt, timer:payload.timeLimit, timerHandle:null }; renderBattle(); startBattleTimer(payload.endsAt); });
  state.socket.on('battle:locked', payload=>{ state.battle.locked=true; state.battle.selected=payload.selectedAnswer; renderBattle(); });
  state.socket.on('battle:status', payload=>{ state.battle.answeredIds = payload.answeredIds || []; if(state.room){ state.room.players = payload.players || state.room.players; } renderBattle(); });
  state.socket.on('battle:reveal', payload=>{ stopTimer('battle'); state.battle.revealed=true; state.battle.correctAnswer=payload.correctAnswer; state.battle.explanation=payload.explanation; state.battle.responses=payload.responses||[]; if(state.room){ state.room.players = payload.players || state.room.players; } renderBattle(); });
  state.socket.on('battle:finished', payload=>{ renderResults(payload); });
  state.socket.on('queue:status', data=> toast(data.status==='waiting' ? 'Waiting in ranked queue…' : data.status));
}

function renderView(view){
  if(view==='single') renderSingle();
  if(view==='multi') renderMultiplayer();
  if(view==='friends') renderFriends();
  if(view==='review') renderReview();
  if(view==='progress') renderProgress();
  if(view==='settings') renderSettings();
}

function renderSingle(){
  screens.content.innerHTML = html`
  <div class="grid-2">
    <div class="hero-card">
      <div class="lobby-header"><div><div class="eyebrow">Singleplayer</div><h2>Choose your manuscript trial</h2></div><span class="pill">Solo Progression</span></div>
      <div class="grid-3">
        ${CORE_MODES.map(mode=>`<button class="ghost mode-btn" data-mode="${mode}">${mode}</button>`).join('')}
      </div>
      <div class="row" style="margin-top:14px">${MODIFIERS.map(m=>`<button class="ghost mod-btn" data-mod="${m}">${m}</button>`).join('')}</div>
      <div class="row" style="margin-top:18px"><button class="gold" id="startSolo">Begin Solo Run</button><button class="ghost" id="startDaily">Daily Challenge</button><button class="ghost" id="startBoss">Weekly Boss</button><button class="ghost" id="startProfessor">Professor Mode Exam</button></div>
      <div id="soloStage" style="margin-top:18px"></div>
    </div>
    <div class="quest-card">
      <div class="eyebrow">Atmosphere</div><h3>V13 Premium additions</h3>
      <ul>
        <li>Scroll cards, stained-glass loading, torch glow, dust particles</li>
        <li>Professor Mode now simulates the review sheet with dates, Joshua/Judges, kingship, prophecy, wisdom, psalms, and passage ID questions</li>
        <li>Cinematic battle and result screens</li>
        <li>Room chat, reactions, ready checks, and host settings</li>
      </ul>
    </div>
  </div>`;
  document.querySelectorAll('.mode-btn').forEach(b=> b.onclick=()=>{ state.solo.mode=b.dataset.mode; document.querySelectorAll('.mode-btn').forEach(x=>x.classList.remove('active')); b.classList.add('active'); toast(`Mode set: ${state.solo.mode}`); });
  document.querySelectorAll('.mod-btn').forEach(b=> b.onclick=()=>{ const m=b.dataset.mod; const i=state.solo.modifiers.indexOf(m); if(i>=0) state.solo.modifiers.splice(i,1), b.classList.remove('active'); else state.solo.modifiers.push(m), b.classList.add('active'); });
  q('#startSolo').onclick = ()=> startSolo(10);
  q('#startDaily').onclick = ()=> { state.solo.mode='Daily Challenge'; startSolo(6); };
  q('#startBoss').onclick = ()=> { state.solo.mode='Weekly Boss'; startSolo(12); };
  q('#startProfessor').onclick = ()=> { state.solo.mode='Professor Mode'; startSolo(16); };
}

async function startSolo(count){
  if(!state.user){ toast('Tip: create an account or enter as guest to save your progress. Starting a preview solo run now.'); }
  const data = await api('/api/questions');
  const all = data.questions || [];
  if (state.solo.mode === 'Professor Mode') {
    state.solo.pool = buildProfessorModePool(all, count);
  } else if (state.solo.mode === 'Passage Hunt') {
    state.solo.pool = shuffle(all.filter(q => q.category === 'Passages')).slice(0, count);
  } else if (state.solo.mode === 'Wisdom Gauntlet') {
    state.solo.pool = shuffle(all.filter(q => q.category === 'Wisdom' || q.category === 'Psalms')).slice(0, count);
  } else if (state.solo.mode === 'Kings Clash') {
    state.solo.pool = shuffle(all.filter(q => q.category === 'Monarchy' || q.category === 'Davidic Covenant' || q.category === 'Dates')).slice(0, count);
  } else if (state.solo.mode === 'Prophets Rush') {
    state.solo.pool = shuffle(all.filter(q => q.category === 'Prophecy' || q.category === 'Isaiah' || q.category === 'Jeremiah')).slice(0, count);
  } else if (state.solo.mode === 'Survival') {
    state.solo.pool = shuffle(all).slice(0, Math.max(count, 14));
  } else {
    state.solo.pool = shuffle(all).slice(0, count);
  }
  state.solo.idx = 0; state.solo.score = 0; state.solo.streak = 0;
  drawSoloQuestion();
}

function buildProfessorModePool(all, count){
  const plan = [
    ['Dates', 2],
    ['Joshua', 2],
    ['Judges', 2],
    ['Monarchy', 2],
    ['Davidic Covenant', 1],
    ['Prophecy', 1],
    ['Isaiah', 1],
    ['Jeremiah', 1],
    ['Wisdom', 2],
    ['Psalms', 1],
    ['Passages', 1]
  ];
  const selected = [];
  plan.forEach(([category, n]) => {
    const bucket = shuffle(all.filter(q => q.category === category)).slice(0, n);
    selected.push(...bucket);
  });
  if (selected.length < count) {
    const extra = shuffle(all.filter(q => !selected.find(s => s.id === q.id))).slice(0, count - selected.length);
    selected.push(...extra);
  }
  return shuffle(selected).slice(0, count);
}

function drawSoloQuestion(){
  const holder = q('#soloStage');
  const current = state.solo.pool[state.solo.idx];
  stopTimer('solo');
  if(!current){ holder.innerHTML = `<div class="results-card"><div class="eyebrow">Run Complete</div><h3>${state.solo.mode} complete</h3><p class="rank-banner">Score: ${state.solo.score} · Streak bonus preserved</p><button class="gold" id="soloReplay">Play Again</button></div>`; q('#soloReplay').onclick=()=>startSolo(state.solo.pool.length||10); return; }
  holder.innerHTML = `
    <div class="question-card">
      <div class="battle-header"><span class="pill">${current.category}</span><span class="pill">${state.solo.mode}</span><span class="pill">Q ${state.solo.idx+1}/${state.solo.pool.length}</span><span class="pill">Time: <span id="soloTimer">20s</span></span></div>
      <h3>${current.prompt}</h3>
      <p class="small">Modifiers: ${state.solo.modifiers.join(', ') || 'None'} · Streak: ${state.solo.streak} · Format: ${current.options.length === 2 && current.options.includes('True') && current.options.includes('False') ? 'True / False' : 'Multiple Choice'}</p>
      <div class="options">${current.options.map((opt,i)=>`<button class="option" data-i="${i}">${opt}</button>`).join('')}</div>
      <div id="soloFeedback" class="small" style="margin-top:12px"></div>
    </div>`;
  startSoloTimer(state.solo.mode === 'Professor Mode' ? 25 : (state.solo.mode === 'Survival' ? 12 : 20));
  holder.querySelectorAll('.option').forEach(btn => btn.onclick = () => {
    if (state.solo.timeUp) return; stopTimer('solo'); const idx = Number(btn.dataset.i); const correct = idx === current.answerIndex;
    holder.querySelectorAll('.option').forEach((b,i)=>{ b.disabled=true; if(i===current.answerIndex) b.classList.add('correct'); else if(i===idx) b.classList.add('wrong'); });
    if(correct){ state.solo.score += 10 + state.solo.streak*2; state.solo.streak += 1; } else { state.solo.streak = 0; }
    q('#soloFeedback').textContent = `${correct ? 'Correct' : 'Incorrect'} — ${current.explanation}`;
    setTimeout(()=>{ state.solo.idx += 1; drawSoloQuestion(); }, 1200);
  });
}

function renderMultiplayer(){
  const room = state.room;
  screens.content.innerHTML = !room ? html`
    <div class="grid-2">
      <div class="hero-card">
        <div class="lobby-header"><div><div class="eyebrow">Multiplayer</div><h2>Gather your chamber</h2></div><span class="pill">Live Chat & Ready Checks</span></div>
        <div class="row"><button class="gold" id="joinQueue">Join Ranked Queue</button><button class="ghost" id="createRoom">Create Private Room</button></div>
        <div class="card parchment" style="margin-top:16px">
          <h3>Join by room code</h3>
          <div class="row"><input id="joinCode" placeholder="Room code" style="flex:1" /><button class="gold" id="joinRoomBtn">Join Room</button></div>
        </div>
      </div>
      <div class="quest-card"><h3>Premium room upgrades</h3><p>Host controls, spectator join, ready checks, easier room codes, chat reactions, reconnect support.</p></div>
    </div>` : room.state === 'battle' ? battleShell() : room.state === 'results' ? `<div class="results-card"><h2>Match complete</h2><button class="gold" id="backRoom">Back to Room</button></div>` : lobbyShell(room);

  q('#joinQueue') && (q('#joinQueue').onclick = ()=> state.socket.emit('queue:join'));
  q('#createRoom') && (q('#createRoom').onclick = ()=> state.socket.emit('room:create',{ mode:'Custom Lobby', questionCount:8, timer:20, modifiers:['Torchlight'] }, ({room})=>{ state.room=room; renderMultiplayer(); }));
  q('#joinRoomBtn') && (q('#joinRoomBtn').onclick = ()=> state.socket.emit('room:join', q('#joinCode').value, resp=>{ if(!resp.ok) toast(resp.error); else { state.room=resp.room; renderMultiplayer(); } }));
  bindLobbyActions();
}
function lobbyShell(room){
  return `
  <div class="grid-2">
    <div>
      <div class="quest-card">
        <div class="lobby-header"><div><div class="eyebrow">Prematch Lobby</div><h2>Chamber ${room.id}</h2></div><button class="ghost" id="copyCode">Copy Code</button></div>
        <p class="small">Host can set parameters before the trial begins.</p>
        <div class="grid-3">
          <label>Mode<select id="setMode">${CORE_MODES.map(m=>`<option ${room.settings.mode===m?'selected':''}>${m}</option>`).join('')}</select></label>
          <label>Questions<select id="setCount">${[5,8,10,12,15].map(n=>`<option ${room.settings.questionCount===n?'selected':''}>${n}</option>`).join('')}</select></label>
          <label>Timer<select id="setTimer">${[10,15,20,30].map(n=>`<option ${room.settings.timer===n?'selected':''}>${n}</option>`).join('')}</select></label>
        </div>
        <div class="row" style="margin-top:12px">${MODIFIERS.map(m=>`<button class="ghost lobby-mod ${room.settings.modifiers.includes(m)?'active':''}" data-mod="${m}">${m}</button>`).join('')}</div>
        <div class="row" style="margin-top:18px"><button class="gold" id="readyBtn">${room.players.find(p=>p.id===state.user.id)?.ready ? 'Unready' : 'Ready Up'}</button>${room.hostId===state.user.id?'<button class="gold" id="startRoom">Start Match</button>':''}<button class="ghost" id="spectateBtn">Invite Spectators</button></div>
      </div>
      <div class="quest-card" style="margin-top:16px">
        <h3>Players</h3>
        ${room.players.map(p=>`<div class="battle-header"><span>${p.name}</span><span class="pill">${p.connected?'Connected':'Reconnecting…'} · ${p.ready?'Ready':'Not Ready'}</span></div>`).join('')}
      </div>
    </div>
    <div class="chat-box">
      <div class="chat-head"><h3>Chamber Chat</h3><span class="pill">${room.settings.chatEnabled?'Enabled':'Muted'}</span></div>
      <div class="chat-log">${(room.chat||[]).map(m=>`<div class="chat-msg"><strong>${m.user}:</strong> ${m.reaction?m.reaction+' ':''}${m.text}</div>`).join('')}</div>
      <div class="row"><input id="chatInput" placeholder="Send a message" style="flex:1" /><button class="gold" id="sendChat">Send</button><button class="ghost react-btn" data-react="⚔️">⚔️</button><button class="ghost react-btn" data-react="🔥">🔥</button><button class="ghost react-btn" data-react="📜">📜</button></div>
    </div>
  </div>`;
}
function bindLobbyActions(){
  if(!state.room) return;
  q('#copyCode') && (q('#copyCode').onclick = ()=> navigator.clipboard.writeText(state.room.id).then(()=>toast('Room code copied')));
  q('#readyBtn') && (q('#readyBtn').onclick = ()=> { const me=state.room.players.find(p=>p.id===state.user.id); state.socket.emit('room:ready', state.room.id, !me.ready); });
  q('#startRoom') && (q('#startRoom').onclick = ()=> state.socket.emit('room:start', state.room.id));
  q('#setMode') && ['#setMode','#setCount','#setTimer'].forEach(()=>{});
  ['#setMode','#setCount','#setTimer'].forEach(sel => q(sel) && q(sel).addEventListener('change', ()=> state.socket.emit('room:updateSettings', state.room.id, { mode:q('#setMode').value, questionCount:Number(q('#setCount').value), timer:Number(q('#setTimer').value) })));
  document.querySelectorAll('.lobby-mod').forEach(btn=> btn.onclick = ()=> { const mods=[...state.room.settings.modifiers]; const m=btn.dataset.mod; const i=mods.indexOf(m); if(i>=0) mods.splice(i,1); else mods.push(m); state.socket.emit('room:updateSettings', state.room.id, { modifiers:mods }); });
  q('#sendChat') && (q('#sendChat').onclick = ()=> { state.socket.emit('chat:send',{ roomId: state.room.id, text:q('#chatInput').value }); q('#chatInput').value=''; });
  document.querySelectorAll('.react-btn').forEach(btn=> btn.onclick = ()=> state.socket.emit('chat:send',{ roomId:state.room.id, text:'', reaction:btn.dataset.react }));
  q('#spectateBtn') && (q('#spectateBtn').onclick = ()=> toast(`Share room code ${state.room.id} for spectators.`));
}
function battleShell(){
  const qn = state.currentQuestion;
  if(!qn) return `<div class="quest-card"><h2>Preparing battle…</h2></div>`;
  const answered = new Set(state.battle.answeredIds || []);
  const reveal = state.battle.revealed;
  const meResponse = (state.battle.responses || []).find(r=>r.playerId===state.user.id);
  const revealBox = reveal ? `<div class="feedback-box ${meResponse?.correct ? 'good' : 'bad'}"><strong>${meResponse?.correct ? 'Correct.' : 'Incorrect.'}</strong> ${state.battle.explanation}<div class="small" style="margin-top:8px">Correct answer: <strong>${qn.question.options[state.battle.correctAnswer]}</strong></div></div>` : state.battle.locked ? `<div class="feedback-box waiting"><strong>Answer locked in.</strong> Waiting for the other player before the reveal.</div>` : `<div class="feedback-box waiting"><strong>Choose your answer.</strong> Everyone answers on their own, then the answer and short explanation show together.</div>`;
  const playerCards = state.room.players.map(p=>`<div class="stat-card ${answered.has(p.id)?'answered':''}"><strong>${p.name}</strong><div class="progressbar"><span style="width:${Math.min(100,p.score)}%"></span></div><p>${p.score} points · ${answered.has(p.id)?'Answered':'Thinking…'}</p></div>`).join('');
  const responseSummary = reveal ? `<div class="reveal-grid">${(state.battle.responses||[]).map(r=>`<div class="reveal-card ${r.correct?'good':'bad'}"><strong>${r.name}</strong><p>${r.correct?'Answered correctly':'Missed it'}</p><p class="small">${qn.question.options[r.answerIndex] ?? 'No answer'}</p></div>`).join('')}</div>` : '';
  return `
  <div class="question-card">
    <div class="battle-header"><div><div class="eyebrow">Live Trial</div><h2>${qn.question.prompt}</h2></div><div><span class="pill">${qn.question.category}</span> <span class="pill">${qn.questionNumber}/${qn.totalQuestions}</span> <span class="pill">Time: <span id="battleTimer">${state.battle.timer || qn.timeLimit || 20}s</span></span></div></div>
    <p class="small">Difficulty: ${qn.question.difficulty} · Room ${state.room.id}</p>
    <div class="options">${qn.question.options.map((o,i)=>`<button class="option battle-option ${state.battle.selected===i?'selected':''} ${reveal && state.battle.correctAnswer===i?'correct':''} ${reveal && state.battle.selected===i && state.battle.correctAnswer!==i?'wrong':''}" data-i="${i}" ${state.battle.locked||reveal?'disabled':''}>${o}</button>`).join('')}</div>
    ${revealBox}
    ${responseSummary}
    <div class="grid-3" style="margin-top:18px">${playerCards}</div>
  </div>`;
}
function renderBattle(){ renderMultiplayer(); document.querySelectorAll('.battle-option').forEach(btn=> btn.onclick = ()=> { if(state.battle.locked || state.battle.revealed) return; state.battle.locked=true; state.battle.selected=Number(btn.dataset.i); renderMultiplayer(); state.socket.emit('battle:answer',{ roomId: state.room.id, answerIndex:Number(btn.dataset.i) }); }); }
function markBattleAnswer(){}
function renderResults(payload){
  screens.content.innerHTML = `
    <div class="results-card">
      <div class="eyebrow">Victory Screen</div>
      <h2>${payload.winner.name} claims the manuscript laurels</h2>
      <p class="rank-banner">Mode: ${payload.settings.mode} · Modifiers: ${payload.settings.modifiers.join(', ')}</p>
      <div class="grid-3">${payload.players.map(p=>`<div class="stat-card"><h3>${p.name}</h3><p>${p.score} points</p></div>`).join('')}</div>
      <div class="row" style="margin-top:16px"><button class="gold" id="rematchBtn">Rematch</button><button class="ghost" id="leaveBtn">Back to Menu</button></div>
    </div>`;
  q('#rematchBtn').onclick = ()=> state.socket.emit('battle:rematch', payload.roomId);
  q('#leaveBtn').onclick = ()=> { state.room = null; renderMultiplayer(); };
}

function renderFriends(){ screens.content.innerHTML = `<div class="grid-2"><div class="quest-card"><div class="eyebrow">Friends</div><h2>Companions & Invites</h2><p>Guest-to-account upgrades, richer social UI, and shared room codes are ready for testing.</p><div class="row"><input id="friendEmail" placeholder="Friend email" style="flex:1" /><button class="gold" id="friendBtn">Send Request</button></div></div><div class="quest-card"><h3>Suggested upgrades</h3><p>Profile banners, emblems, and richer friend states can expand from this base.</p></div></div>`; q('#friendBtn').onclick = ()=> toast(`Invitation drafted for ${q('#friendEmail').value || 'your friend'}`); }
async function renderProgress(){ const board = await api('/api/leaderboard'); const m = await api('/api/matches'); screens.content.innerHTML = `<div class="grid-2"><div class="quest-card"><div class="eyebrow">Progress</div><h2>${state.user.rank} Path</h2><div class="progressbar"><span style="width:${Math.min(100,(state.user.xp/500)*100)}%"></span></div><p>${state.user.xp} XP · ${state.user.stats.wins} wins · ${state.user.stats.matches} matches</p><h3>Leaderboard</h3>${board.users.map((u,i)=>`<div class="battle-header"><span>#${i+1} ${u.name}</span><span class="pill">${u.rank} · ${u.xp}</span></div>`).join('')}</div><div class="quest-card"><h3>Recent Match History</h3>${m.matches.map(x=>`<div class="stat-card"><strong>${new Date(x.playedAt).toLocaleString()}</strong><p>${x.settings.mode} · Winner ${x.players.find(p=>p.id===x.winnerId)?.name || 'Unknown'}</p></div>`).join('') || '<p class="small">No matches recorded yet.</p>'}</div></div>`; }
function renderSettings(){ screens.content.innerHTML = `<div class="grid-2"><div class="quest-card"><div class="eyebrow">Settings</div><h2>Accessibility & Atmosphere</h2><div class="row"><button class="ghost" id="toggleMotion">${state.reduced?'Disable':'Enable'} Reduced Motion</button><button class="ghost" id="toggleSound">${state.sound?'Mute':'Enable'} Sound</button></div><p class="small">Large text, color contrast, and saved preferences can be expanded from this system.</p></div><div class="quest-card"><h3>First-Time Tutorial</h3><div class="tutorial">Singleplayer opens your study trials. Multiplayer lets you queue, create a room, set prematch parameters, chat, ready up, and battle. Guests can play instantly and later upgrade into full accounts.</div></div></div>`; q('#toggleMotion').onclick=()=>q('#motionBtn').click(); q('#toggleSound').onclick=()=>q('#soundBtn').click(); }
function showTutorial(){ q('#authPanel').classList.remove('hidden'); toast('Choose an account or guest entry, then open Singleplayer or Multiplayer from the scriptorium menu.'); }
function shuffle(a){ return [...a].sort(()=>Math.random()-0.5); }


const REVIEW_TOPICS = [
  {
    id:'dates',
    title:'Key Dates & Big History',
    practice:'Dates',
    quick:['931 BCE','722 BCE','586 BCE','539 BCE'],
    summary:`931: after Solomon dies, the kingdom splits into Israel in the north and Judah in the south. 722: Assyria destroys the northern kingdom. 586: Babylon destroys Jerusalem and exile follows. 539: Persia takes Babylon, and Cyrus opens the way for return and temple rebuilding.`
  },
  {
    id:'joshua-judges',
    title:'Joshua & Judges',
    practice:'Joshua',
    quick:['Deuteronomistic History','Joshua as new Moses','Conquest and settlement','Cycle in Judges'],
    summary:`Joshua pushes the story from Torah into land, conquest, and settlement. The lectures stress Joshua as a new Moses, the conquest as a theological story about God keeping promises, and the tension between complete and incomplete conquest. Judges then shows the cycle: Israel sins, gets oppressed, cries out, gets delivered, and then falls again.`
  },
  {
    id:'monarchy',
    title:'Kingship, Saul, David, and the Covenant',
    practice:'Monarchy',
    quick:['Why ask for a king?','Ambiguous kingship','Saul fails','Davidic Covenant'],
    summary:`The move to monarchy comes from real pressure: foreign threats, leadership failure, and the hope that a king can unify and protect Israel. But the lectures keep the whole thing ambiguous. Samuel says asking for a king is also a rejection of Yahweh’s kingship. Saul starts with promise and then fails. David gets the covenant in 2 Samuel 7: God promises an enduring dynasty and ties royal hope to David’s line.`
  },
  {
    id:'prophets',
    title:'Prophets, Isaiah, and Jeremiah',
    practice:'Prophecy',
    quick:['Divination vs prophecy','Covenant lawsuit','Assyria and Babylon','Jeremiah the weeping prophet'],
    summary:`The prophets speak as God’s human messengers, but the prophetic books are bigger literary collections, not just a transcript of one person’s life. Big themes include social injustice, divine exclusivity, reward and punishment, and covenant lawsuit language. Isaiah explains empire in theological terms, even calling Assyria the rod of God’s anger. Jeremiah is remembered as the weeping prophet and keeps warning Judah even when the people refuse to listen.`
  },
  {
    id:'wisdom',
    title:'Wisdom, Job, Ecclesiastes, and Psalms',
    practice:'Wisdom',
    quick:['Hokmah','Woman Wisdom','Orthodox vs speculative wisdom','Parallelism and lament'],
    summary:`Wisdom literature is mainly about learning how life works: creation, experience, instruction, and reflection. Proverbs leans toward practical and ordered wisdom, while Job and Ecclesiastes push hard questions about suffering, justice, and what human wisdom can really know. Proverbs 1–9 treats Wisdom like a woman calling people to the right path. In Psalms, know parallelism, form criticism, collections, direction of the Psalms, and lament psalms.`
  },
  {
    id:'passages',
    title:'Passages to Know',
    practice:'Passages',
    quick:['Deut 18:10–22','Josh 6–7','2 Sam 7','Isa 10','Jer 7','Prov 8:22–9:1','Job 3','Job 28'],
    summary:`These are the passages your review sheet clearly says to know. Practice identifying them fast, then be ready to explain why they matter: kingship in 2 Samuel 7, conquest and covenant breach in Joshua 6–7, prophecy and empire in Isaiah 10 and Jeremiah 7, personified wisdom in Proverbs 8–9, and suffering and wisdom in Job 3 and Job 28.`
  }
];

function renderReview(){
  screens.content.innerHTML = `
    <div class="grid-2">
      <div>
        <div class="hero-card">
          <div class="lobby-header"><div><div class="eyebrow">Review</div><h2>Study Hall</h2></div><span class="pill">Lecture summaries</span></div>
          <p class="small">Use this when you want a fast reset before jumping back into questions.</p>
          <div class="review-list">${REVIEW_TOPICS.map(topic=>`
            <div class="quest-card review-card">
              <div class="battle-header"><strong>${topic.title}</strong><span class="pill">${topic.practice}</span></div>
              <p>${topic.summary}</p>
              <p class="small"><strong>Know these:</strong> ${topic.quick.join(' · ')}</p>
              <div class="row"><button class="gold practice-topic" data-topic="${topic.practice}">Practice this topic</button></div>
            </div>`).join('')}
          </div>
        </div>
      </div>
      <div>
        <div class="quest-card">
          <div class="eyebrow">Exam shape</div><h3>What the review sheet says to expect</h3>
          <ul>
            <li>ID terms</li>
            <li>Passage identification and essay</li>
            <li>Big essay on reward and punishment</li>
            <li>Dates: 931, 722, 586, 539</li>
          </ul>
        </div>
        <div class="quest-card" style="margin-top:16px">
          <div class="eyebrow">Fast ideas</div><h3>What your professor keeps coming back to</h3>
          <ul>
            <li>God keeps promises, but people break covenant.</li>
            <li>Kingship solves some problems and creates others.</li>
            <li>The prophets explain empire theologically, not just politically.</li>
            <li>Wisdom asks what life looks like when you really pay attention to the world.</li>
          </ul>
        </div>
      </div>
    </div>`;
  document.querySelectorAll('.practice-topic').forEach(btn => btn.onclick = async () => {
    document.querySelectorAll('.menu-btn').forEach(b=>b.classList.remove('active'));
    const single=document.querySelector('.menu-btn[data-view="single"]'); if(single) single.classList.add('active');
    renderSingle();
    await startTopicPractice(btn.dataset.topic);
  });
}

async function startTopicPractice(topic){
  const data = await api('/api/questions');
  const all = data.questions || [];
  const pool = shuffle(all.filter(q => q.category === topic)).slice(0, 10);
  state.solo.mode = `${topic} Review`;
  state.solo.pool = pool.length ? pool : shuffle(all).slice(0, 10);
  state.solo.idx = 0; state.solo.score = 0; state.solo.streak = 0;
  drawSoloQuestion();
  toast(`Practice set loaded: ${topic}`);
}

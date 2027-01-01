/* Let's Quiz host screen: Crystal Maze "into the cell", the way to play the individual games with a group on a call.
 * One player from each team goes in at the same time; the big screen shows every cell live, and their team shouts,
 * points and reacts. Get out and the team wins a crystal. Run out of time and you are locked in, unless the team
 * spends a crystal to free you. Locked-in players miss the Crystal Dome.
 * Settings: mazeStyle 'cell' with mazeTeams 2 to 4. Loaded after maze-team.js; uses G.mzTeams. Names start mzc / mzC. */
const MZC_CHOOSE_MS = 20000, MZC_VOTE_MS = 20000, MZC_SHOW_MS = 4500;
const MZC_EMOJI = ['👏', '🔥', '😱', '😂', '🙈', '💎'];
const MZC = { screens: {}, ch: {}, code: '', absent: {}, said: -1 };

const mzCellMode = () => !WARMUP && G?.quiz?.settings?.mazeStyle === 'cell' && +G.quiz.settings.mazeTeams >= 2;
const mzcBot = (pid) => String(pid).startsWith('p_bot');
function mzcStore() { const T = mzTeams(); T.gems = T.gems || {}; T.goes = T.goes || {}; T.locked = T.locked || {}; return T; }
const mzGems = (t) => G.mzTeams?.gems?.[t] || 0;
const mzGemAdd = (t, n) => { const T = mzcStore(); T.gems[t] = Math.max(0, (T.gems[t] || 0) + n); };
const mzcLocked = (pid) => mzCellMode() && !!G.mzTeams?.locked?.[pid];
/** Who may go in next for a team: whoever has had the fewest goes, not counting anyone locked in. People before bots. */
function mzcEligible(t) {
  const T = mzcStore(), all = mzMembers(t);
  let pool = all.filter((p) => !T.locked[p]); if (!pool.length) pool = all;
  if (pool.some((p) => !mzcBot(p))) pool = pool.filter((p) => !mzcBot(p));
  const least = Math.min(...pool.map((p) => T.goes[p] || 0));
  return pool.filter((p) => (T.goes[p] || 0) === least);
}
const mzcTeams = (g) => Array.from({ length: g.n }, (_, t) => t).filter((t) => mzMembers(t).length);
/** Locked-in players whose team can pay to free them and has someone to decide it. */
const mzcCanFree = (pids) => pids.filter((p) => G.players[p] && mzGems(mzTeamOf(p)) > 0 && mzMembers(mzTeamOf(p)).some((x) => x !== p));

// ---------------------------------------------------------------- the steps
function mzCellStart(q) {
  mzcDrop();
  const n = mzTeams().n; for (const pid of livePids()) mzTeamOf(pid); mzcStore();
  G.q.maze = { game: q.game, cell: true, n, step: 'choose', until: 0, total: 0, seed: 1 + Math.floor(Math.random() * 1e9), who: {}, prog: {}, done: {}, pts: {}, secs: {}, win: [], stuck: [], buy: [], votes: {}, freed: [], t0: Date.now() };
  stepTo(G.q.maze, 'choose', MZC_CHOOSE_MS); sound('go');
  persist(); mazeRender(); broadcastState();
  mzcBots();
}
function mzcPlay(g) {
  const T = mzcStore(), total = (+question().time || mazeGame(question()).secs) * 1000;
  for (const t of mzcTeams(g)) {
    if (!g.who[t] || !G.players[g.who[t]] || mzTeamOf(g.who[t]) !== t) { const e = mzcEligible(t); g.who[t] = e[Math.floor(Math.random() * e.length)]; }
    T.goes[g.who[t]] = (T.goes[g.who[t]] || 0) + 1;
    delete T.locked[g.who[t]];
  }
  g.t0 = Date.now(); MZC.said = -1; MZC.absent = {};
  stepTo(g, 'play', total + MAZE_HOW_GRACE); sound('go');
  persist(); mazeRender(); broadcastState();
  mzcBots();
}
/** Called from maze.js when the clock stops: who got out, who is locked in, and what everyone scores. */
function mzCellFinish(g) {
  if (g.scored) return; g.scored = true;
  const T = mzcStore(), ms = (g.total - MAZE_HOW_GRACE) || 1;
  g.win = []; g.stuck = [];
  for (const t of mzcTeams(g)) {
    const pid = g.who[t]; if (!pid) continue;
    const out = pid in g.done, pts = out ? 500 + Math.round(500 * Math.max(0, 1 - g.done[pid] / ms)) : Math.round((g.prog[pid] || 0) * 20) * 10;
    if (out) { g.win.push(t); mzGemAdd(t, 1); } else { g.stuck.push(pid); T.locked[pid] = true; }
    for (const p of mzMembers(t)) g.pts[p] = pts; // the whole team scores what their player did
  }
}
function mzcVote(g, pids) {
  g.buy = pids; g.votes = {}; g.freed = [];
  stepTo(g, 'buy', MZC_VOTE_MS); sound('beep');
  persist(); mazeRender(); broadcastState();
  mzcBots();
}
function mzcCount(g, pid) {
  const t = mzTeamOf(pid), voters = mzMembers(t).filter((p) => p !== pid), said = (v) => voters.filter((p) => g.votes[p] === v).length;
  return { t, voters, pay: said('pay'), leave: said('leave') };
}
/** More votes to pay than to leave frees them; anything else leaves them where they are. */
function mzcResolve(g) {
  const T = mzcStore();
  for (const pid of g.buy) {
    const c = mzcCount(g, pid);
    if (c.pay > c.leave && mzGems(c.t) > 0) { mzGemAdd(c.t, -1); delete T.locked[pid]; g.freed.push(pid); }
  }
  stepTo(g, 'bought', MZC_SHOW_MS); sound(g.freed.length ? 'fanfare' : 'trombone');
  persist(); mazeRender(); broadcastState();
}
/** The clock of a cell step (or of the last-chance vote before the Dome) has run out, or the host moved on. */
function mzCellStepDone(g) {
  if (g.step === 'choose') return mzcPlay(g);
  if (g.step === 'play') return mazeOver();
  if (g.step === 'over') { const need = mzcCanFree(g.stuck); return need.length ? mzcVote(g, need) : endQuestion(); }
  if (g.step === 'buy') return mzcResolve(g);
  if (g.step === 'bought') return g.game === 'dome' ? mazeStart(true) : endQuestion();
}
/** Before the Dome: one last vote for anyone still locked in. True if there is one. */
function mzcLastChance(q) {
  const need = mzcCanFree(Object.keys(mzcStore().locked).filter((p) => livePids().includes(p)));
  if (!need.length) return false;
  mzcDrop();
  G.q.maze = { game: q.game, cell: true, n: mzTeams().n, step: 'buy', until: 0, total: 0, seed: 1, who: {}, prog: {}, done: {}, pts: {}, secs: {}, win: [], stuck: [], buy: [], votes: {}, freed: [], t0: Date.now() };
  mzcVote(G.q.maze, need);
  return true;
}

// ---------------------------------------------------------------- from the phones
function mzCellAnswer(pid, a) {
  const g = G.q.maze; if (!G.players[pid]) return;
  const t = mzTeamOf(pid);
  if (a.react) { if (MZC_EMOJI.includes(a.react)) mzcFloat(a.react, t); return; }
  if (g.step === 'choose' && a.go) {
    if (g.who[t] || !mzcEligible(t).includes(pid)) return broadcastState();
    g.who[t] = pid; sound('ding'); return mzcChosen(g);
  }
  if (g.step === 'buy' && (a.vote === 'pay' || a.vote === 'leave')) {
    const target = g.buy.find((p) => mzTeamOf(p) === t);
    if (!target || target === pid) return;
    g.votes[pid] = a.vote;
    if (g.buy.every((p) => mzcCount(g, p).voters.every((v) => g.votes[v]))) g.until = Math.min(g.until, Date.now() + 1500);
    persist(); mazeRender(); broadcastState(); return;
  }
  if (g.step !== 'play' || g.who[t] !== pid || pid in g.done) return;
  if (a.done) {
    g.done[pid] = Date.now() - g.t0; g.prog[pid] = 1; sound('fanfare');
    if (mzcTeams(g).every((x) => !g.who[x] || g.who[x] in g.done)) return mazeOver();
    persist(); mazeRender(); broadcastState();
  } else {
    const p = LQ.clamp(+a.p || 0, 0, 0.99), locks = mazeGame(question()).locks || 3;
    if (Math.floor(p * locks + 0.001) > Math.floor((g.prog[pid] || 0) * locks + 0.001)) sound('ding');
    g.prog[pid] = p; persist(); mzcPaint();
  }
}
/** Every team has someone: give them three seconds to get ready. */
function mzcChosen(g) {
  if (mzcTeams(g).every((t) => g.who[t])) g.until = Math.min(g.until, Date.now() + 3000);
  persist(); mazeRender(); broadcastState();
}

// ---------------------------------------------------------------- ticking, and the test bots
function mzCellTick(now) {
  const g = G.q.maze; if (!g || g.step !== 'play' || G.paused) return;
  const left = Math.ceil((g.until - now - MAZE_HOW_GRACE) / 1000);
  if (left <= 10 && left > 0 && left !== MZC.said) { MZC.said = left; sound('beep'); }
  // a player who has dropped out for a while hands the cell, and the locks already open, to a team-mate
  for (const t of mzcTeams(g)) {
    const pid = g.who[t]; if (!pid || mzcBot(pid) || pid in g.done) continue;
    if (present.has(pid)) { delete MZC.absent[pid]; continue; }
    MZC.absent[pid] = MZC.absent[pid] || now;
    if (now - MZC.absent[pid] < 9000) continue;
    const next = mzcEligible(t).find((p) => p !== pid && present.has(p)); if (!next) continue;
    g.who[t] = next; g.prog[next] = g.prog[pid] || 0; delete g.prog[pid];
    mzcStore().goes[next] = (mzcStore().goes[next] || 0) + 1;
    persist(); mazeRender(); broadcastState();
  }
}
function mzcBots() {
  const g = G.q.maze, step = g.step;
  const live = () => G.q?.maze === g && g.step === step;
  for (const b of G.bots || []) {
    if (!G.players[b.pid]) continue;
    if (step === 'choose') botLater(() => { if (live() && !g.who[mzTeamOf(b.pid)]) mazeAnswer(b.pid, { go: true }); }, 4000 + Math.random() * 6000);
    if (step === 'buy') botLater(() => { if (live()) mazeAnswer(b.pid, { vote: chance(0.65) ? 'pay' : 'leave' }); }, 3000 + Math.random() * 8000);
    if (step === 'play' && g.who[mzTeamOf(b.pid)] === b.pid) {
      const total = g.total - MAZE_HOW_GRACE, when = total * (0.4 + b.pace * 0.4);
      for (const f of [0.35, 0.7]) botLater(() => { if (live()) mazeAnswer(b.pid, { p: f }); }, when * f);
      if (chance(0.3 + b.skill * 0.5)) botLater(() => { if (live()) mazeAnswer(b.pid, { done: true }); }, when);
    }
  }
}

// ---------------------------------------------------------------- what the phones are told
function mzCellState(s, g) {
  const T = mzcStore(), names = {};
  for (const p of livePids()) mzTeamOf(p); // anyone who joined late gets a team before their phone needs one
  for (const p of [...Object.values(g.who), ...g.buy, ...g.stuck]) names[p] = pname(p);
  Object.assign(s.maze, { cell: true, n: g.n, of: T.of, who: g.who, names, win: g.win, stuck: g.stuck, buy: g.buy, votes: g.votes, freed: g.freed,
    gems: Array.from({ length: g.n }, (_, t) => mzGems(t)), locked: Object.keys(T.locked),
    eligible: g.step === 'choose' ? Array.from({ length: g.n }, (_, t) => (mzMembers(t).length ? mzcEligible(t) : [])) : undefined });
}

// ---------------------------------------------------------------- the big screen
const mzcHead = (g, t, extra = '') => `<b class="mzlname">${MZ_TEAMS[t].icon} ${MZ_TEAMS[t].name} <small>💎 ${mzGems(t)}</small></b>${extra}`;
const mzcLocksRow = (g, pid) => { const n = mazeGame(question()).locks || 3, open = Math.floor((g.prog[pid] || 0) * n + 0.001); return Array.from({ length: n }, (_, i) => (i < open ? '🔓' : '🔒')).join(' '); };
function mzcSay(g) {
  if (g.step === 'choose') return 'Who is going into the cell? Tap <b>I’ll go in</b> on your phone.';
  if (g.step === 'play') return 'Teams: watch your player, shout, and tap your phone to point!';
  if (g.step === 'over') return g.win.length ? (g.stuck.length ? 'Some got out. Some did not…' : 'Everybody out, crystals all round!') : 'Nobody got out!';
  if (g.step === 'buy') return 'Locked in! Is your team-mate worth a crystal?';
  return g.freed.length ? 'Freedom has been bought.' : 'The doors stay shut.';
}
function mzcColumn(g, t) {
  const T = MZ_TEAMS[t], pid = g.who[t], name = pid ? `${pem(pid)} ${esc(pname(pid))}` : '';
  const out = pid && pid in g.done;
  if (g.step === 'choose') {
    const e = mzcEligible(t), lockedIn = mzMembers(t).filter((p) => mzcLocked(p));
    return `<div class="mzcell" style="--tc:${T.colour}">${mzcHead(g, t)}<div class="mzcname">${pid ? `${name} is going in` : 'Who’s going in?'}</div>
      <div class="mzcpicks">${(pid ? [] : e).map((p) => `<button data-mzcpick="${p}">${pem(p)} ${esc(pname(p))}</button>`).join('')}</div>${lockedIn.length ? `<small>🔒 Locked in: ${lockedIn.map((p) => esc(pname(p))).join(', ')}</small>` : ''}</div>`;
  }
  if (g.step === 'buy' || g.step === 'bought') {
    const mine = g.buy.find((p) => mzTeamOf(p) === t);
    if (!mine) return `<div class="mzcell idle" style="--tc:${T.colour}">${mzcHead(g, t)}<p class="mzcbig">${mzMembers(t).some((p) => mzcLocked(p)) ? '🔒' : '😌'}</p></div>`;
    const c = mzcCount(g, mine), freed = g.freed.includes(mine);
    return `<div class="mzcell" style="--tc:${T.colour}">${mzcHead(g, t)}<div class="mzcname">${pem(mine)} ${esc(pname(mine))}</div>
      <p class="mzcbig">${g.step === 'bought' ? (freed ? '🔓' : '🔒') : '⛓️'}</p><div class="mzcvotes">${g.step === 'bought' ? (freed ? 'Bought out for a crystal!' : 'Left in the cell.') : `💎 Pay: <b>${c.pay}</b> · 🔒 Leave: <b>${c.leave}</b>`}</div></div>`;
  }
  return `<div class="mzcell ${g.step === 'over' ? (out ? 'won' : 'lost') : out ? 'won' : ''}" style="--tc:${T.colour}">${mzcHead(g, t)}<div class="mzcrow"><span class="mzcname">${name}</span><span class="mzclocks" id="mzcl${t}">${pid ? mzcLocksRow(g, pid) : ''}</span></div>
    <div class="mzcwindow"><div data-mzcbox="${t}"></div>${out || g.step === 'over' ? `<div class="mzcstamp">${out ? '💎 OUT!' : '🔒 LOCKED IN'}</div>` : ''}</div></div>`;
}
function mzCellRender(g) {
  const z = LQMaze.ZONES[LQMaze.GAMES[g.game].zone] || { colour: '#5b3df5', dark: '#0d0b2b', name: 'The Crystal Dome' }, m = LQMaze.GAMES[g.game];
  const next = { choose: 'Send them in ▶', play: 'Stop the clock ■', over: 'Carry on ▶', buy: 'Count the votes ▶', bought: 'Carry on ▶' }[g.step];
  const shown = mzcTeams(g);
  stage.innerHTML = `${topBar(`<div class="pillbox"><span class="hpill">🚪 Into the cell</span><div class="timer ${g.until ? '' : 'hidden'}" id="timer" data-s="${Math.ceil((g.total || 0) / 1000)}" style="--p:100%"></div></div>`)}
    <div class="stage-main mzstage mzcellstage" style="--zc:${z.colour};--zd:${z.dark}"><div class="mzhead"><span class="mzicon">${m.icon}</span><div><div class="mzzonename">${esc(z.name)}</div><h1>${esc(m.name)}</h1></div></div>
      <p class="mzsay">${mzcSay(g)}</p>${g.step === 'choose' ? `<p class="mzchow">${esc(m.how)}</p>` : ''}<div class="mzcells" style="grid-template-columns:repeat(${Math.max(1, shown.length)},minmax(0,1fr))">${shown.map((t) => mzcColumn(g, t)).join('')}</div></div>
    ${hostBar(`<button class="btn btn-ghost" data-act="end">End game</button><button class="btn btn-ghost" data-act="stopgame">Stop the game ■</button><button class="btn btn-primary" id="mzNext">${next}</button>`)}`;
  bind(); $('#mzNext').onclick = () => { if (G.q?.maze) { G.q.maze.until = 0; mazeStepDone(); } };
  $$('[data-mzcpick]').forEach((b) => b.onclick = () => { const p = b.dataset.mzcpick, t = mzTeamOf(p); if (g.step === 'choose' && !g.who[t]) { g.who[t] = p; mzcChosen(g); } });
  if (g.step === 'play' || g.step === 'over') mzcWindows(g);
}
/** Only the padlocks, so progress does not redraw the live windows. */
function mzcPaint() {
  const g = G.q?.maze; if (!g?.cell) return;
  for (const t of mzcTeams(g)) { const el = $('#mzcl' + t); if (el && g.who[t]) el.textContent = mzcLocksRow(g, g.who[t]); }
}
/** The live windows: one channel per team, kept across redraws. */
function mzcWindows(g) {
  if (MZC.code !== G.code) { mzcDrop(); MZC.code = G.code; }
  for (const t of mzcTeams(g)) {
    const spot = $(`[data-mzcbox="${t}"]`); if (!spot) continue;
    let sc = MZC.screens[t];
    if (!sc) {
      sc = MZC.screens[t] = MZM.screen(document.createElement('div'));
      sc.game.innerHTML = `<p class="mzwait">${g.who[t] && mzcBot(g.who[t]) ? '🤖 The bot is working away…' : 'Waiting for their phone…'}</p>`;
    }
    spot.replaceWith(sc.box); sc.box.dataset.mzcbox = t; sc.fit();
    if (!MZC.ch[t]) {
      const ch = MZC.ch[t] = sb.channel(`quiz-${G.code}-cell${t}`, { config: { broadcast: { self: false } } });
      ch.on('broadcast', { event: 'f' }, ({ payload }) => { const x = G.q?.maze; if (x?.cell && payload?.pid === x.who[t] && payload.qid === G.q.view?.id) MZC.screens[t]?.show(payload.frame); });
      ch.on('broadcast', { event: 'p' }, ({ payload }) => MZM.ping(MZC.screens[t]?.box.querySelector('.mzpings'), payload?.x, payload?.y, MZ_TEAMS[t].colour));
      ch.subscribe();
    }
  }
}
function mzcDrop() {
  for (const ch of Object.values(MZC.ch)) { try { sb.removeChannel(ch); } catch {} }
  MZC.ch = {}; MZC.screens = {};
}
function mzcFloat(emoji, t) {
  const el = document.createElement('span'); el.className = 'mzcfloat'; el.textContent = emoji;
  const col = [...document.querySelectorAll('.mzcell')][mzcTeams(G.q.maze).indexOf(t)];
  const r = col?.getBoundingClientRect();
  el.style.left = (r ? r.left + Math.random() * Math.max(40, r.width - 60) : Math.random() * innerWidth * 0.8) + 'px';
  document.body.appendChild(el); setTimeout(() => el.remove(), 2600);
}
/** After the question: who has what. */
function mzCellReveal(g, m) {
  const rows = mzcTeams(g).map((t) => { const pid = g.who[t]; return `<div class="mzroster ${g.win.includes(t) ? 'won' : ''}" style="--tc:${MZ_TEAMS[t].colour}"><b>${MZ_TEAMS[t].icon} ${MZ_TEAMS[t].name} · 💎 ${mzGems(t)}</b>${pid ? `<span>${pem(pid)} ${esc(pname(pid))} ${pid in g.done ? `got out in ${Math.round(g.done[pid] / 1000)}s` : g.freed.includes(pid) ? 'was bought out' : 'is locked in 🔒'}</span>` : ''}</div>`; }).join('');
  stage.innerHTML = `${topBar(`<span class="hpill">${m.icon} ${esc(m.name)}</span>`)}<div class="stage-main mzstage" style="--zc:#5b3df5;--zd:#0d0b2b"><div class="mzrosters">${rows}</div><h2>Team table <small>(average points each)</small></h2><div class="mzstand">${mzStandingsHtml()}</div></div>
    ${hostBar(`<button class="btn btn-ghost" data-act="end">End game</button><button class="btn btn-primary" data-act="primary">${practiceQ() ? 'Next ▶' : 'Scores ▶'}</button>`)}`;
  bind();
}
/** The lobby switch: one in the cell, or everyone at once. */
function mzCellLobbyBtn() {
  const s = G.quiz.settings;
  if (WARMUP || !(+s.mazeTeams >= 2) || !G.quiz.questions.some((q) => q.type === 'maze')) return '';
  return `<button class="btn btn-ghost ${s.mazeStyle === 'cell' ? 'on' : ''}" data-mzcstyle title="Individual games: one player from each team in the cell, shown on this screen; or everyone on their own phone">${s.mazeStyle === 'cell' ? '🚪 One in the cell' : '📱 Everyone plays at once'}</button>`;
}
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('[data-mzcstyle]'); if (!b || G?.phase !== 'lobby') return;
  G.quiz.settings.mazeStyle = G.quiz.settings.mazeStyle === 'cell' ? 'all' : 'cell';
  persist(); renderLobby();
});

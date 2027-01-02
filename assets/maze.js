/* Let's Quiz host screen: the Crystal Maze games (the games themselves are in assets/maze-games.js and play on the
 * phones). The host keeps the clock, who has finished, each player's crystals and points, and shows it all.
 * Loaded before host.html's own script; nothing runs until a maze question starts. Names start maze. */
const MAZE_HOW_GRACE = 2000; // a last-second finish still has time to arrive
const MAZE_OVER_MS = 7000;
const mazeGame = (q) => LQMaze.GAMES[q?.game] || LQMaze.GAMES.steady;
/** How many crystals a player holds: one per game beaten (kept by question, so asking one again never gives two). */
const mazeCrystals = (pid) => (mzCellMode() ? (G.mzTeams?.of?.[pid] === undefined ? 0 : mzGems(G.mzTeams.of[pid])) : Object.keys(G.crystals?.[pid] || {}).filter((k) => !G.mzSpent?.[pid]?.[k]).length); // in the cell the team shares them (maze-cell.js)
/** A challenge's lives last the whole game. Bots are only company, so theirs never run out. */
const mzPool = (pid, of) => (pid.startsWith('p_bot') ? of : G.mzLives?.[pid] ?? of);
const mazeDomeSecs = (pid, q = question()) => (+q?.base || LQMaze.DOME_BASE) + (+q?.per || LQMaze.DOME_PER) * mazeCrystals(pid);
/** "Challenge" rules (the warm-up): each player steps in when ready, against their own clock, with lives; out of either and they are locked in. */
const mazeChallenge = (q) => !!q && q.type === 'maze' && (!!q.challenge || !!mazeGame(q).warm) && !mazeGame(q).team && !mzCellMode();
const MAZE_READY_MS = 120000; // how long anyone has to press the button before the door shuts for them
/** Which challenge games each player has won, lost or still to come: [1, 0, null, ...] in the order they are played. */
function mazeRack(pid) {
  return G.quiz.questions.map((q, i) => [q, i]).filter(([q]) => q.game !== 'dome' && mazeChallenge(q))
    .map(([q, i]) => (G.mzSpent?.[pid]?.[q.id] ? 2 : G.crystals?.[pid]?.[q.id] ? 1 : i < G.qIndex || (i === G.qIndex && (G.q?.maze?.step === 'over' || G.q?.maze?.ch?.failed[pid])) ? 0 : null));
}

function mazeStart(afterVote) {
  const q = question(), dome = q.game === 'dome', pids = livePids().filter((p) => !mzcLocked(p));
  if (mazeGame(q).team) return mazeTeamStart(q);
  if (mzCellMode() && !dome) return mzCellStart(q);
  if (dome && mzCellMode() && !afterVote && mzcLastChance(q)) return;
  mzcDrop();
  const secs = {}; if (dome) for (const pid of pids) secs[pid] = mazeDomeSecs(pid, q);
  const ch = mazeChallenge(q) ? { lives: dome ? 0 : +q.lives || 3, secs: +q.time || mazeGame(q).secs, entered: {}, left: {}, failed: {} } : null;
  const total = dome ? Math.max(LQMaze.DOME_BASE, ...Object.values(secs)) * 1000 : (+q.time || mazeGame(q).secs) * 1000;
  G.q.maze = { game: q.game, step: 'play', until: 0, total: 0, seed: 1 + Math.floor(Math.random() * 1e9), secs, prog: {}, done: {}, pts: {}, t0: Date.now(), ...(ch ? { ch } : {}) };
  stepTo(G.q.maze, 'play', (ch ? MAZE_READY_MS : total) + MAZE_HOW_GRACE); sound('go');
  persist(); mazeRender(); broadcastState();
  for (const b of G.bots || []) mazeBot(b);
}

function mazeAnswer(pid, a) {
  const g = G.q.maze; if (!g || !a || !G.players[pid]) return;
  if (g.cell) return mzCellAnswer(pid, a);
  if (g.step !== 'play' || mzcLocked(pid)) return;
  if (g.team) return mazeTeamAnswer(pid, a);
  if (pid in g.done) return;
  const dome = g.game === 'dome', ch = g.ch;
  if (ch) {
    const limit = dome ? g.secs[pid] || (g.secs[pid] = mazeDomeSecs(pid)) : ch.secs;
    // out of lives: the latest crystal buys one more
    if (a.trade) {
      const gem = Object.keys(G.crystals?.[pid] || {}).filter((k) => !G.mzSpent?.[pid]?.[k]).pop();
      if (dome || !gem || mzPool(pid, ch.lives) > 0 || pid in ch.failed) return;
      ((G.mzSpent = G.mzSpent || {})[pid] = G.mzSpent[pid] || {})[gem] = 1; (G.mzLives = G.mzLives || {})[pid] = 1; if (pid in ch.entered) ch.left[pid] = 1;
      persist(); broadcastState(); return;
    }
    if (a.out && !dome) { if (pid in ch.failed || pid in ch.entered) return; ch.failed[pid] = 'out'; return mazeCheckAllIn(g, true); }
    if (a.enter) {
      if (!dome && mzPool(pid, ch.lives) <= 0) return;
      if (!(pid in ch.entered)) { ch.entered[pid] = Date.now(); if (!dome) ch.left[pid] = mzPool(pid, ch.lives); g.until = Math.max(g.until, Date.now() + limit * 1000 + 3000 + MAZE_HOW_GRACE); persist(); broadcastState(); }
      return;
    }
    if (pid in ch.failed || !(pid in ch.entered)) return;
    if (!dome && a.lives !== undefined) { ch.left[pid] = Math.min(ch.left[pid] ?? ch.lives, LQ.clamp(Math.round(+a.lives || 0), 0, ch.lives)); if (!pid.startsWith('p_bot')) (G.mzLives = G.mzLives || {})[pid] = ch.left[pid]; }
    if (a.fail) { ch.failed[pid] = a.fail === 'lives' ? 'lives' : 'time'; g.prog[pid] = LQ.clamp(+a.p || 0, 0, 0.99); sound('trombone'); return mazeCheckAllIn(g, true); }
  }
  const elapsed = Date.now() - (ch?.entered[pid] ?? g.t0);
  if (dome) {
    if (!(pid in g.secs)) g.secs[pid] = mazeDomeSecs(pid);
    const most = Math.ceil(elapsed / 1000) * 600; // nobody can tap more than six tokens a second
    g.pts[pid] = LQ.clamp(Math.round(+a.score || 0), 0, most); g.prog[pid] = Math.min(1, elapsed / (g.secs[pid] * 1000));
    if (a.done) { g.done[pid] = elapsed; g.prog[pid] = 1; sound('ding'); }
  } else if (a.done) {
    const ms = (ch ? ch.secs * 1000 : g.total - MAZE_HOW_GRACE) || 1;
    g.done[pid] = elapsed; g.prog[pid] = 1;
    // challenge: 400 for the crystal, up to 300 for speed, up to 300 for the lives kept
    g.pts[pid] = ch ? 400 + Math.round(300 * Math.max(0, 1 - elapsed / ms)) + Math.round(300 * (ch.left[pid] ?? 0) / ch.lives) : 500 + Math.round(500 * Math.max(0, 1 - elapsed / ms));
    G.crystals = G.crystals || {}; (G.crystals[pid] = G.crystals[pid] || {})[question().id] = 1;
    sound('ding');
  } else g.prog[pid] = LQ.clamp(+a.p || 0, 0, 0.99);
  mazeCheckAllIn(g, !!a.done);
}
/** After a report: end the game once everyone who matters has finished or been locked in. */
function mazeCheckAllIn(g, finished) {
  // in a warm-up the bots are only company: nobody waits for them to finish
  const waiting = livePids().filter((p) => G.players[p] && !(p in g.done) && !g.ch?.failed[p] && !mzcLocked(p) && !(WARMUP && p.startsWith('p_bot')));
  if (finished && !waiting.length) return mazeOver();
  persist(); mazePaint(); if (finished) broadcastState();
}

function mazeOver() {
  const g = G.q.maze; if (!g || g.step === 'over') return;
  botClear(); if (g.team) mazeTeamFinish(g); if (g.cell) mzCellFinish(g);
  // bots still out when the player finishes get the go that was settled for them
  for (const [pid, p] of Object.entries(g.plan || {})) {
    if (!G.players[pid] || pid in g.done || pid in g.ch.failed || !p.win) continue;
    g.done[pid] = p.at; g.prog[pid] = 1; g.pts[pid] = 400 + Math.round(300 * Math.max(0, 1 - p.at / (g.ch.secs * 1000))) + p.win * 100;
    G.crystals = G.crystals || {}; (G.crystals[pid] = G.crystals[pid] || {})[question().id] = 1;
  }
  if (g.ch) for (const p of Object.keys(G.players)) if (!(p in g.done) && !(p in g.ch.failed) && g.game !== 'dome') g.ch.failed[p] = mzPool(p, g.ch.lives) > 0 ? 'time' : 'out';
  stepTo(g, 'over', g.ch ? 30000 : MAZE_OVER_MS); // a challenge waits for the player to press Next sound(g.game === 'pick' || Object.keys(g.done).length ? 'fanfare' : 'trombone');
  persist(); mazeRender(); broadcastState();
}
function mazeStepDone() { const g = G.q.maze; return g.cell ? mzCellStepDone(g) : g.step === 'play' ? mazeOver() : endQuestion(); }
function mazeTick(now) { if (G.q.maze?.team) mazeTeamTick(now); else if (G.q.maze?.cell) mzCellTick(now); }

/** Test bots: some beat the game, some run out of time, all at their own pace. */
function mazeBot(b) {
  const g = G.q.maze, dome = g.game === 'dome', total = g.ch ? (dome ? 0 : g.ch.secs * 1000) : g.total - MAZE_HOW_GRACE;
  if (g.ch) {
    mazeAnswer(b.pid, { enter: true });
    // a challenge ends when the player does, often before a bot would have: settle each bot's go now and show it later
    if (!dome) (g.plan = g.plan || {})[b.pid] = chance(0.25 + b.skill * 0.45) ? { win: 1 + Math.floor(Math.random() * 3), at: total * (0.55 + b.pace * 0.4) } : { win: 0, at: total * (0.4 + b.pace * 0.5) };
    if (!dome) { const p = g.plan[b.pid]; for (const f of [0.35, 0.7]) botLater(() => { if (G.q?.maze === g) mazeAnswer(b.pid, { p: f * (p.win ? 1 : 0.7) }); }, p.at * f); return botLater(() => { if (G.q?.maze === g) mazeAnswer(b.pid, p.win ? { done: true } : { fail: 'time' }); }, p.at); }
  }
  if (dome) {
    const ms = (g.secs[b.pid] || LQMaze.DOME_BASE) * 1000;
    return botLater(() => { if (G.q?.maze === g) mazeAnswer(b.pid, { score: Math.round((ms / 1000) * (0.4 + b.skill)) * 50, done: true }); }, ms * 0.98);
  }
  const wins = chance(0.25 + b.skill * 0.6), when = total * (0.65 + b.pace * 0.3);
  for (const f of [0.3, 0.6]) botLater(() => { if (G.q?.maze === g) mazeAnswer(b.pid, { p: f * (0.5 + b.skill * 0.5) }); }, when * f);
  if (wins) botLater(() => { if (G.q?.maze === g) mazeAnswer(b.pid, { done: true }); }, when);
}

function mazeState(s) {
  const g = G.phase === 'question' && G.q?.maze; if (!g) return;
  const now = G.paused ? G.pausedAt : Date.now();
  s.maze = { game: g.game, step: g.step, seed: g.seed, remainingMs: g.until ? Math.max(0, g.until - now - (g.step === 'play' ? MAZE_HOW_GRACE : 0)) : 0, totalMs: g.step === 'play' ? g.total - MAZE_HOW_GRACE : g.total,
    done: Object.keys(g.done), prog: g.team ? undefined : g.prog, pts: g.pts, secs: g.secs, crystals: Object.fromEntries(Object.keys(G.players).map((p) => [p, mazeCrystals(p)])) };
  if (g.ch) s.maze.ch = { lives: g.ch.lives, secs: g.ch.secs, failed: g.ch.failed, left: g.ch.left, ago: Object.fromEntries(Object.entries(g.ch.entered).map(([p, t]) => [p, now - t])), rack: Object.fromEntries(Object.keys(G.players).map((p) => [p, mazeRack(p)])), at: G.quiz.questions.filter((q) => q.game !== 'dome' && mazeChallenge(q)).indexOf(question()), pool: Object.fromEntries(Object.keys(G.players).map((p) => [p, mzPool(p, g.ch.lives)])), per: +question().per || LQMaze.DOME_PER, base: +question().base || LQMaze.DOME_BASE };
  if (g.team) mazeTeamState(s, g);
  else if (g.cell) mzCellState(s, g);
  else if (G.mzTeams) Object.assign(s.maze, { n: G.mzTeams.n, of: G.mzTeams.of, locked: mzCellMode() ? Object.keys(G.mzTeams.locked || {}) : undefined });
}

const mazePids = (g) => [...new Set([...livePids(), ...Object.keys(g.prog)])].filter((p) => G.players[p])
  .sort((a, b) => g.game === 'dome' ? (g.pts[b] || 0) - (g.pts[a] || 0) : (b in g.done) - (a in g.done) || (g.done[a] ?? 0) - (g.done[b] ?? 0) || (g.prog[b] || 0) - (g.prog[a] || 0));
function mazeRows(g) {
  const dome = g.game === 'dome';
  return mazePids(g).map((pid) => {
    const done = pid in g.done, tag = dome ? (mzcLocked(pid) ? '🔒' : `${g.pts[pid] || 0}`) : done ? `💎 ${(g.done[pid] / 1000).toFixed(1)}s` : g.step === 'over' || g.ch?.failed[pid] ? '🔒' : g.ch?.left[pid] !== undefined ? '❤️'.repeat(g.ch.left[pid]) : '';
    return `<div class="mzrunner ${done ? 'won' : g.step === 'over' && !dome ? 'lost' : ''}"><span class="mzwho">${G.mzTeams ? MZ_TEAMS[mzTeamOf(pid)].icon + ' ' : ''}${pem(pid)} ${esc(pname(pid))}</span><span class="mzbar"><i style="width:${Math.round((g.prog[pid] || 0) * 100)}%"></i></span><span class="mztag">${tag}</span><span class="mzheld">${mazeCrystals(pid) ? '💎' + mazeCrystals(pid) : ''}</span></div>`;
  }).join('');
}
/** Only the bars and the count, so progress ticking in does not redraw the whole screen. */
function mazePaint() {
  const g = G.q?.maze, el = $('#mzrunners'); if (!g || !el) return;
  el.innerHTML = g.team ? mazeTeamBoard(g) : mazeRows(g);
  const c = $('#mzcount'); if (c) c.textContent = g.team ? mazeTeamCount(g) : mazeCountText(g);
}
const mazeCountText = (g) => g.game === 'dome' ? `💎 ${Object.keys(g.done).length} out of the Dome` : `💎 ${Object.keys(g.done).length} of ${mazePids(g).length} have the crystal`;
function mazeRender() {
  const g = G.q?.maze; if (!g) return;
  if (g.cell) return mzCellRender(g);
  const m = LQMaze.GAMES[g.game], z = LQMaze.ZONES[m.zone] || { colour: '#5b3df5', dark: '#0d0b2b', name: m.zone === 'teams' ? 'Teams' : 'The Crystal Dome' }, over = g.step === 'over', dome = g.game === 'dome';
  stage.innerHTML = `${topBar(`<div class="pillbox"><span class="hpill" id="mzcount">${g.team ? mazeTeamCount(g) : mazeCountText(g)}</span><div class="timer ${g.until ? '' : 'hidden'}" id="timer" data-s="${Math.ceil((g.total || 0) / 1000)}" style="--p:100%"></div></div>`)}
    <div class="stage-main mzstage ${g.team ? 'teamgame' : ''}" style="--zc:${z.colour};--zd:${z.dark}"><div class="mzhead"><span class="mzicon">${m.icon}</span><div><div class="mzzonename">${esc(z.name)}</div><h1>${esc(m.name)}</h1></div></div>
      <p class="mzsay">${over ? (g.team ? (g.game === 'pick' ? 'These are your teams for the night.' : 'Time to see who got it.') : dome ? 'Time! The tokens are counted.' : Object.keys(g.done).length ? 'Crystals in the bag!' : 'Nobody got that one. Locked in!') : esc(m.how)}</p>${dome && mzCellMode() ? `<div class="mzstand">${MZ_TEAMS.slice(0, mzTeams().n).map((T, t) => `<span class="mzteamchip" style="--tc:${T.colour}">${T.icon} ${T.name} · 💎 ${mzGems(t)}</span>`).join('')}</div>` : ''}<div class="${g.team ? 'mzboardteam' : 'mzrunners'}" id="mzrunners">${g.team ? mazeTeamBoard(g) : mazeRows(g)}</div></div>
    ${hostBar(`<button class="btn btn-ghost" data-act="end">End game</button><button class="btn btn-ghost" data-act="stopgame">Stop the game ■</button><button class="btn btn-primary" id="mzNext">${over ? 'Finish ▶' : 'Stop the clock ■'}</button>`)}`;
  bind(); $('#mzNext').onclick = () => { if (G.q?.maze) { G.q.maze.until = 0; mazeStepDone(); } };
}

function mazeReveal() {
  const q = question(), g = G.q.maze, R = G.q.results, m = mazeGame(q);
  mzcDrop();
  if (g?.cell && g.game !== 'dome') return mzCellReveal(g, m);
  if (g?.team) {
    stage.innerHTML = `${topBar(`<span class="hpill">${m.icon} ${esc(m.name)}</span>`)}<div class="stage-main mzstage" style="--zc:#5b3df5;--zd:#0d0b2b">${mazeTeamBoard({ ...g, step: 'over' })}<h2>Team table <small>(average points each)</small></h2><div class="mzstand">${mzStandingsHtml()}</div></div>
      ${hostBar(`<button class="btn btn-ghost" data-act="end">End game</button><button class="btn btn-primary" data-act="primary">${g.game === 'pick' ? 'Next ▶' : 'Scores ▶'}</button>`)}`;
    bind(); return;
  }
  const top = Object.entries(R.byPlayer).filter(([p, r]) => G.players[p] && r.points > 0).sort((a, b) => b[1].points - a[1].points);
  const tally = Object.keys(G.players).map((p) => [p, mazeCrystals(p)]).sort((a, b) => b[1] - a[1]);
  stage.innerHTML = `${topBar(`<span class="hpill">${g ? mazeCountText(g) : '💎'}</span>`)}<div class="stage-main"><h1 class="qtext" style="font-size:clamp(1.3rem,2.6vw,2.2rem)">${m.icon} ${esc(m.name)}</h1>
    <div class="textlist">${top.slice(0, 12).map(([p, r]) => `<span class="tl ok">${pem(p)} ${esc(pname(p))} +${r.points}</span>`).join('') || '<span class="tl">No points this time</span>'}</div>
    <h2 class="mt">💎 Crystals so far</h2><div class="textlist">${tally.map(([p, n]) => `<span class="tl">${pem(p)} ${esc(pname(p))} <b>${n}</b></span>`).join('')}</div></div>
    ${hostBar(`<button class="btn btn-ghost" data-act="end">End game</button><button class="btn btn-primary" data-act="primary">${practiceQ() ? (G.qIndex + 1 < G.quiz.questions.length ? 'Next ▶' : 'Final results 🏆') : 'Scores ▶'}</button>`)}`;
  bind();
}
function mazeGrade(q, byPlayer, PL, stats) {
  const g = G.q.maze || { prog: {}, done: {}, pts: {} }, dome = q.game === 'dome';
  for (const pid of new Set([...livePids(), ...Object.keys(g.prog)])) {
    if (!PL[pid]) continue;
    const done = pid in g.done, pts = g.pts[pid] || 0;
    if (g.cell) { const t = mzTeamOf(pid), won = g.win.includes(t), who = esc(pname(g.who[t] || pid)); byPlayer[pid] = { answered: true, correct: won, partial: won ? 1 : 0, points: pts, note: won ? `💎 ${who} got your team a crystal!` : g.freed.includes(g.who[t]) ? `🔓 ${who} was bought out` : `🔒 ${who} was locked in` }; if (won) stats.right++; continue; }
    if (g.team) { const T = MZ_TEAMS[mzTeamOf(pid)]; byPlayer[pid] = { answered: pid in g.prog, correct: done, partial: done ? 1 : 0, points: pts, note: g.game === 'pick' ? `${T.icon} You're in the ${T.name} team` : done ? `💎 ${T.name} won the crystal!` : `${T.icon} ${T.name} didn't get this one` }; if (done) stats.right++; continue; }
    byPlayer[pid] = { answered: pid in g.prog, correct: dome ? pts > 0 : done, partial: done ? 1 : g.prog[pid] || 0, points: pts,
      note: dome ? `💎 ${pts} points in the Crystal Dome` : done ? `💎 Crystal won in ${(g.done[pid] / 1000).toFixed(1)}s!` : g.ch?.failed[pid] === 'lives' ? '🔒 Locked in: out of lives' : g.ch?.failed[pid] === 'out' ? '💔 No lives left' : g.ch ? '🔒 Locked in: out of time' : '🔒 No crystal this time' };
    if (done) stats.right++;
  }
  stats.answered = Object.keys(g.prog).length;
}
const mazeAnswerText = (q) => {
  const g = G.q?.maze; if (!g) return '';
  const name = mazeGame(q).name;
  if (q.game === 'dome') return '💎 The Crystal Dome';
  if (q.game === 'pick') return name;
  if (g.team) return g.win?.length ? `${name}: ${g.win.map((t) => MZ_TEAMS[t].name).join(' and ')} won` : `${name}: nobody won`;
  const n = g.cell ? g.win.length : Object.keys(g.done).length; // in the cell it is one crystal a team
  return `${name}: ${n === 1 ? '1 crystal' : `${n} crystals`} won`;
};
function mazeAnswerDisplay(q, pid) {
  const g = G.q?.maze; if (!g) return '—';
  if (q.game === 'dome') return `${g.pts[pid] || 0} in the Dome`;
  return pid in g.done ? `crystal in ${Math.round(g.done[pid] / 1000)}s` : pid in g.prog ? `locked in at ${Math.round(g.prog[pid] * 100)}%` : '—';
}

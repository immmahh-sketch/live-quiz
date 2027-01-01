/* Let's Quiz host screen: the Crystal Maze TEAM games. The game is on the big screen and every phone is a controller;
 * teams play each other for the crystal. Loaded after maze.js; uses its state (G.q.maze, g.team = true).
 * Teams live in G.mzTeams = { n, of: { pid: 0..n-1 } } for the whole night. Names start mz / MZ. */
const MZ_TEAMS = [{ name: 'Red', icon: '🔴', colour: '#e21b3c' }, { name: 'Blue', icon: '🔵', colour: '#1368ce' }, { name: 'Gold', icon: '🟡', colour: '#d89e00' }, { name: 'Green', icon: '🟢', colour: '#26890c' }];
const MZ_ICONS = ['🐍', '🗿', '🌞', '🐆', '🌽', '🦅'];
const MZ_WIN = 1000;

// ---------------------------------------------------------------- teams
function mzTeams() {
  const n = LQ.clamp(Math.round(+G.quiz.settings.mazeTeams || 2), 2, 4);
  G.mzTeams = G.mzTeams || { n, of: {} };
  return G.mzTeams;
}
/** A player's team; anyone without one (joined late, or never picked) goes to the smallest. */
function mzTeamOf(pid) {
  const T = mzTeams();
  if (!(pid in T.of)) { const size = Array.from({ length: T.n }, (_, i) => Object.entries(T.of).filter(([p, t]) => t === i && G.players[p]).length); T.of[pid] = size.indexOf(Math.min(...size)); }
  return T.of[pid];
}
const mzMembers = (t) => livePids().filter((p) => G.players[p] && mzTeamOf(p) === t);
/** Team table for the screen: each team's average score (so a big team has no advantage) and the team games it has won. */
function mzStandings() {
  if (!G.mzTeams) return [];
  return MZ_TEAMS.slice(0, G.mzTeams.n).map((T, t) => {
    const ps = Object.keys(G.players).filter((p) => G.mzTeams.of[p] === t);
    return { ...T, t, size: ps.length, avg: ps.length ? Math.round(ps.reduce((a, p) => a + G.players[p].score, 0) / ps.length) : 0, wins: G.mzTeams.wins?.[t] || 0 };
  }).sort((a, b) => b.avg - a.avg);
}
const mzStandingsHtml = () => mzStandings().map((s) => `<span class="mzteamchip" style="--tc:${s.colour}">${s.icon} ${s.name} <b>${s.avg}</b>${mzCellMode() ? ` · 💎${mzGems(s.t)}` : s.wins ? ` · 🏆${s.wins}` : ''}</span>`).join('');

/** Under the scoreboard and the final results: the team table, and at the end the winning team. Part of the screen, so it never covers anything. */
function mzShowStandings() {
  const main = $('.stage-main'); if (!main) return;
  main.querySelector('.mzfoot')?.remove();
  const st = mzStandings(), top = st[0]?.avg || 0, winners = st.filter((s) => s.avg === top);
  const el = document.createElement('div'); el.className = 'mzfoot';
  el.innerHTML = `<b>${G.phase === 'final' && top > 0 ? `🏆 ${winners.map((s) => `${s.icon} ${s.name}`).join(' and ')} ${winners.length > 1 ? 'tie' : 'wins'} the team contest` : 'Teams (average points each)'}</b><div class="mzstand">${mzStandingsHtml()}</div>`;
  main.appendChild(el);
}

/** Three padlocks that open as a team gets a third, two thirds and all the way. */
const mzLocks = (p) => [1, 2, 3].map((k) => (p >= k / 3 - 0.001 ? '🔓' : '🔒')).join('');

// ---------------------------------------------------------------- the games
const MZ_GAMES = {
  pick: {
    init() {}, bot(g, b) { if (!(b.pid in g.picked) && chance(0.08)) mazeTeamAnswer(b.pid, { team: Object.keys(g.picked).length % g.n }); },
    input(g, pid, a) { const t = Math.round(+a.team); if (t >= 0 && t < g.n) { mzTeams().of[pid] = t; g.picked[pid] = t; return true; } return false; },
    tick(g) { return livePids().every((p) => !G.players[p] || p in g.picked); },
  },
  order: {
    init(g) {
      const r = LQMaze.rng(g.seed), seqs = [4, 5, 5, 6, 7].map((len) => { const s = []; while (s.length < len) { const i = Math.floor(r() * MZ_ICONS.length); if (s.at(-1) !== i) s.push(i); } return s; });
      g.seqs = seqs; g.st = Array.from({ length: g.n }, () => ({ round: 0, at: 0, oops: 0 }));
      // the six idols are shared out round the team; in a big team two people hold the same one
      g.icons = {}; for (let t = 0; t < g.n; t++) { const m = mzMembers(t); m.forEach((p, k) => { g.icons[p] = m.length >= MZ_ICONS.length ? [k % MZ_ICONS.length] : MZ_ICONS.map((_, i) => i).filter((i) => i % m.length === k); }); }
    },
    input(g, pid, a) {
      const t = mzTeamOf(pid), s = g.st[t], i = Math.round(+a.icon);
      if (!g.icons[pid]) { g.icons[pid] = [0, 1, 2, 3, 4, 5]; }
      if (!g.icons[pid].includes(i) || s.round >= g.seqs.length) return false;
      const seq = g.seqs[s.round];
      if (i === seq[s.at]) { s.at++; s.last = Date.now(); if (s.at >= seq.length) { s.round++; s.at = 0; sound('ding'); } }
      else if (s.at && i === seq[s.at - 1] && Date.now() - s.last < 1200) return false; // a second person pressing the same idol
      else { s.at = 0; s.oops = Date.now(); sound('wrong'); }
      return true;
    },
    progress: (g, t) => { const s = g.st[t]; return (g.seqs.slice(0, s.round).reduce((a, q) => a + q.length, 0) + s.at) / g.seqs.reduce((a, q) => a + q.length, 0); },
    bot(g, b, dt) { const t = mzTeamOf(b.pid), s = g.st[t]; if (s.round < g.seqs.length && g.icons[b.pid]?.includes(g.seqs[s.round][s.at]) && chance(dt * (0.35 + b.skill * 0.4))) mazeTeamAnswer(b.pid, { icon: g.seqs[s.round][s.at] }); },
    view(g) {
      return MZ_TEAMS.slice(0, g.n).map((T, t) => { const s = g.st[t], all = g.seqs.length, seq = g.seqs[Math.min(all - 1, s.round)], bad = Date.now() - s.oops < 900;
        return `<div class="mzlane ${bad ? 'bad' : ''}" style="--tc:${T.colour}"><b class="mzlname">${T.icon} ${T.name}</b><div class="mzseq">${seq.map((i, k) => `<span class="${s.round >= all || k < s.at ? 'got' : k === s.at ? 'next' : ''}">${MZ_ICONS[i]}</span>`).join('')}</div><span class="mzlpct">${s.round >= all ? '🏆' : `Round ${s.round + 1} of ${all}`}</span></div>`; }).join('');
    },
  },
  winch: {
    init(g) { g.st = Array.from({ length: g.n }, () => ({ h: 0 })); },
    input(g, pid, a) {
      const t = mzTeamOf(pid), size = Math.max(1, mzMembers(t).length), good = LQ.clamp(+a.good || 0, 0, 20), bad = LQ.clamp(+a.bad || 0, 0, 20);
      g.st[t].h = LQ.clamp(g.st[t].h + (good * 0.35 - bad * 0.8) / 100 / size, 0, 1);
      return false; // nothing the other phones need to know
    },
    progress: (g, t) => g.st[t].h,
    bot(g, b) { g.bn = g.bn || {}; const now = Date.now(); if (now - (g.bn[b.pid] || 0) < 1000) return; g.bn[b.pid] = now; const go = LQMaze.light(g.seed, (now - g.t0) / 1000); mazeTeamAnswer(b.pid, go ? { good: Math.round(2 + b.skill * 3) } : { bad: chance(0.15 * (1 - b.skill)) ? 2 : 0 }); },
    view(g) {
      const go = LQMaze.light(g.seed, (Date.now() - g.t0) / 1000);
      return `<div class="mzlight ${go ? 'go' : 'stop'}">${go ? '🟢 PULL!' : '✋ HOLD!'}</div><div class="mzwinches">${MZ_TEAMS.slice(0, g.n).map((T, t) => `<div class="mzwinch" style="--tc:${T.colour}"><div class="mzshaft"><i style="height:${g.st[t].h * 100}%"></i><span style="bottom:${g.st[t].h * 82}%">🏰</span></div><b>${T.icon} ${T.name}</b><span>${mzLocks(g.st[t].h)} ${Math.round(g.st[t].h * 100)}%</span></div>`).join('')}</div>`;
    },
  },
  valves: {
    NEED: 45,
    init(g) {
      g.st = Array.from({ length: g.n }, () => ({ p: 35, in: 0 }));
      g.roles = {}; for (let t = 0; t < g.n; t++) { const m = mzMembers(t); m.forEach((p, k) => { g.roles[p] = m.length === 1 ? 'both' : k % 2 ? 'down' : 'up'; }); }
    },
    input(g, pid, a) {
      const t = mzTeamOf(pid), d = +a.d > 0 ? 1 : -1, role = g.roles[pid] || 'both';
      if (role !== 'both' && role !== (d > 0 ? 'up' : 'down')) return false;
      const holders = Math.max(1, mzMembers(t).filter((p) => { const r = g.roles[p] || 'both'; return r === 'both' || r === (d > 0 ? 'up' : 'down'); }).length);
      g.st[t].p = LQ.clamp(g.st[t].p + d * (8 / holders), 0, 100);
      return false;
    },
    // the same pushes and leaks for every team
    tick(g, dt) {
      const s = (Date.now() - g.t0) / 1000, push = Math.sin(s * 0.9 + g.seed % 7) * 9 + Math.sin(s * 0.37 + g.seed % 3) * 7 - 3;
      for (const x of g.st) { x.p = LQ.clamp(x.p + push * dt, 0, 100); if (x.p >= 45 && x.p <= 70) x.in += dt; }
    },
    progress: (g, t) => Math.min(1, g.st[t].in / MZ_GAMES.valves.NEED),
    bot(g, b, dt) { const x = g.st[mzTeamOf(b.pid)], role = g.roles[b.pid] || 'both'; if (!chance(dt * (0.8 + b.skill))) return; if (x.p < 54 && role !== 'down') mazeTeamAnswer(b.pid, { d: 1 }); else if (x.p > 62 && role !== 'up') mazeTeamAnswer(b.pid, { d: -1 }); },
    view(g) {
      return `<div class="mzgauges">${MZ_TEAMS.slice(0, g.n).map((T, t) => { const x = g.st[t], ok = x.p >= 45 && x.p <= 70; return `<div class="mzvalve ${ok ? 'ok' : ''}" style="--tc:${T.colour}"><b>${T.icon} ${T.name} ${mzLocks(MZ_GAMES.valves.progress(g, t))}</b><div class="mzdial"><i class="band"></i><span style="left:${x.p}%"></span></div><div class="mztankbar"><i style="width:${MZ_GAMES.valves.progress(g, t) * 100}%"></i></div><small>💎 ${Math.min(MZ_GAMES.valves.NEED, x.in).toFixed(1)} of ${MZ_GAMES.valves.NEED} seconds in the green</small></div>`; }).join('')}</div>`;
    },
  },
  drone: {
    NEED: 30, FALL: 3.2,
    init(g) {
      const r = LQMaze.rng(g.seed);
      g.drops = Array.from({ length: 150 }, (_, i) => ({ at: i * 0.9, col: Math.floor(r() * 5), bad: r() < 0.28 }));
      g.st = Array.from({ length: g.n }, () => ({ col: 2, got: 0, seen: 0, moved: {} }));
      g.roles = {}; for (let t = 0; t < g.n; t++) { const m = mzMembers(t); m.forEach((p, k) => { g.roles[p] = m.length === 1 ? 'both' : k % 2 ? 'right' : 'left'; }); }
    },
    input(g, pid, a) {
      const t = mzTeamOf(pid), d = +a.d > 0 ? 1 : -1, role = g.roles[pid] || 'both', x = g.st[t], now = Date.now();
      if (role !== 'both' && role !== (d > 0 ? 'right' : 'left')) return false;
      if (now - (x.moved[d] || 0) < 350) return false; // several people shouting the same thing move it once
      x.moved[d] = now; x.col = LQ.clamp(x.col + d, 0, 4);
      return false;
    },
    tick(g) {
      const s = (Date.now() - g.t0) / 1000, F = MZ_GAMES.drone.FALL;
      for (const x of g.st) while (x.seen < g.drops.length && g.drops[x.seen].at + F <= s) { const d = g.drops[x.seen++]; if (d.col !== x.col) continue; if (d.bad) { x.got = Math.max(0, x.got - 2); x.hit = Date.now(); } else { x.got++; } }
    },
    progress: (g, t) => Math.min(1, g.st[t].got / MZ_GAMES.drone.NEED),
    bot(g, b, dt) {
      const t = mzTeamOf(b.pid), x = g.st[t], next = g.drops[x.seen]; if (!next || !chance(dt * (0.5 + b.skill))) return;
      const want = next.bad ? (next.col === x.col ? (x.col < 4 ? x.col + 1 : x.col - 1) : x.col) : next.col;
      if (want !== x.col) mazeTeamAnswer(b.pid, { d: Math.sign(want - x.col) });
    },
    view(g) {
      const s = (Date.now() - g.t0) / 1000, F = MZ_GAMES.drone.FALL;
      return `<div class="mzskies">${MZ_TEAMS.slice(0, g.n).map((T, t) => { const x = g.st[t], live = g.drops.slice(x.seen).filter((d) => d.at <= s);
        return `<div class="mzsky ${Date.now() - (x.hit || 0) < 500 ? 'bad' : ''}" style="--tc:${T.colour}"><b>${T.icon} ${T.name} · 💎 ${x.got} of ${MZ_GAMES.drone.NEED} ${mzLocks(x.got / MZ_GAMES.drone.NEED)}</b><div class="mzair">${live.map((d) => `<span style="left:${d.col * 20 + 10}%;top:${((s - d.at) / F) * 86}%">${d.bad ? '💣' : '💎'}</span>`).join('')}<i style="left:${x.col * 20 + 10}%">🛸</i></div></div>`; }).join('')}</div>`;
    },
  },
};

// ---------------------------------------------------------------- running one (called from maze.js)
function mazeTeamStart(q) {
  const pick = q.game === 'pick', n = mzTeams().n, total = (+q.time || mazeGame(q).secs) * 1000;
  if (!pick) for (const pid of livePids()) mzTeamOf(pid);
  const g = G.q.maze = { game: q.game, team: true, n, step: 'play', until: 0, total: 0, seed: 1 + Math.floor(Math.random() * 1e9), prog: {}, done: {}, pts: {}, secs: {}, picked: {}, t0: Date.now(), last: Date.now(), win: [] };
  MZ_GAMES[g.game].init(g);
  stepTo(g, 'play', total + (pick ? 0 : 400)); sound('go');
  persist(); mazeRender(); broadcastState();
}
function mazeTeamAnswer(pid, a) {
  const g = G.q?.maze; if (!g?.team || g.step !== 'play' || !a || !G.players[pid] || G.paused) return;
  const changed = MZ_GAMES[g.game].input(g, pid, a);
  g.prog[pid] = 1;
  if (g.game === 'pick') { mazePaint(); persist(); broadcastState(); return; }
  if (changed) { mazePaint(); broadcastState(); }
}
/** Ten times a second, from the host's game tick. */
function mazeTeamTick(now) {
  const g = G.q.maze, M = MZ_GAMES[g.game]; if (g.step !== 'play') return;
  const dt = Math.min(0.3, (now - g.last) / 1000); g.last = now;
  for (const b of G.bots || []) { if (G.players[b.pid]) M.bot(g, b, dt); if (G.q?.maze !== g || g.step !== 'play') return; }
  const full = M.tick?.(g, dt);
  if (g.game === 'pick') { if (full && livePids().length) mazeOver(); return; }
  mazePaint();
  if (Array.from({ length: g.n }, (_, t) => M.progress(g, t)).some((p) => p >= 1)) return mazeOver();
  if (now - (g.sent || 0) > 2000) { g.sent = now; persist(); broadcastState(); } // phones show how their team is doing
}
/** The result: the furthest team wins (a dead heat shares it). Everyone in it gets a crystal. */
function mazeTeamFinish(g) {
  if (g.scored) return; g.scored = true;
  if (g.game === 'pick') {
    for (const pid of livePids()) mzTeamOf(pid);
    // a team nobody chose takes one from the biggest
    for (let t = 0; t < g.n; t++) if (!mzMembers(t).length) { const big = Array.from({ length: g.n }, (_, i) => mzMembers(i)).sort((a, b) => b.length - a.length)[0]; if (big.length > 1) mzTeams().of[big.at(-1)] = t; }
    return;
  }
  const M = MZ_GAMES[g.game], prog = Array.from({ length: g.n }, (_, t) => (mzMembers(t).length ? M.progress(g, t) : 0)), best = Math.max(...prog);
  g.win = best > 0 ? prog.map((p, t) => (p >= best - 0.001 ? t : -1)).filter((t) => t >= 0) : [];
  if (mzCellMode()) for (const t of g.win) mzGemAdd(t, 1);
  G.mzTeams.wins = G.mzTeams.wins || {}; for (const t of g.win) G.mzTeams.wins[t] = (G.mzTeams.wins[t] || 0) + 1;
  for (const pid of livePids()) {
    if (!G.players[pid]) continue;
    const t = mzTeamOf(pid), won = g.win.includes(t);
    g.prog[pid] = prog[t]; g.pts[pid] = won ? MZ_WIN : Math.round(prog[t] * 400 / 10) * 10;
    if (won) { g.done[pid] = Date.now() - g.t0; G.crystals = G.crystals || {}; (G.crystals[pid] = G.crystals[pid] || {})[question().id] = 1; }
  }
}

// ---------------------------------------------------------------- the big screen and the phones
function mazeTeamBoard(g) {
  if (g.game === 'pick' || g.step === 'over') {
    const banner = g.game === 'pick' ? '' : `<div class="mzwinner">${g.win.length ? g.win.map((t) => `${MZ_TEAMS[t].icon} ${MZ_TEAMS[t].name}`).join(' and ') + ` win${g.win.length > 1 ? '' : 's'} the crystal!` : 'No crystal this time'}</div>`;
    return `${banner}<div class="mzrosters">${MZ_TEAMS.slice(0, g.n).map((T, t) => `<div class="mzroster ${g.win.includes(t) ? 'won' : ''}" style="--tc:${T.colour}"><b>${T.icon} ${T.name}</b>${mzMembers(t).map((p) => `<span>${pem(p)} ${esc(pname(p))}</span>`).join('') || '<small>waiting…</small>'}</div>`).join('')}</div>`;
  }
  return MZ_GAMES[g.game].view(g);
}
const mazeTeamCount = (g) => g.game === 'pick' ? `${Object.keys(g.picked).length} of ${livePids().length} picked` : g.step === 'over' ? '💎 Result' : '💎 One crystal up for grabs';
/** What the phones need to be controllers. */
function mazeTeamState(s, g) {
  const M = MZ_GAMES[g.game];
  Object.assign(s.maze, { team: true, n: g.n, of: G.mzTeams.of, win: g.win, elapsedMs: Math.max(0, (G.paused ? G.pausedAt : Date.now()) - g.t0) });
  if (g.game !== 'pick') s.maze.tp = Array.from({ length: g.n }, (_, t) => Math.round(M.progress(g, t) * 100));
  if (g.game === 'order') { s.maze.icons = g.icons; s.maze.seq = g.st.map((x) => ({ ids: g.seqs[Math.min(g.seqs.length - 1, x.round)], at: x.round >= g.seqs.length ? 99 : x.at, done: x.round >= g.seqs.length })); }
  if (g.roles) s.maze.roles = g.roles;
}

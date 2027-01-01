/* Let's Quiz player phone: the Crystal Maze game on screen (games in assets/maze-games.js, host side in assets/maze.js).
 * The game's own element is kept between redraws, so a state update never restarts an attempt half way through. */
let mazeLive = null; // { key, node, handle }
let mazeSentAt = 0;
function mazeDrop() { if (mazeLive) { mazeLive.handle?.destroy(); mazeLive = null; } window.mzpCellDrop?.(); }
const mazeKey = (s) => { const g = s.maze, me = P.pid; return ['maze', g.step, g.done.includes(me), g.team || g.cell ? g.of?.[me] ?? '' : '', g.cell ? mzpCellKey(g) + g.done.includes(g.who?.[g.of?.[me]]) : ''].join('|'); };
function mazeSend(s, answer) { send('answer', { pid: P.pid, qId: s.q.id, answer }); }

/** Draws the maze question into #app (top = the usual name and score bar). */
function mazePhone(s, top) {
  if (s.maze.team) return mazeTeamPhone(s, top);
  if (s.maze.cell) return mzpCellPhone(s, top);
  const g = s.maze, m = LQMaze.GAMES[g.game], me = P.pid, done = g.done.includes(me), mine = g.crystals?.[me] || 0, dome = g.game === 'dome';
  app.className = 'app';
  const head = `<div class="mzphead"><b>${m.icon} ${esc(m.name)}</b><span>💎 ${mine}</span></div>`;
  if (dome && g.locked?.includes(me)) { mazeDrop(); app.innerHTML = top + head + '<div class="state"><div class="em">🔒</div><h2>You’re locked in</h2><p class="muted">No Dome for you. Cheer your team on!</p></div>'; return; }
  if (g.step === 'over' || done) {
    mazeDrop();
    const pts = g.pts?.[me] || 0;
    app.innerHTML = top + head + `<div class="state"><div class="em">${dome ? '💎' : done ? '💎' : '🔒'}</div><h2>${dome ? `${pts} points` : done ? 'Crystal won!' : 'Locked in!'}</h2><p class="muted">${dome ? 'You are out of the Dome.' : done ? `+${pts} points · watch the big screen` : 'No crystal this time.'}</p></div>`;
    return;
  }
  app.innerHTML = top + head + (dome ? '' : '<div class="ptimer" id="gtimer"><i></i></div>') + '<div id="mzhost"></div>';
  const host = $('#mzhost'), key = s.q.id + ':' + g.seed;
  if (mazeLive?.key === key) { host.appendChild(mazeLive.node); return; }
  mazeDrop();
  const node = document.createElement('div'); node.className = 'mzgame'; host.appendChild(node);
  const report = (answer, now) => { if (!now && Date.now() - mazeSentAt < 700) return; mazeSentAt = Date.now(); mazeSend(s, answer); };
  // after a reload, carry on from the lock already reached
  const locks = m.locks || 1, start = Math.floor((g.prog?.[me] || 0) * locks + 0.001);
  const seed = g.seed, opts = dome
    ? { seed: seed + me.length, secs: g.secs?.[me] || LQMaze.DOME_BASE + LQMaze.DOME_PER * mine, onScore: (score) => report({ score }), onDone: (score) => report({ score, done: true }, true) }
    : { seed, start, onProgress: (p) => { if (p < 1) report({ p }, Math.abs(p * locks - Math.round(p * locks)) < 1e-6); }, onDone: () => report({ done: true }, true) };
  mazeLive = { key, node, handle: m.mount(node, opts) };
}
/** Between redraws: the pause cover, and a team controller's changing parts. */
function mazeSync(s) {
  if (!mazeLive) return;
  mazeLive.node.classList.toggle('paused', !!s.paused);
  mazeLive.update?.(s);
}

// ---------------------------------------------------------------- team games: the phone is a controller
const MZP_TEAMS = [['Red', '🔴', '#e21b3c'], ['Blue', '🔵', '#1368ce'], ['Gold', '🟡', '#d89e00'], ['Green', '🟢', '#26890c']];
const MZP_ICONS = ['🐍', '🗿', '🌞', '🐆', '🌽', '🦅'];
function mazeTeamPhone(s, top) {
  const g = s.maze, m = LQMaze.GAMES[g.game], me = P.pid, t = g.of?.[me], T = MZP_TEAMS[t];
  app.className = 'app';
  const head = `<div class="mzphead"><b>${m.icon} ${esc(m.name)}</b><span>${T ? `${T[1]} ${T[0]} · ` : ''}💎 ${g.crystals?.[me] || 0}</span></div>`;
  if (g.game === 'pick') {
    mazeDrop();
    app.innerHTML = top + head + `<div class="state" style="width:100%"><h2>${T ? `You're ${T[0]}!` : 'Pick your team'}</h2><div class="mzpicks">${MZP_TEAMS.slice(0, g.n).map(([name, icon, col], i) => `<button class="mzpick ${i === t ? 'on' : ''}" style="--tc:${col}" data-t="${i}">${icon} ${name}<small>${Object.values(g.of || {}).filter((v) => v === i).length} in</small></button>`).join('')}</div><p class="muted">${g.step === 'over' ? 'Teams are set.' : 'Sit with your team if you can, and tap your colour.'}</p></div>`;
    if (g.step !== 'over') app.querySelectorAll('[data-t]').forEach((b) => b.onclick = () => mazeSend(s, { team: +b.dataset.t }));
    return;
  }
  if (g.step === 'over') {
    mazeDrop();
    const won = g.win.includes(t);
    app.innerHTML = top + head + `<div class="state"><div class="em">${won ? '💎' : '🔒'}</div><h2>${won ? 'Your team won the crystal!' : g.win.length ? `${g.win.map((w) => MZP_TEAMS[w][0]).join(' and ')} got it` : 'Nobody got it'}</h2><p class="muted">${g.pts?.[me] ? `+${g.pts[me]} points` : 'Watch the big screen'}</p></div>`;
    return;
  }
  app.innerHTML = top + head + '<div class="ptimer" id="gtimer"><i></i></div><div id="mzhost"></div>';
  const host = $('#mzhost'), key = s.q.id + ':' + g.seed + ':' + (t ?? '');
  if (mazeLive?.key === key) { host.appendChild(mazeLive.node); return; }
  mazeDrop();
  const node = document.createElement('div'); node.className = 'mzgame mzctl'; node.style.setProperty('--tc', T?.[2] || '#5b3df5'); host.appendChild(node);
  const mine = `<div class="mzmine"><span>${T ? `${T[1]} Your team` : 'Your team'}</span><div class="mztankbar"><i></i></div><b>0%</b></div>`;
  const showMine = (st) => { const p = st.maze.tp?.[t] || 0, bar = node.querySelector('.mzmine i'); if (bar) { bar.style.width = p + '%'; node.querySelector('.mzmine b').textContent = p + '%'; } };
  let timer = null, update = showMine;
  const tap = (sel, fn) => node.querySelectorAll(sel).forEach((b) => b.onpointerdown = (e) => { e.preventDefault(); b.classList.add('hit'); setTimeout(() => b.classList.remove('hit'), 120); try { navigator.vibrate?.(15); } catch {} fn(b); });
  if (g.game === 'order') {
    const icons = g.icons?.[me] || [0, 1, 2, 3, 4, 5];
    node.innerHTML = `<p class="mzhint">Tap your idol when it is next. Shout for your team-mates!</p><div class="mzseq big"></div><div class="mzidols">${icons.map((i) => `<button class="mzidol" data-i="${i}">${MZP_ICONS[i]}</button>`).join('')}</div>${mine}`;
    tap('[data-i]', (b) => mazeSend(s, { icon: +b.dataset.i }));
    update = (st) => { showMine(st); const q = st.maze.seq?.[t], el = node.querySelector('.mzseq'); if (q && el) el.innerHTML = q.done ? '<span class="got">🏆</span>' : q.ids.map((i, k) => `<span class="${k < q.at ? 'got' : k === q.at ? 'next' : ''}">${MZP_ICONS[i]}</span>`).join(''); };
  } else if (g.game === 'winch') {
    node.innerHTML = `<p class="mzhint">Tap fast on green. Stop on red!</p><button class="mzbig mzpull">PULL</button>${mine}`;
    const btn = node.querySelector('.mzpull');
    let t0 = Date.now() - (g.elapsedMs || 0), good = 0, bad = 0, ticks = 0;
    const go = () => LQMaze.light(g.seed, (Date.now() - t0) / 1000);
    tap('.mzpull', () => { if (go()) good++; else bad++; });
    // the taps are counted on the phone, against the same lights as the screen, and sent once a second
    timer = setInterval(() => { const on = go(); btn.classList.toggle('red', !on); btn.textContent = on ? 'PULL' : 'HOLD!'; if (++ticks % 10 === 0 && (good || bad)) { mazeSend(s, { good, bad }); good = 0; bad = 0; } }, 100);
    update = (st) => { showMine(st); const real = Date.now() - (st.maze.elapsedMs || 0); if (Math.abs(real - t0) > 700) t0 = real; };
  } else if (g.game === 'valves' || g.game === 'drone') {
    const role = g.roles?.[me] || 'both', drone = g.game === 'drone';
    const btns = drone ? [['left', -1, '◀ LEFT'], ['right', 1, 'RIGHT ▶']] : [['up', 1, '▲ PUMP'], ['down', -1, '▼ VENT']];
    node.innerHTML = `<p class="mzhint">${drone ? 'Steer your team’s drone: watch the big screen and shout!' : 'Keep your team’s needle in the green: watch the big screen and shout!'}</p>${btns.filter(([r]) => role === 'both' || role === r).map(([, d, label]) => `<button class="mzbig" data-d="${d}">${label}</button>`).join('')}${mine}`;
    let last = 0;
    tap('[data-d]', (b) => { if (Date.now() - last < 200) return; last = Date.now(); mazeSend(s, { d: +b.dataset.d }); });
  }
  mazeLive = { key, node, update, handle: { destroy: () => clearInterval(timer) } };
  update(s);
}

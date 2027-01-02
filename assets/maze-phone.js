/* Let's Quiz player phone: the Crystal Maze game on screen (games in assets/maze-games.js, host side in assets/maze.js).
 * The game's own element is kept between redraws, so a state update never restarts an attempt half way through. */
let mazeLive = null; // { key, node, handle }
let mazeSentAt = 0;
function mazeDrop() { if (mazeLive) { mazeLive.handle?.destroy(); mazeLive = null; } window.mzpCellDrop?.(); }
const mazeKey = (s) => { const g = s.maze, me = P.pid; return ['maze', g.step, g.done.includes(me), g.ch ? g.ch.failed?.[me] || (g.ch.ago?.[me] !== undefined) : '', g.ch && g.step === 'over' ? g.pts?.[me] : '', g.team || g.cell ? g.of?.[me] ?? '' : '', g.cell ? mzpCellKey(g) + g.done.includes(g.who?.[g.of?.[me]]) : ''].join('|'); };
function mazeSend(s, answer) { send('answer', { pid: P.pid, qId: s.q.id, answer }); }

/** Draws the maze question into #app (top = the usual name and score bar). */
function mazePhone(s, top) {
  if (s.maze.team) return mazeTeamPhone(s, top);
  if (s.maze.cell) return mzpCellPhone(s, top);
  if (s.maze.ch) return mazeChallengePhone(s, top);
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

// ---------------------------------------------------------------- warm-up "challenge" games: ready screen, clock, lives, lock-in
let mzMine = null; // this phone's go: { key, qIndex, lives, ms, p, over, holding, shown, top }
let mzAC = null;
function mzSound(kind) {
  try {
    mzAC = mzAC || new (window.AudioContext || window.webkitAudioContext)(); mzAC.resume();
    const t = mzAC.currentTime, tone = (f, at, len, type = 'sine', vol = 0.16) => { const o = mzAC.createOscillator(), a = mzAC.createGain(); o.type = type; o.frequency.value = f; a.gain.setValueAtTime(vol, t + at); a.gain.exponentialRampToValueAtTime(0.001, t + at + len); o.connect(a).connect(mzAC.destination); o.start(t + at); o.stop(t + at + len); };
    if (kind === 'go') { tone(330, 0, 0.12, 'square', 0.07); tone(660, 0.12, 0.22, 'square', 0.07); }
    else if (kind === 'tick') tone(1100, 0, 0.06, 'square', 0.06);
    else if (kind === 'miss') { tone(170, 0, 0.3, 'sawtooth'); tone(115, 0.12, 0.3, 'sawtooth'); }
    else if (kind === 'won') [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.11, 0.32, 'triangle'));
    else if (kind === 'lock') { tone(95, 0, 0.6, 'sawtooth', 0.25); tone(62, 0.18, 0.7, 'square', 0.18); }
  } catch {}
}
const mzZone = (m) => LQMaze.ZONES[m.zone] || { colour: '#8d7bff', dark: '#0d0b2b', name: 'The Crystal Dome' };
const mzRackHtml = (rack, at) => `<div class="mzrack">${rack.map((v, i) => `<i class="${v === 0 || v === 2 ? 'lost' : ''} ${i === at ? 'now' : ''}">${v === 1 ? '💎' : v === 2 ? '❤️' : v === 0 ? '✖' : '◇'}</i>`).join('')}</div>`;
const mzHearts = (n, of) => '❤️'.repeat(Math.max(0, n)) + '🖤'.repeat(Math.max(0, of - n));

function mazeChallengePhone(s, top) {
  const g = s.maze, ch = g.ch, m = LQMaze.GAMES[g.game], z = mzZone(m), me = P.pid, dome = g.game === 'dome', key = s.q.id + ':' + g.seed;
  app.className = 'app';
  const mine = mzMine?.key === key ? mzMine : null;
  if (mine) { mine.top = top; mine.qIndex = s.qIndex; }
  // the slam or the sparkle gets its moment before the result screen takes over
  if (mine?.holding && mazeLive?.key === key) { app.innerHTML = top + '<div id="mzhost"></div>'; $('#mzhost').appendChild(mazeLive.node); return; }
  const ended = mine?.over || (g.done.includes(me) ? (dome ? 'dome' : 'won') : ch.failed?.[me] || (g.step === 'over' ? (dome ? 'dome' : 'time') : null));
  if (ended) { mazeDrop(); return mzResult(s, top, ended); }
  if (mazeLive?.key === key) { app.innerHTML = top + '<div id="mzhost"></div>'; $('#mzhost').appendChild(mazeLive.node); return; }
  mazeDrop();
  const pool = ch.pool?.[me] ?? ch.lives, gems = g.crystals?.[me] || 0;
  if (ch.ago?.[me] !== undefined) return mzPlay(s, top, ch.ago[me], ch.left?.[me]); // a reload: carry on, the clock has not stopped
  const rack = ch.rack?.[me] || [], secs = dome ? g.secs?.[me] || ch.secs : ch.secs, won = rack.filter((v) => v === 1).length;
  app.innerHTML = top + `<div class="mzready" style="--zc:${z.colour};--zd:${z.dark}">
    <div class="mzzonename">${esc(z.name)}${m.kind ? ` · ${esc(m.kind)} game` : ''}</div><div class="mzbigicon">${m.icon}</div><h2>${esc(m.name)}</h2>
    ${dome ? `<p>${won ? `${won} crystal${won === 1 ? '' : 's'} × ${ch.per}s, plus ${ch.base}s for turning up` : `No crystals: just the ${ch.base} seconds everyone gets`}</p>${mzRackHtml(rack, -1)}<div class="mzdometime">${secs}<small>seconds</small></div><p>Tap the gold: +50. Silver takes 50 off.</p>`
    : `<p>${esc(m.how)}</p><div class="mzstats"><span>⏱ ${secs} seconds</span><span>${mzHearts(pool, ch.lives)}</span><span>💎 = +${ch.per}s in the Dome</span></div>${mzRackHtml(rack, ch.at)}${pool > 0 ? '' : `<p class="mznolives">${gems ? `No lives left. Trade one of your ${gems} 💎 for a life, or sit this one out.` : 'No lives left, and no crystal to trade. Sit tight: the Dome is still to come.'}</p>`}`}
    ${dome || pool > 0 ? `<button class="btn btn-primary btn-lg btn-block" id="mzEnter" ${s.paused ? 'disabled' : ''}>${dome ? 'Enter the Dome 💎' : 'Step into the cell 🚪'}</button>` : `${gems ? `<button class="btn btn-primary btn-lg btn-block" id="mzEnter" ${s.paused ? 'disabled' : ''}>Trade 💎 for ❤️ and step in</button>` : ''}<button class="btn btn-lg btn-block" id="mzSit">Sit this one out</button>`}
    <p class="mzsmall">${dome ? 'The clock starts when you press.' : `Your ${ch.lives} lives have to last the whole game.`}</p></div>`;
  $('#mzEnter')?.addEventListener('click', () => {
    mzSound('go'); const buy = !dome && pool <= 0;
    if (buy) mazeSend(s, { trade: true });
    mazeSend(s, { enter: true }); mzPlay(s, top, 0, dome ? undefined : buy ? 1 : pool, buy ? gems - 1 : gems);
  });
  $('#mzSit')?.addEventListener('click', (e) => { e.target.disabled = true; mazeSend(s, { out: true }); });
}

function mzPlay(s, top, ago, livesLeft, gems) {
  const g = s.maze, ch = g.ch, m = LQMaze.GAMES[g.game], me = P.pid, dome = g.game === 'dome', key = s.q.id + ':' + g.seed;
  const limit = (dome ? g.secs?.[me] || ch.secs : ch.secs) * 1000;
  app.innerHTML = top + '<div id="mzhost"></div>';
  const node = document.createElement('div'); node.className = 'mzgame mzch'; $('#mzhost').appendChild(node);
  node.innerHTML = (dome ? '' : `<div class="mzphead"><b>${m.icon} ${esc(m.name)}</b></div><div class="mzhud"><span class="mzhearts"></span><div class="mzclock"><i></i></div><b class="mzsecs"></b></div>`) + '<div class="mzplay"></div><div class="mzflash"></div>';
  const mine = mzMine = { key, qIndex: s.qIndex, lives: livesLeft ?? ch.pool?.[me] ?? ch.lives, gems: gems ?? g.crystals?.[me] ?? 0, asking: false, ms: Math.max(0, limit - ago), p: g.prog?.[me] || 0, over: null, holding: false, shown: false, top };
  const play = node.querySelector('.mzplay'), flash = node.querySelector('.mzflash');
  let handle = null, timer = null, deciding = null, last = Date.now(), tickAt = 0, sent = 0;
  const paint = () => {
    if (dome) return;
    node.querySelector('.mzhearts').textContent = mzHearts(mine.lives, ch.lives);
    node.querySelector('.mzsecs').textContent = Math.ceil(mine.ms / 1000);
    node.querySelector('.mzclock i').style.width = (mine.ms / limit * 100) + '%';
    node.classList.toggle('mzurgent', mine.ms < 10000);
  };
  const finish = (why) => {
    if (mine.over) return;
    mine.over = why; mine.holding = true; clearInterval(timer);
    if (why === 'won') { mazeSend(s, { done: true, lives: mine.lives }); mzSound('won'); }
    else { mazeSend(s, { fail: why, p: mine.p, lives: mine.lives }); mzSound('lock'); }
    try { navigator.vibrate?.(why === 'won' ? [60, 40, 60, 40, 180] : [300, 80, 300]); } catch {}
    handle?.destroy(); node.classList.add('ended');
    node.insertAdjacentHTML('beforeend', why === 'won' ? '<div class="mzverdict gem"><span><em>💎</em>Crystal!</span></div>' : `<div class="mzverdict lock"><span>🔒 Locked in!<br><small>${why === 'lives' ? 'Out of lives' : 'Out of time'}</small></span></div>`);
    setTimeout(() => { mine.holding = false; if (P.state?.qIndex === mine.qIndex && P.state?.phase === 'question' && P.state.maze) { mazeDrop(); mzResult(P.state, mine.top, why); } }, 2200);
  };
  // the last life has gone: a crystal buys another, and everything stands still while they choose
  const offer = () => {
    if (mine.over || mine.asking) return;
    mine.asking = true; node.classList.add('held');
    node.insertAdjacentHTML('beforeend', `<div class="mztrade"><div><em>💔</em><h3>Out of lives!</h3><p>Trade a crystal for one more life and carry on? You have ${mine.gems} 💎</p><button class="btn btn-primary btn-lg btn-block" id="mzTrade">Trade 💎 for ❤️</button><button class="btn btn-block" id="mzGive">Give up this game</button><small></small></div></div>`);
    const box = node.querySelector('.mztrade'); let secs = 10;
    const close = () => { clearInterval(deciding); box.remove(); node.classList.remove('held'); mine.asking = false; last = Date.now(); };
    const tell = () => { box.querySelector('small').textContent = `${secs} seconds to decide`; };
    deciding = setInterval(() => { secs--; tell(); if (secs <= 0) { close(); finish('lives'); } }, 1000); tell();
    box.querySelector('#mzTrade').onclick = () => { close(); mine.gems--; mine.lives = 1; mazeSend(s, { trade: true }); mzSound('go'); paint(); };
    box.querySelector('#mzGive').onclick = () => { close(); finish('lives'); };
  };
  if (dome) {
    handle = m.mount(play, { seed: g.seed + me.length, secs: Math.max(1, Math.round(mine.ms / 1000)), onScore: (score) => { if (Date.now() - sent < 700) return; sent = Date.now(); mazeSend(s, { score }); },
      onDone: (score) => { if (mine.over) return; mine.over = 'dome'; mine.pts = score; mazeSend(s, { score, done: true }); mzSound('won'); mine.holding = true; setTimeout(() => { mine.holding = false; if (P.state?.qIndex === mine.qIndex && P.state.maze) { mazeDrop(); mzResult(P.state, mine.top, 'dome'); } }, 2000); } });
  } else {
    handle = m.mount(play, {
      seed: g.seed, start: Math.floor(mine.p * (m.locks || 1) + 0.001),
      onProgress: (p) => { if (mine.over || p >= 1) return; mine.p = p; if (Date.now() - sent < 700) return; sent = Date.now(); mazeSend(s, { p, lives: mine.lives }); },
      onMiss: () => {
        if (mine.over || mine.asking || mine.lives <= 0) return;
        mine.lives--; mzSound('miss'); flash.classList.remove('on'); void flash.offsetWidth; flash.classList.add('on'); paint(); mazeSend(s, { p: mine.p, lives: mine.lives });
        if (mine.lives <= 0) setTimeout(() => (mine.gems > 0 ? offer() : finish('lives')), 60); // after the game has finished its own move
      },
      onDone: () => finish('won'),
    });
    timer = setInterval(() => {
      const now = Date.now(); if (!node.classList.contains('paused') && !mine.asking) mine.ms = Math.max(0, mine.ms - (now - last)); last = now; paint();
      const left = Math.ceil(mine.ms / 1000); if (left <= 10 && left > 0 && left !== tickAt) { tickAt = left; mzSound('tick'); }
      if (mine.ms <= 0) finish('time');
    }, 100);
  }
  paint();
  mazeLive = { key, node, handle: { destroy: () => { clearInterval(timer); clearInterval(deciding); handle?.destroy(); } } };
}

function mzResult(s, top, why) {
  const g = s.maze, ch = g.ch, m = LQMaze.GAMES[g.game], z = mzZone(m), me = P.pid, dome = g.game === 'dome';
  const rack = (ch.rack?.[me] || []).slice(); if (!dome && ch.at >= 0) rack[ch.at] = why === 'won' ? 1 : 0;
  const won = rack.filter((v) => v === 1).length, pts = g.pts?.[me] || (mzMine?.qIndex === s.qIndex ? mzMine.pts : 0) || 0, left = rack.filter((v) => v === null).length;
  if (mzMine?.qIndex === s.qIndex) mzMine.shown = true;
  app.className = 'app';
  app.innerHTML = top + `<div class="mzready" style="--zc:${z.colour};--zd:${z.dark}">
    ${dome ? `<div class="mzbigicon">💎</div><h2>${pts} points</h2><p>from the Crystal Dome</p>`
    : why === 'won' ? `<div class="mzbigicon">💎</div><h2>Crystal won!</h2><p>+${ch.per} seconds in the Dome${pts ? ` · +${pts} points` : ''}</p>`
    : why === 'out' ? `<div class="mzbigicon">💔</div><h2>No lives left</h2><p>You sat this one out.</p>`
    : `<div class="mzbigicon">🔒</div><h2>Locked in!</h2><p>${why === 'lives' ? 'You ran out of lives.' : 'You ran out of time.'} No crystal from this one.</p>`}
    ${mzRackHtml(rack, dome ? -1 : ch.at)}
    ${dome ? '' : `<div class="mzdometime">${ch.base + ch.per * won}<small>seconds in the Dome so far</small></div>`}
    ${g.step === 'over' ? `<button class="btn btn-primary btn-lg btn-block" data-ctrl="next">${dome ? 'See the scores 🏆' : left ? 'Next ▶' : 'To the Dome ▶'}</button>` : '<p class="mzsmall">Waiting for the others…</p>'}</div>`;
}
/** The result stays up while the host marks the game and moves on. */
const mazeHold = (s) => !!mzMine?.shown && s.qIndex === mzMine.qIndex && (s.phase === 'grading' || s.phase === 'reveal');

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

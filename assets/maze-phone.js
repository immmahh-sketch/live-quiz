/* Let's Quiz player phone: the Crystal Maze game on screen (games in assets/maze-games.js, host side in assets/maze.js).
 * The game's own element is kept between redraws, so a state update never restarts an attempt half way through. */
let mazeLive = null; // { key, node, handle }
let mazeSentAt = 0;
function mazeDrop() { if (mazeLive) { mazeLive.handle?.destroy(); mazeLive = null; } }
const mazeKey = (s) => { const g = s.maze, me = P.pid; return ['maze', g.step, g.done.includes(me)].join('|'); };
function mazeSend(s, answer) { send('answer', { pid: P.pid, qId: s.q.id, answer }); }

/** Draws the maze question into #app (top = the usual name and score bar). */
function mazePhone(s, top) {
  const g = s.maze, m = LQMaze.GAMES[g.game], me = P.pid, done = g.done.includes(me), mine = g.crystals?.[me] || 0, dome = g.game === 'dome';
  app.className = 'app';
  const head = `<div class="mzphead"><b>${m.icon} ${esc(m.name)}</b><span>💎 ${mine}</span></div>`;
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
  const seed = g.seed, opts = dome
    ? { seed: seed + me.length, secs: g.secs?.[me] || LQMaze.DOME_BASE + LQMaze.DOME_PER * mine, onScore: (score) => report({ score }), onDone: (score) => report({ score, done: true }, true) }
    : { seed, onProgress: (p) => { if (p < 1) report({ p }); }, onDone: () => report({ done: true }, true) };
  mazeLive = { key, node, handle: m.mount(node, opts) };
}
/** Between redraws: the pause cover. */
function mazeSync(s) {
  if (!mazeLive) return;
  mazeLive.node.classList.toggle('paused', !!s.paused);
}

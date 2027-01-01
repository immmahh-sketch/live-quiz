/* Let's Quiz player phone: Crystal Maze "into the cell" (host side in assets/maze-cell.js). One phone per team plays;
 * the rest of the team watch it live, tap to point, react, and vote on buying a locked-in team-mate out.
 * Loaded after maze-phone.js; uses its mazeLive / mazeDrop. Names start mzp / mzP. */
const MZP_EMOJI = ['👏', '🔥', '😱', '😂', '🙈', '💎'];
const MZPC = { ch: null, topic: '', screen: null, timer: null, last: '', reacted: 0, pointed: 0 };

/** Everything about the cell that should redraw a phone. */
const mzpCellKey = (g) => [g.who?.[g.of?.[P.pid]] || '', g.locked?.includes(P.pid) ? 'L' : '', g.eligible?.[g.of?.[P.pid]]?.includes(P.pid) ? 'e' : '', g.votes?.[P.pid] || '', (g.buy || []).join(), (g.freed || []).join(), (g.gems || []).join()].join(',');

function mzpChannel(code, t) {
  const topic = `quiz-${code}-cell${t}`;
  if (MZPC.topic === topic && MZPC.ch) return MZPC.ch;
  mzpCellDrop();
  MZPC.topic = topic;
  const ch = MZPC.ch = sb.channel(topic, { config: { broadcast: { self: false } } });
  ch.on('broadcast', { event: 'f' }, ({ payload }) => {
    const s = P.state, g = s?.maze;
    if (g?.cell && payload?.pid === g.who?.[g.of?.[P.pid]] && payload.qid === s.q.id) MZPC.screen?.show(payload.frame);
  });
  // a team-mate pointing at my screen
  ch.on('broadcast', { event: 'p' }, ({ payload }) => {
    const g = P.state?.maze; if (!g?.cell || !mazeLive) return;
    if (g.who?.[g.of?.[P.pid]] !== P.pid) return MZM.ping(MZPC.screen?.box.querySelector('.mzpings'), payload?.x, payload?.y);
    let layer = mazeLive.node.querySelector(':scope > .mzpings.own');
    if (!layer) { layer = document.createElement('div'); layer.className = 'mzpings own'; mazeLive.node.appendChild(layer); }
    MZM.ping(layer, payload?.x, payload?.y); try { navigator.vibrate?.(25); } catch {}
  });
  ch.subscribe();
  return ch;
}
function mzpCellDrop() {
  clearInterval(MZPC.timer); MZPC.timer = null; MZPC.last = '';
  if (MZPC.ch) { try { sb.removeChannel(MZPC.ch); } catch {} }
  MZPC.ch = null; MZPC.topic = ''; MZPC.screen = null;
}
/** The player in the cell sends what their phone shows, a few times a second, only when it has changed. */
function mzpStream(qid) {
  clearInterval(MZPC.timer); MZPC.last = '';
  MZPC.timer = setInterval(() => {
    if (!mazeLive || !MZPC.ch || !mazeLive.node.isConnected) return;
    const own = mazeLive.node.querySelector(':scope > .mzpings.own'); own?.remove();
    const frame = MZM.shot(mazeLive.node); if (own) mazeLive.node.appendChild(own);
    const s = JSON.stringify(frame);
    // sent again every few seconds even when still, for a screen that has just joined
    if ((s === MZPC.last && Date.now() - MZPC.at < 2500) || s.length > 90000) return;
    MZPC.last = s; MZPC.at = Date.now();
    MZPC.ch.send({ type: 'broadcast', event: 'f', payload: { pid: P.pid, qid, frame } });
  }, 320);
}

function mzpCellPhone(s, top) {
  const g = s.maze, m = LQMaze.GAMES[g.game], me = P.pid, t = g.of?.[me], T = MZP_TEAMS[t] || ['', '💎', '#5b3df5'];
  const champ = g.who?.[t], mine = champ === me && !P.member, cname = esc(g.names?.[champ] || 'Your team-mate'), lockedIn = g.locked?.includes(me);
  app.className = 'app';
  const head = `<div class="mzphead"><b>${m.icon} ${esc(m.name)}</b><span>${T[1]} ${T[0]} · 💎 ${g.gems?.[t] || 0}</span></div>`;
  const still = (em, title, words, extra = '') => { mazeDrop(); app.innerHTML = top + head + `<div class="state"><div class="em">${em}</div><h2>${title}</h2><p class="muted">${words}</p>${extra}</div>`; };

  if (g.step === 'choose') {
    if (champ) return still('🚪', mine ? 'You’re going in!' : `${cname} is going in`, mine ? 'Get ready. Your team can see your screen, so listen to them.' : 'Get ready to shout. Your phone will show what they can see.');
    if (!P.member && g.eligible?.[t]?.includes(me)) {
      still('🚪', 'Who’s going in?', esc(m.how), '<button type="button" class="btn btn-primary btn-lg btn-block" data-mzgo>I’ll go in!</button>');
      app.querySelector('[data-mzgo]').onclick = (e) => { e.target.disabled = true; mazeSend(s, { go: true }); };
      return;
    }
    return still(lockedIn ? '🔒' : '⏳', lockedIn ? 'You’re locked in' : 'Someone else’s turn', lockedIn ? 'Cheer your team on from the cell.' : 'People who haven’t been in yet go first. Talk them into it!');
  }
  if (g.step === 'buy' || g.step === 'bought') {
    const target = (g.buy || []).find((p) => g.of?.[p] === t);
    if (!target) return still(lockedIn ? '🔒' : '😌', lockedIn ? 'You’re still locked in' : 'Nothing to pay', 'Watch the big screen.');
    const tname = esc(g.names?.[target] || 'your team-mate'), freed = g.freed?.includes(target);
    if (g.step === 'bought') return still(freed ? '🔓' : '🔒', freed ? (target === me ? 'You’re free!' : `${tname} is free!`) : (target === me ? 'They left you in!' : `${tname} stays locked in`), freed ? 'One crystal spent.' : 'Crystal saved.');
    if (target === me || P.member) return still('⛓️', target === me ? 'You’re locked in!' : `${tname} is locked in`, target === me ? 'Your team is voting. Start begging.' : 'Your team is voting.');
    const v = g.votes?.[me];
    still('⛓️', `Free ${tname}?`, `It costs one of your ${g.gems?.[t] || 0} crystal${g.gems?.[t] === 1 ? '' : 's'}. Each crystal is 5 seconds in the Dome.`,
      `<button type="button" class="btn btn-lg btn-block ${v === 'pay' ? 'btn-primary' : 'btn-ghost'}" data-mzvote="pay">💎 Pay to free them</button><button type="button" class="btn btn-lg btn-block ${v === 'leave' ? 'btn-primary' : 'btn-ghost'}" data-mzvote="leave">🔒 Leave them in</button>`);
    app.querySelectorAll('[data-mzvote]').forEach((b) => b.onclick = () => mazeSend(s, { vote: b.dataset.mzvote }));
    return;
  }
  const out = champ && g.done.includes(champ);
  if (g.step === 'over' || (mine && out)) {
    if (mine) return still(out ? '💎' : '🔒', out ? 'You’re out, with the crystal!' : 'Locked in!', out ? 'Your whole team scores. Watch the big screen.' : 'It’s up to your team now.');
    return still(out ? '💎' : '🔒', out ? `${cname} got out!` : `${cname} is locked in`, 'Watch the big screen.');
  }

  mzpChannel(P.code, t);
  if (mine) {
    app.innerHTML = top + head + `<p class="mzcinfo">👀 Your team can see your screen and point at it. Listen to them!</p><div class="ptimer" id="gtimer"><i></i></div><div id="mzhost"></div>`;
    const host = $('#mzhost'), key = 'cell:' + s.q.id + ':' + g.seed;
    if (mazeLive?.key === key) { host.appendChild(mazeLive.node); return; }
    if (mazeLive) { mazeLive.handle?.destroy(); mazeLive = null; }
    const node = document.createElement('div'); node.className = 'mzgame'; host.appendChild(node);
    const report = (answer, now) => { if (!now && Date.now() - mazeSentAt < 700) return; mazeSentAt = Date.now(); mazeSend(s, answer); };
    const locks = m.locks || 1, start = Math.floor((g.prog?.[me] || 0) * locks + 0.001);
    mazeLive = { key, node, handle: m.mount(node, { seed: g.seed, start, onProgress: (p) => { if (p < 1) report({ p }, Math.abs(p * locks - Math.round(p * locks)) < 1e-6); }, onDone: () => report({ done: true }, true) }) };
    mzpStream(s.q.id);
    return;
  }
  // watching a team-mate
  if (mazeLive) { mazeLive.handle?.destroy(); mazeLive = null; }
  app.innerHTML = top + head + `<p class="mzcinfo">${out ? `💎 ${cname} is out!` : `👀 <b>${cname}</b> is in the cell. Tap the picture to point!`}</p><div class="ptimer" id="gtimer"><i></i></div><div id="mzwatch"></div>
    <div class="mzreacts">${MZP_EMOJI.map((e) => `<button type="button" data-mzr="${e}">${e}</button>`).join('')}</div>`;
  if (!MZPC.screen) { MZPC.screen = MZM.screen(document.createElement('div')); MZPC.screen.game.innerHTML = '<p class="mzwait">Their screen is coming…</p>'; }
  const sc = MZPC.screen; $('#mzwatch').appendChild(sc.box); sc.fit();
  sc.box.onpointerdown = (e) => {
    const b = sc.game.getBoundingClientRect(), x = (e.clientX - b.left) / b.width, y = (e.clientY - b.top) / b.height;
    if (x < 0 || x > 1 || y < 0 || y > 1 || Date.now() - MZPC.pointed < 350) return;
    MZPC.pointed = Date.now(); MZPC.ch?.send({ type: 'broadcast', event: 'p', payload: { x, y } });
    MZM.ping(sc.box.querySelector('.mzpings'), x, y, T[2]);
  };
  app.querySelectorAll('[data-mzr]').forEach((b) => b.onclick = () => { if (Date.now() - MZPC.reacted < 900) return; MZPC.reacted = Date.now(); mazeSend(s, { react: b.dataset.mzr }); });
}

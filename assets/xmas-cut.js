/* Let's Quiz host screen: CHRISTMAS DAY, the POWER CUT and the ELF's pictures (December 2026). Loaded after assets/xmas.js.
 *  - Three questions before the cut the screens flicker black for a moment, a couple of times (xmBlinkShow).
 *  - The cut: the host screen goes completely black and the cameras get a night-vision look (body.xm-nv). The host talks, presses "Turn the phones off" and then "Get the torch" on the
 *    host panel (xmas.js xmCutStep). A torch beam wanders over the black screen and lights only the letters it touches.
 *  - The four dark questions (q.xcut): the question and its four answers are on the screen but invisible; the beam finds about 90% of the letters in the first 10 seconds.
 *  - The lights flicker back on after the fourth.
 * Everything is drawn in fixed layers over the stage (the stage is rewritten all the time), and xmCutRefresh() (called from xmDecorate) keeps them in step with G.xm. */

const XMT = { raf: 0, mode: '', key: '', letters: [], lit: 0, x: 0, y: 0, tx: 0, ty: 0, t0: 0, last: 0, target: null, qid: '' };

function xmBlinkShow() {
  const el = document.createElement('div'); el.className = 'xmblink'; document.body.appendChild(el); setTimeout(() => el.remove(), 1000);
  sound('whoosh');
}
/** Words as separate boxes of letters, so the beam can uncover them one letter at a time. */
function xmLetters(text, cls = '') {
  return String(text || '').split(/(\s+)/).map((w) => (/^\s+$/.test(w) ? ' ' : `<span class="xw ${cls}">${[...w].map((c) => `<span class="xl">${esc(c)}</span>`).join('')}</span>`)).join('');
}
function xmCutOverlay() {
  let el = document.getElementById('xmcut'); if (!el) { el = document.createElement('div'); el.id = 'xmcut'; el.className = 'xmcut'; document.body.appendChild(el); }
  return el;
}
function xmCutOff() { cancelAnimationFrame(XMT.raf); XMT.raf = 0; XMT.mode = ''; XMT.key = ''; document.getElementById('xmcut')?.remove(); }
/** Nearest-neighbour chain length from (x,y) through every point in pts — a quick estimate of how far the
 *  beam still has to travel to cover a set of letters, used to work out whether it needs to hurry. */
function xmChainLen(x, y, pts) {
  let total = 0; const rem = pts.slice();
  while (rem.length) {
    let bi = 0, bd = Infinity;
    for (let i = 0; i < rem.length; i++) { const d = Math.hypot(rem[i].cx - x, rem[i].cy - y); if (d < bd) { bd = d; bi = i; } }
    total += bd; x = rem[bi].cx; y = rem[bi].cy; rem.splice(bi, 1);
  }
  return total;
}
/** The beam: wanders the screen at random, never settling, lighting only the letters it is over right now — a moment ago is already dark again, so
 *  the room has to remember what it saw and piece the question and answers together. While any letter of the question or the answers has not yet
 *  been shown, the beam heads for the nearest one that still needs it (speeding up if it is running out of time) instead of wandering free, so that
 *  every letter of the question has shown at least once within 10s and every letter of the answers within 20s. Once both are covered it goes back
 *  to free wandering for as long as the root stays on screen. */
function xmTorchStart(root) {
  cancelAnimationFrame(XMT.raf);
  const W = innerWidth, H = innerHeight;
  XMT.letters = [...root.querySelectorAll('.xl')].map((el) => {
    const r = el.getBoundingClientRect();
    return { el, cx: r.left + r.width / 2, cy: r.top + r.height / 2, lit: false, ever: false, grp: el.closest('.xmcq-q') ? 'q' : el.closest('.xmcq-a') ? 'a' : null };
  });
  // the beam should mostly wander over where the words actually are, not the empty margins
  const xs = XMT.letters.map((l) => l.cx), ys = XMT.letters.map((l) => l.cy);
  XMT.bx0 = xs.length ? Math.min(...xs) : W * 0.1; XMT.bx1 = xs.length ? Math.max(...xs) : W * 0.9;
  XMT.by0 = ys.length ? Math.min(...ys) : H * 0.1; XMT.by1 = ys.length ? Math.max(...ys) : H * 0.9;
  XMT.x = XMT.baseX = (XMT.bx0 + XMT.bx1) / 2; XMT.y = XMT.baseY = (XMT.by0 + XMT.by1) / 2; XMT.target = null; XMT.t0 = performance.now(); XMT.last = XMT.t0;
  XMT.qDeadline = XMT.t0 + 10000; XMT.aDeadline = XMT.t0 + 20000; XMT.manual = 0; XMT.wasManual = false;
  const R = Math.max(60, Math.min(W, H * 1.6) * 0.045) * 1.3, base = W * 0.32; // a third bigger reach than before, so there's still real remembering to do, just not an impossible amount
  const bob = R * 1.9; // how far up and down the beam weaves off its own path — well past one line's height, so it crosses in and out of a line rather than riding along it
  const beam = root.querySelector('.xmbeam');
  const frame = (now) => {
    if (!document.body.contains(root)) return;
    const dt = Math.min(0.05, (now - XMT.last) / 1000); XMT.last = now;
    // the host panel's touchpad placed the beam itself within the last moment: hold it exactly there, untouched, instead of
    // auto-piloting — the instant it stops hearing from the touchpad, this picks up again exactly where it left off
    const manual = !!XMT.manual && now - XMT.manual < 350;
    if (XMT.wasManual && !manual) { XMT.target = null; XMT.baseX = XMT.x; XMT.baseY = XMT.y; XMT.handoffAt = now; } // hand-back to autopilot: carry on from wherever the host left it, not wherever the old path was heading
    XMT.wasManual = manual;
    if (!manual) {
      const qPend = XMT.letters.filter((l) => l.grp === 'q' && !l.ever), pend = qPend.length ? qPend : XMT.letters.filter((l) => l.grp === 'a' && !l.ever);
      let speed = base, tx, ty;
      if (pend.length) {
        // behind on letters that still need showing: head for the nearest of them, going as fast as it takes to get them all in before the deadline
        const timeLeft = Math.max(((qPend.length ? XMT.qDeadline : XMT.aDeadline) - now) / 1000, 0.05);
        speed = Math.max(base, xmChainLen(XMT.baseX, XMT.baseY, pend) / timeLeft);
        let bi = 0, bd = Infinity; pend.forEach((l, i) => { const d = Math.hypot(l.cx - XMT.baseX, l.cy - XMT.baseY); if (d < bd) { bd = d; bi = i; } });
        tx = pend[bi].cx; ty = pend[bi].cy;
      } else {
        if (!XMT.target || Math.hypot(XMT.tx - XMT.baseX, XMT.ty - XMT.baseY) < 6) { XMT.tx = XMT.bx0 + Math.random() * (XMT.bx1 - XMT.bx0); XMT.ty = XMT.by0 + Math.random() * (XMT.by1 - XMT.by0); XMT.target = true; }
        tx = XMT.tx; ty = XMT.ty;
      }
      // the underlying path still heads straight for wherever it needs to be, at whatever speed the deadlines need —
      // but what's actually shown and lit (below) is that path plus a wide up-and-down weave, so crossing from one
      // word to the next never just glides smoothly along the line revealing everything on it on the way through.
      // The weave eases out as it closes in on where it's actually heading, so it still lands precisely on the
      // letter it needs rather than the wobble carrying it past, just within reach but not quite over it.
      const dx = tx - XMT.baseX, dy = ty - XMT.baseY, d = Math.hypot(dx, dy) || 1, step = Math.min(d, speed * dt);
      XMT.baseX += dx / d * step; XMT.baseY += dy / d * step;
      // and it also eases IN again over the moment just after the host lets go of the touchpad, so the beam never
      // visibly jumps away from right where their finger just was
      const settle = Math.min(1, d / (R * 1.6)) * Math.min(1, (now - (XMT.handoffAt || 0)) / 300);
      XMT.x = XMT.baseX + Math.sin(now / 1900) * 10 * settle;
      XMT.y = Math.max(XMT.by0 - bob * 0.3, Math.min(XMT.by1 + bob * 0.3, XMT.baseY + (Math.sin(now / 460) * bob + Math.sin(now / 190 + 1.7) * bob * 0.35) * settle));
    }
    // light whatever the beam is over right now, and remember it for good (the deadlines above only care what's still uncovered;
    // the host panel sweeping by hand covers letters just the same as autopilot does)
    for (const l of XMT.letters) { const on = Math.hypot(l.cx - XMT.x, l.cy - XMT.y) < R; if (on !== l.lit) { l.lit = on; l.el.classList.toggle('lit', on); } if (on) l.ever = true; }
    root.style.setProperty('--bx', XMT.x + 'px'); root.style.setProperty('--by', XMT.y + 'px'); root.style.setProperty('--br', R * 1.6 + 'px');
    if (beam) beam.style.opacity = 0.82 + Math.sin(now / 90) * 0.06 + (Math.random() < 0.02 ? -0.25 : 0); // the torch flickers
    const bar = root.querySelector('.xmcq-time'); if (bar && G?.q?.deadline && G.phase === 'question') bar.style.width = Math.max(0, Math.min(100, (G.q.deadline - Date.now()) / ((question().time || 60) * 10))) + '%';
    XMT.raf = requestAnimationFrame(frame);
  };
  XMT.raf = requestAnimationFrame(frame);
}
/** The host panel's touchpad (hostctl.js .hc-torch): x and y are 0..1 across the host screen. Called repeatedly while the
 *  host is dragging; frame() above holds the beam exactly here for 350ms after the last call, then lets go by itself —
 *  so losing the panel mid-drag just hands back to autopilot instead of leaving the beam stuck. */
function xmTorchManual(x, y) {
  if (!XMT.raf || !Number.isFinite(x) || !Number.isFinite(y)) return '';
  XMT.x = Math.max(0, Math.min(1, x)) * innerWidth; XMT.y = Math.max(0, Math.min(1, y)) * innerHeight; XMT.manual = performance.now();
  return '';
}
function xmLitAll(root) { root.querySelectorAll('.xl').forEach((e) => e.classList.add('lit')); }
/** The host screen, called from xmDecorate on every redraw: night vision on the cameras, and the black layer with whatever the torch is finding. */
function xmCutRefresh() {
  const on = typeof xmOn === 'function' && xmOn(), x = on ? G.xm : null;
  document.body.classList.toggle('xm-nv', !!(x && x.nv));
  if (window.QuizCall && typeof QuizCall.syncNv === 'function') QuizCall.syncNv(); // tells Gather to go night-vision too, on every caller's own screen
  if (!on || !x || G.phase === 'lobby' || G.phase === 'final') return xmCutOff();
  const sc = x.screen, q = G.qIndex >= 0 ? question() : null, ci = xmCutInfo();
  // the last dark question is over and the scores are up: the lights come back
  if (x.cutOn && !x.lightsDone && ci && G.phase === 'scoreboard' && G.qIndex === ci.last && !sc) { xmLightsOn(); xmLightsFlicker(); return xmCutOff(); }
  if (sc?.kind === 'cut') {
    const key = 'scene|' + sc.id + '|' + sc.step;
    if (XMT.key === key) return;
    xmCutOff(); XMT.key = key; XMT.mode = 'scene';
    const el = xmCutOverlay();
    if (sc.step === 'torch') {
      // a line left blank (settings.xmText) is left out altogether, not shown as an empty gap
      const cutLine = (id, cls) => xmText(id) ? `<div class="${cls}">${xmLetters(xmText(id))}</div>` : '';
      el.innerHTML = `<div class="xmcut-scene">${cutLine('cut.heading', 'xmcut-h')}${cutLine('cut.torch', 'xmcut-s')}${cutLine('cut.phones', 'xmcut-s small')}</div><div class="xmbeam"></div>`;
      xmTorchStart(el);
    } else el.innerHTML = '';
    return;
  }
  if (!x.cutOn || sc) return xmCutOff(); // not in the dark (a pinch or the plates screen would not butt in during the cut anyway)
  const dark = q?.xcut && ['question', 'grading', 'reveal', 'scoreboard'].includes(G.phase);
  if (!dark) { if (XMT.mode !== 'blank') { xmCutOff(); XMT.mode = 'blank'; xmCutOverlay().innerHTML = ''; } return; }
  const key = 'q|' + (G.q?.view?.id || q.id) + '|' + (G.phase === 'reveal' || G.phase === 'scoreboard' ? 'rev' : 'ask');
  if (XMT.key === key) return;
  const revealing = G.phase === 'reveal' || G.phase === 'scoreboard', keepBeam = !revealing && XMT.mode === 'q' && XMT.qid === q.id;
  if (keepBeam) return; // grading follows the question: the beam carries on
  xmCutOff(); XMT.key = key; XMT.mode = 'q'; XMT.qid = q.id;
  const el = xmCutOverlay(), opts = (q.options || []).filter((o) => o.text && o.text.trim()), right = q.correct;
  el.innerHTML = `<div class="xmcut-q"><h1 class="xmcq-q">${xmLetters(q.text)}</h1>
    <div class="xmcq-a">${opts.map((o, i) => `<div class="xmcq-opt ${revealing && o.id === right ? 'right' : ''}"><b class="xmcq-l">${xmLetters('ABCD'[i])}</b><span>${xmLetters(o.text)}</span></div>`).join('')}</div><div class="xmcq-time"></div></div><div class="xmbeam"></div>`;
  if (revealing) { xmLitAll(el); XMT.raf = 0; } else xmTorchStart(el);
}
/** The host screen is black and silent: the host panel carries on from here. */
function xmCutScene(sc) {
  stage.innerHTML = `<div class="stage-main xmcutblank"></div>${hostBar(`<button class="btn btn-ghost" data-act="end">End game</button><button class="btn btn-primary" data-act="primary">${sc.step === 'dark' ? 'Phones off ▶' : sc.step === 'phones' ? 'Torch ▶' : 'First question ▶'}</button>`)}`;
  bind(); xmCutRefresh();
}
/** The lights come back on: a few stutters of light, then the full screen. */
function xmLightsFlicker() { const el = document.createElement('div'); el.className = 'xmlighton'; document.body.appendChild(el); sound('whoosh'); setTimeout(() => el.remove(), 2600); }
function xmLightsScene(sc) {
  const h = xmText('lights.heading'), l = xmText('lights.line');
  stage.innerHTML = `<div class="stage-main xmstage">${h ? `<div class="xmbig">${esc(h)}</div>` : ''}${l ? `<p class="xmline big">${esc(l)}</p>` : ''}</div>${hostBar(`<button class="btn btn-ghost" data-act="end">End game</button><button class="btn btn-primary" data-act="primary">Carry on ▶</button>`)}`;
  bind(); xmLightsFlicker();
}

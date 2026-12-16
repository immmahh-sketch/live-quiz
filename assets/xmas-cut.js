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
/** The beam: wanders the screen at random, never settling, lighting only the letters it is over right now — a moment ago is already dark again, so
 *  the room has to remember what it saw and piece the question and answers together. Keeps wandering like this for as long as the root stays on screen. */
function xmTorchStart(root) {
  cancelAnimationFrame(XMT.raf);
  const W = innerWidth, H = innerHeight;
  XMT.letters = [...root.querySelectorAll('.xl')].map((el) => { const r = el.getBoundingClientRect(); return { el, cx: r.left + r.width / 2, cy: r.top + r.height / 2, lit: false }; });
  // the beam should mostly wander over where the words actually are, not the empty margins
  const xs = XMT.letters.map((l) => l.cx), ys = XMT.letters.map((l) => l.cy);
  XMT.bx0 = xs.length ? Math.min(...xs) : W * 0.1; XMT.bx1 = xs.length ? Math.max(...xs) : W * 0.9;
  XMT.by0 = ys.length ? Math.min(...ys) : H * 0.1; XMT.by1 = ys.length ? Math.max(...ys) : H * 0.9;
  XMT.x = (XMT.bx0 + XMT.bx1) / 2; XMT.y = (XMT.by0 + XMT.by1) / 2; XMT.target = null; XMT.t0 = performance.now(); XMT.last = XMT.t0;
  const R = Math.max(60, Math.min(W, H * 1.6) * 0.045), base = W * 0.32; // half the old reach: you have to really remember, not just wait for it to come round
  const beam = root.querySelector('.xmbeam');
  const frame = (now) => {
    if (!document.body.contains(root)) return;
    const dt = Math.min(0.05, (now - XMT.last) / 1000); XMT.last = now;
    if (!XMT.target || Math.hypot(XMT.tx - XMT.x, XMT.ty - XMT.y) < 6) { XMT.tx = XMT.bx0 + Math.random() * (XMT.bx1 - XMT.bx0); XMT.ty = XMT.by0 + Math.random() * (XMT.by1 - XMT.by0); XMT.target = true; }
    const dx = XMT.tx - XMT.x, dy = XMT.ty - XMT.y, d = Math.hypot(dx, dy) || 1, step = Math.min(d, base * dt);
    XMT.x += dx / d * step + Math.sin(now / 130) * 0.9; XMT.y += dy / d * step + Math.cos(now / 170) * 0.9;
    for (const l of XMT.letters) { const on = Math.hypot(l.cx - XMT.x, l.cy - XMT.y) < R; if (on !== l.lit) { l.lit = on; l.el.classList.toggle('lit', on); } }
    root.style.setProperty('--bx', XMT.x + 'px'); root.style.setProperty('--by', XMT.y + 'px'); root.style.setProperty('--br', R * 1.6 + 'px');
    if (beam) beam.style.opacity = 0.82 + Math.sin(now / 90) * 0.06 + (Math.random() < 0.02 ? -0.25 : 0); // the torch flickers
    const bar = root.querySelector('.xmcq-time'); if (bar && G?.q?.deadline && G.phase === 'question') bar.style.width = Math.max(0, Math.min(100, (G.q.deadline - Date.now()) / ((question().time || 60) * 10))) + '%';
    XMT.raf = requestAnimationFrame(frame);
  };
  XMT.raf = requestAnimationFrame(frame);
}
function xmLitAll(root) { root.querySelectorAll('.xl').forEach((e) => e.classList.add('lit')); }
/** The host screen, called from xmDecorate on every redraw: night vision on the cameras, and the black layer with whatever the torch is finding. */
function xmCutRefresh() {
  const on = typeof xmOn === 'function' && xmOn(), x = on ? G.xm : null;
  document.body.classList.toggle('xm-nv', !!(x && x.nv));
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
      el.innerHTML = `<div class="xmcut-scene"><div class="xmcut-h">${xmLetters('THERE HAS BEEN A POWER CUT')}</div><div class="xmcut-s">${xmLetters("Let me see if I've got a torch…")}</div><div class="xmcut-s small">${xmLetters('Keep your phones on!')}</div></div><div class="xmbeam"></div>`;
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
  stage.innerHTML = `<div class="stage-main xmstage"><div class="xmbig">💡 THE LIGHTS ARE BACK ON!</div><p class="xmline big">Phew. Where were we?</p></div>${hostBar(`<button class="btn btn-ghost" data-act="end">End game</button><button class="btn btn-primary" data-act="primary">Carry on ▶</button>`)}`;
  bind(); xmLightsFlicker();
}

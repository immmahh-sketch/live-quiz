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
/** The beam: finds the nearest letter nobody has lit yet, goes towards it, wobbling like a hand-held torch, and lights everything within its reach. `fast` (a question) races to 90% in 10 s. */
function xmTorchStart(root, fast) {
  cancelAnimationFrame(XMT.raf);
  const W = innerWidth, H = innerHeight;
  XMT.letters = [...root.querySelectorAll('.xl')].map((el) => { const r = el.getBoundingClientRect(); return { el, cx: r.left + r.width / 2, cy: r.top + r.height / 2, lit: el.classList.contains('lit') }; });
  XMT.lit = XMT.letters.filter((l) => l.lit).length; XMT.x = W * (0.15 + Math.random() * 0.2); XMT.y = H * 0.9; XMT.target = null; XMT.t0 = performance.now(); XMT.last = XMT.t0;
  const R = Math.max(120, Math.min(W, H * 1.6) * 0.09), base = W * (fast ? 0.46 : 0.3);
  const beam = root.querySelector('.xmbeam');
  const frame = (now) => {
    if (!document.body.contains(root)) return;
    const dt = Math.min(0.05, (now - XMT.last) / 1000); XMT.last = now;
    const t = (now - XMT.t0) / 1000, total = XMT.letters.length || 1, frac = XMT.lit / total;
    const need = fast ? 0.92 * Math.min(1, t / 9.5) : Math.min(1, t / 6); // where the search should have got to by now
    const boost = frac < need ? 1.9 : frac < 1 ? 1 : 0.4;
    if (!XMT.target || XMT.target.lit) {
      const un = XMT.letters.filter((l) => !l.lit);
      if (un.length) { un.sort((a, b) => Math.hypot(a.cx - XMT.x, a.cy - XMT.y) - Math.hypot(b.cx - XMT.x, b.cy - XMT.y)); const pick = un[Math.floor(Math.random() * Math.min(3, un.length))]; XMT.target = pick; XMT.tx = pick.cx + (Math.random() - 0.5) * R * 0.5; XMT.ty = pick.cy + (Math.random() - 0.5) * R * 0.5; }
      else { XMT.target = null; XMT.tx = W * (0.15 + Math.random() * 0.7); XMT.ty = H * (0.2 + Math.random() * 0.6); }
    }
    const dx = XMT.tx - XMT.x, dy = XMT.ty - XMT.y, d = Math.hypot(dx, dy) || 1, step = Math.min(d, base * boost * dt * (0.55 + Math.min(1, d / (W * 0.25)) * 0.9));
    XMT.x += dx / d * step + Math.sin(now / 130) * 0.9; XMT.y += dy / d * step + Math.cos(now / 170) * 0.9;
    if (d < 6 && !XMT.target) { XMT.tx = W * (0.15 + Math.random() * 0.7); XMT.ty = H * (0.2 + Math.random() * 0.6); }
    for (const l of XMT.letters) if (!l.lit && Math.hypot(l.cx - XMT.x, l.cy - XMT.y) < R) { l.lit = true; l.el.classList.add('lit'); XMT.lit++; }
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
      xmTorchStart(el, false);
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
  el.innerHTML = `<div class="xmcut-q"><div class="xmcq-n">${xmLetters('POWER CUT ' + (G.q?.xcutN || '') + ' OF ' + XC.DARK_QS)}</div><h1 class="xmcq-q">${xmLetters(q.text)}</h1>
    <div class="xmcq-a">${opts.map((o, i) => `<div class="xmcq-opt ${revealing && o.id === right ? 'right' : ''}"><b class="xmcq-l">${xmLetters('ABCD'[i])}</b><span>${xmLetters(o.text)}</span></div>`).join('')}</div><div class="xmcq-time"></div></div><div class="xmbeam"></div>`;
  if (revealing) { xmLitAll(el); XMT.raf = 0; } else xmTorchStart(el, true);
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

/* The Crystal Maze mini-games (December 2026). Each one plays entirely on the phone, and is three locks in a row
 * (puzzles below, chained in CHAINS): beating one opens the next, all against one two-minute clock.
 *   LQMaze.GAMES[key].mount(el, { seed, onProgress(0..1), onDone() }) -> { destroy() }
 * The seed gives every player the same layout. Nothing here knows about the quiz: the host side is assets/maze.js.
 * Pointer events only (touch and mouse), no motion sensors, nothing downloaded. */
window.LQMaze = (() => {
  'use strict';
  const ZONES = {
    aztec: { name: 'Aztec Zone', icon: '🏺', colour: '#d98324', dark: '#3a1f08', intro: 'Sun, stone and temple traps. Games, then a few questions.' },
    medieval: { name: 'Medieval Zone', icon: '🏰', colour: '#9a7bd0', dark: '#1f1533', intro: 'Dungeons, chests and drawbridges. Games, then a few questions.' },
    industrial: { name: 'Industrial Zone', icon: '🏭', colour: '#e2b93b', dark: '#2a2208', intro: 'Steam, pipes and pressure. Games, then a few questions.' },
    futuristic: { name: 'Futuristic Zone', icon: '🚀', colour: '#2bc4d8', dark: '#06252b', intro: 'Lights, lasers and falling crystals. Games, then a few questions.' },
  };
  const DOME_BASE = 10, DOME_PER = 5; // seconds in the Crystal Dome: a start for everyone, plus more for each crystal

  const rng = (seed) => { let a = seed >>> 0 || 1; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
  const shuffled = (a, r) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const make = (el, html) => { el.innerHTML = html; return el; };
  const buzz = (p) => { try { navigator.vibrate?.(p); } catch {} };
  /** Runs fn(dt seconds, t seconds) every frame until the element leaves the page or stop() is called. */
  function loop(el, fn) {
    let on = true, last = 0, t = 0;
    const step = (now) => { if (!on) return; if (el.isConnected) { const held = !!el.closest('.held'), dt = last && !held ? Math.min(0.05, (now - last) / 1000) : 0; last = now; t += dt; if (!held) fn(dt, t); } else last = 0; requestAnimationFrame(step); };
    requestAnimationFrame(step);
    return () => { on = false; };
  }
  /** A 360 x 480 drawing board that fits the phone; pointer positions come back in the same units. */
  function board(el, cls = '') {
    const c = document.createElement('canvas'); c.width = 720; c.height = 960; c.className = 'mzboard ' + cls; el.appendChild(c);
    const g = c.getContext('2d'); g.scale(2, 2);
    const at = (e) => { const b = c.getBoundingClientRect(); return { x: ((e.clientX - b.left) / b.width) * 360, y: ((e.clientY - b.top) / b.height) * 480 }; };
    return { c, g, at };
  }

  // ------------------------------------------------------------------ Aztec: Steady Hand
  function steady(el, { seed, onProgress, onDone, onMiss = () => {}, half = 24 }) {
    const r = rng(seed), j = (v) => v + (r() - 0.5) * 36, flip = r() < 0.5 ? (x) => 360 - x : (x) => x;
    const pts = [[180, 448], [j(62), j(392)], [j(298), j(318)], [j(296), j(246)], [j(72), j(208)], [j(70), j(132)], [j(288), j(104)], [180, 40]].map(([x, y]) => ({ x: flip(x), y }));
    const seg = []; let len = 0;
    for (let i = 1; i < pts.length; i++) { const a = pts[i - 1], b = pts[i], l = Math.hypot(b.x - a.x, b.y - a.y); seg.push({ a, b, l, s: len }); len += l; }
    const HALF = half;
    make(el, '<p class="mzhint">Hold the green stone and drag it to the crystal. Touch a wall and you start again.</p>');
    const { c, g, at } = board(el);
    let dragging = false, here = 0, best = 0, pos = pts[0], zap = 0, won = false;
    const near = (p) => { let d = 1e9, s = 0; for (const q of seg) { const dx = q.b.x - q.a.x, dy = q.b.y - q.a.y, k = Math.max(0, Math.min(1, ((p.x - q.a.x) * dx + (p.y - q.a.y) * dy) / (q.l * q.l))), e = Math.hypot(p.x - q.a.x - dx * k, p.y - q.a.y - dy * k); if (e < d) { d = e; s = q.s + q.l * k; } } return { d, s }; };
    const draw = () => {
      g.clearRect(0, 0, 360, 480); g.fillStyle = '#2a1606'; g.fillRect(0, 0, 360, 480);
      g.lineCap = 'round'; g.lineJoin = 'round';
      const path = () => { g.beginPath(); g.moveTo(pts[0].x, pts[0].y); for (const p of pts.slice(1)) g.lineTo(p.x, p.y); g.stroke(); };
      g.strokeStyle = zap > 0 ? '#e21b3c' : '#d98324'; g.lineWidth = HALF * 2 + 8; path();
      g.strokeStyle = '#f3dfae'; g.lineWidth = HALF * 2; path();
      g.font = '34px serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('💎', pts.at(-1).x, pts.at(-1).y);
      g.fillStyle = won ? '#ffd60a' : '#26890c'; g.beginPath(); g.arc(pos.x, pos.y, 17, 0, 7); g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 3; g.stroke();
    };
    const reset = () => { dragging = false; here = 0; pos = pts[0]; zap = 0.5; buzz(120); };
    c.onpointerdown = (e) => { if (won) return; const p = at(e); if (Math.hypot(p.x - pts[0].x, p.y - pts[0].y) < 38) { dragging = true; here = 0; c.setPointerCapture(e.pointerId); } };
    c.onpointermove = (e) => {
      if (!dragging || won) return; e.preventDefault();
      const p = at(e), n = near(p);
      // off the path, or jumping across to a later stretch of it: back to the start
      if (n.d > HALF - 6 || n.s - here > 60) { reset(); return onMiss(); }
      here = n.s; pos = p; if (here > best) { best = here; onProgress(Math.min(0.99, best / len)); }
      if (here >= len - 14) { won = true; dragging = false; pos = pts.at(-1); onProgress(1); onDone(); }
    };
    c.onpointerup = c.onpointercancel = () => { if (dragging && !won) reset(); };
    const stop = loop(el, (dt) => { if (zap > 0) zap -= dt; draw(); });
    draw();
    return { destroy: stop };
  }

  // ------------------------------------------------------------------ Aztec: Hidden Key
  function key(el, { seed, onProgress, onDone, keys: NK = 3 }) {
    const r = rng(seed), W = 5, H = 6, N = W * H, THINGS = ['🏺', '🗿', '🪨', '🧺', '🪵', '🐍', '🥥', '📜', '🕯️', '🛖'];
    const items = Array.from({ length: N }, () => THINGS[Math.floor(r() * THINGS.length)]), spots = shuffled([...Array(N).keys()], r).slice(0, NK);
    let found = 0, busy = false, t = null;
    make(el, `<p class="mzhint">${NK} golden keys are hidden under the clutter, one at a time. Lift things up: 🔥 means you're next door, 🌤 close, ❄️ far away.</p><div class="mzcount"></div><div class="mzgrid" style="grid-template-columns:repeat(${W},1fr)">${items.map((x, i) => `<button class="mztile" data-i="${i}">${x}</button>`).join('')}</div>`);
    const count = el.querySelector('.mzcount'), say = () => { count.textContent = `🗝️ ${found} of ${NK} found`; };
    const tiles = [...el.querySelectorAll('.mztile')];
    tiles.forEach((b) => b.onpointerdown = () => {
      const i = +b.dataset.i; if (busy || found >= NK || b.classList.contains('open')) return;
      busy = true; b.classList.add('lifting');
      t = setTimeout(() => {
        busy = false; b.classList.remove('lifting'); b.classList.add('open');
        if (i === spots[found]) {
          found++; buzz([60, 40, 60]); say(); onProgress(found / NK);
          if (found >= NK) { b.textContent = '🗝️'; return onDone(); }
          // the next key: everything goes back where it was, so the clues start afresh
          b.textContent = '🗝️'; busy = true; t = setTimeout(() => { busy = false; tiles.forEach((x) => { x.className = 'mztile'; x.textContent = items[+x.dataset.i]; }); }, 900);
        } else {
          const d = Math.max(Math.abs((i % W) - (spots[found] % W)), Math.abs(Math.floor(i / W) - Math.floor(spots[found] / W)));
          b.textContent = d === 1 ? '🔥' : d === 2 ? '🌤' : '❄️';
        }
      }, 350);
    });
    say();
    return { destroy: () => clearTimeout(t) };
  }

  // ------------------------------------------------------------------ Medieval: Code Lock
  function lock(el, { seed, onProgress, onDone, max = 6 }) {
    const r = rng(seed), digits = Array.from({ length: max }, (_, i) => i + 1), code = shuffled(digits, r).slice(0, 4);
    let cur = [], over = false;
    make(el, `<p class="mzhint">Crack the four-number code (1 to ${max}, no repeats). 🟩 right number, right place. 🟨 right number, wrong place.</p>
      <div class="mzlog"></div><div class="mzdials">${'<b></b>'.repeat(4)}</div><div class="mzpad" style="grid-template-columns:repeat(${max > 6 ? 4 : 3},1fr)">${digits.map((n) => `<button class="mzkey" data-n="${n}">${n}</button>`).join('')}<button class="mzkey wide" data-n="del">⌫ Rub out</button></div>`);
    const log = el.querySelector('.mzlog'), dials = [...el.querySelectorAll('.mzdials b')], keys = [...el.querySelectorAll('.mzkey')];
    const show = () => { dials.forEach((d, i) => { d.textContent = cur[i] ?? ''; }); keys.forEach((k) => { k.disabled = over || cur.includes(+k.dataset.n); }); };
    keys.forEach((k) => k.onpointerdown = () => {
      if (over || k.disabled) return;
      if (k.dataset.n === 'del') cur.pop(); else cur.push(+k.dataset.n);
      if (cur.length === 4) {
        const marks = cur.map((n, i) => (code[i] === n ? 'g' : code.includes(n) ? 'y' : 'n')), right = marks.filter((m) => m === 'g').length;
        log.insertAdjacentHTML('afterbegin', `<div class="mzrow">${cur.map((n, i) => `<i class="${marks[i]}">${n}</i>`).join('')}</div>`);
        if (right === 4) { over = true; onProgress(1); buzz([60, 40, 120]); show(); return onDone(); }
        onProgress(Math.min(0.9, (right + marks.filter((m) => m === 'y').length * 0.4) / 4));
        cur = [];
      }
      show();
    });
    show();
    return { destroy() {} };
  }

  // ------------------------------------------------------------------ Medieval: Stop the Needle
  function needle(el, { seed, onProgress, onDone, onMiss = () => {}, hits: NH = 3, widths: W_ = null, speeds: S_ = null }) {
    const r = rng(seed), widths = W_ || Array.from({ length: NH }, (_, i) => Math.max(0.11, 0.2 - i * 0.015)), speeds = S_ || widths.map((_, i) => Math.min(1.05, 0.55 + i * 0.075)), zones = widths.map((w) => 0.08 + r() * (0.84 - w));
    let n = 0, x = 0, dir = 1, wait = 0;
    make(el, `<p class="mzhint">${NH} winches hold the drawbridge. Stop the needle in the green to loosen each one.</p>
      <div class="mzbridge"><span>🏰</span><div class="mzdeck"></div><span>🛡️</span></div><div class="mzgauge"><i class="mzzone"></i><b class="mzneedle"></b></div><div class="mzcount"></div><button class="mzbig">STOP</button>`);
    const zone = el.querySelector('.mzzone'), pin = el.querySelector('.mzneedle'), count = el.querySelector('.mzcount'), deck = el.querySelector('.mzdeck'), btn = el.querySelector('.mzbig');
    const place = () => { if (n < NH) { zone.style.left = zones[n] * 100 + '%'; zone.style.width = widths[n] * 100 + '%'; } count.textContent = `⚙️ ${n} of ${NH} winches loose`; deck.style.transform = `rotate(${-70 + n * (70 / NH)}deg)`; };
    btn.onpointerdown = () => {
      if (wait > 0 || n >= NH) return;
      if (x >= zones[n] - 0.008 && x <= zones[n] + widths[n] + 0.008) { n++; buzz(60); place(); onProgress(n / NH); wait = 0.35; if (n >= NH) onDone(); }
      else { wait = 0.9; buzz(150); btn.classList.add('miss'); onMiss(); }
    };
    const stop = loop(el, (dt) => {
      if (n >= NH) return;
      if (wait > 0) { wait -= dt; if (wait <= 0) btn.classList.remove('miss'); return; }
      x += dir * speeds[n] * dt; if (x > 1) { x = 1; dir = -1; } if (x < 0) { x = 0; dir = 1; }
      pin.style.left = x * 100 + '%';
    });
    place();
    return { destroy: stop };
  }

  // ------------------------------------------------------------------ Industrial: Pipes
  const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]]; // up, right, down, left: a piece is the set of sides it opens
  function pipes(el, { seed, onProgress, onDone, W = 4, H = 5 }) {
    const r = rng(seed);
    // a winding route from the top left to the bottom right, not too short and not too long
    let route = null, lo = W + H, hi = Math.min(W * H - 2, Math.round((W + H) * 1.6));
    const walk = (x, y, seen, path) => {
      if (x === W - 1 && y === H - 1) { if (path.length >= lo && path.length <= hi) route = path; return !!route; }
      if (path.length >= hi) return false;
      for (const d of shuffled([0, 1, 2, 3], r)) {
        const nx = x + DIRS[d][0], ny = y + DIRS[d][1], k = ny * W + nx;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H || seen.has(k)) continue;
        seen.add(k); if (walk(nx, ny, seen, [...path, { x: nx, y: ny }])) return true; seen.delete(k);
      }
      return false;
    };
    walk(0, 0, new Set([0]), [{ x: 0, y: 0 }]);
    if (!route) { lo = 2; hi = W * H; walk(0, 0, new Set([0]), [{ x: 0, y: 0 }]); }
    const cells = Array.from({ length: W * H }, () => (r() < 0.5 ? [0, 2] : [0, 1]));
    route.forEach((p, i) => {
      const from = i ? DIRS.findIndex(([dx, dy]) => route[i - 1].x === p.x + dx && route[i - 1].y === p.y + dy) : 3; // water comes in from the left
      const to = i < route.length - 1 ? DIRS.findIndex(([dx, dy]) => route[i + 1].x === p.x + dx && route[i + 1].y === p.y + dy) : 1; // and leaves to the right
      cells[p.y * W + p.x] = (from + 2) % 4 === to ? [0, 2] : [0, 1];
    });
    const turns = cells.map(() => Math.floor(r() * 4));
    const open = (i) => cells[i].map((d) => (d + turns[i]) % 4);
    const flood = () => {
      const wet = new Set(); if (!open(0).includes(3)) return { wet, done: false };
      const q = [0]; wet.add(0); let done = false;
      while (q.length) {
        const i = q.pop(), x = i % W, y = Math.floor(i / W);
        for (const d of open(i)) {
          if (x === W - 1 && y === H - 1 && d === 1) done = true;
          const nx = x + DIRS[d][0], ny = y + DIRS[d][1], k = ny * W + nx;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H || wet.has(k) || !open(k).includes((d + 2) % 4)) continue;
          wet.add(k); q.push(k);
        }
      }
      return { wet, done };
    };
    while (flood().done) turns[route[3].y * W + route[3].x]++;
    let over = false, best = 0;
    const svg = (i) => { const straight = (cells[i][1] - cells[i][0]) % 4 === 2; return `<svg viewBox="0 0 100 100"><path d="${straight ? 'M50 0 V100' : 'M50 0 Q50 50 100 50'}" /></svg>`; };
    make(el, `<p class="mzhint">Tap the pieces to turn them until the water runs from the tap to the boiler.</p><div class="mzpipewrap"><span class="mzend in">🚰</span><div class="mzpipes" style="grid-template-columns:repeat(${W},1fr)">${cells.map((_, i) => `<button class="mzpipe" data-i="${i}">${svg(i)}</button>`).join('')}</div><span class="mzend out">🔥</span></div>`);
    const btns = [...el.querySelectorAll('.mzpipe')], angle = turns.map((t) => t * 90);
    const paint = () => { const f = flood(); btns.forEach((b, i) => { b.firstChild.style.transform = `rotate(${angle[i]}deg)`; b.classList.toggle('wet', f.wet.has(i)); }); return f; };
    btns.forEach((b) => b.onpointerdown = () => {
      if (over) return; const i = +b.dataset.i; turns[i]++; angle[i] += 90; buzz(15);
      const f = paint(); const p = route.filter((c) => f.wet.has(c.y * W + c.x)).length / route.length;
      if (f.done) { over = true; el.querySelector('.mzend.out').textContent = '♨️'; buzz([60, 40, 120]); onProgress(1); return onDone(); }
      if (p > best) { best = p; onProgress(Math.min(0.95, best)); }
    });
    paint();
    return { destroy() {} };
  }

  // ------------------------------------------------------------------ Industrial: Pump It
  function pump(el, { onProgress, onDone, need: NEED = 8 }) {
    let p = 0, held = 0, over = false, said = 0;
    make(el, `<p class="mzhint">Tap PUMP to raise the pressure. Keep the level in the green: ${NEED} seconds in there fills the tank. Too high and it stops filling!</p>
      <div class="mzpump"><div class="mztube"><i class="band"></i><b class="fill"></b></div><div class="mztube tank"><b class="fill"></b><span>💎</span></div></div><button class="mzbig">PUMP</button>`);
    const fill = el.querySelector('.mztube .fill'), tank = el.querySelector('.tank .fill'), tube = el.querySelector('.mztube'), btn = el.querySelector('.mzbig');
    btn.onpointerdown = (e) => { e.preventDefault(); if (!over) p = Math.min(100, p + 7); };
    const stop = loop(el, (dt) => {
      if (over) return;
      p = Math.max(0, p - (14 + p * 0.22) * dt);
      const good = p >= 55 && p <= 85; if (good) held += dt;
      fill.style.height = p + '%'; tank.style.height = Math.min(100, (held / NEED) * 100) + '%'; tube.classList.toggle('good', good); tube.classList.toggle('hot', p > 85);
      if (held - said >= 0.8) { said = held; onProgress(Math.min(0.99, held / NEED)); }
      if (held >= NEED) { over = true; buzz([60, 40, 120]); onProgress(1); onDone(); }
    });
    return { destroy: stop };
  }

  // ------------------------------------------------------------------ Futuristic: Copy the Lights
  function lights(el, { seed, onProgress, onDone, onMiss = () => {}, rounds = [3, 4, 5], grow = null }) {
    const r = rng(seed), code = grow ? Array.from({ length: grow[1] }, () => Math.floor(r() * 4)) : null;
    // grow [3, 10]: the same code every time with one more light on the end, until all ten
    const seqs = grow ? Array.from({ length: grow[1] - grow[0] + 1 }, (_, i) => code.slice(0, grow[0] + i)) : rounds.map((n) => Array.from({ length: n }, () => Math.floor(r() * 4))), NR = seqs.length, gap = grow ? 450 : 520;
    const label = () => (grow ? `${seqs[n].length} of ${grow[1]} lights` : `Round ${n + 1} of ${NR}`);
    let n = 0, at = 0, listening = false, timers = [];
    make(el, `<p class="mzhint">Watch the lights, then tap them in the same order. ${grow ? 'The same code grows by one each time.' : 'Each round is longer than the last.'}</p><div class="mzcount"></div><div class="mzsimon">` + [0, 1, 2, 3].map((i) => `<button class="mzlamp c${i}" data-i="${i}"></button>`).join('') + '</div>');
    const count = el.querySelector('.mzcount'), lamps = [...el.querySelectorAll('.mzlamp')];
    const later = (fn, ms) => timers.push(setTimeout(fn, ms));
    const flash = (i, ms = 320) => { lamps[i].classList.add('lit'); later(() => lamps[i].classList.remove('lit'), ms); };
    const play = () => {
      listening = false; at = 0; count.textContent = `${label()}: watch…`;
      seqs[n].forEach((c, k) => later(() => flash(c), 700 + k * gap));
      later(() => { listening = true; count.textContent = `${label()}: your turn`; }, 700 + seqs[n].length * gap);
    };
    // not while a trade is being offered: the pattern would play unseen
    const replay = (ms) => later(() => (el.closest('.held') ? replay(200) : play()), ms);
    lamps.forEach((b) => b.onpointerdown = () => {
      if (!listening) return; const i = +b.dataset.i; flash(i, 180);
      if (i !== seqs[n][at]) { listening = false; buzz(200); count.textContent = '❌ Not quite: watch again'; onMiss(); return replay(500); }
      if (++at < seqs[n].length) return;
      n++; listening = false; onProgress(n / NR);
      if (n >= NR) { count.textContent = '✅ Done!'; buzz([60, 40, 120]); return onDone(); }
      count.textContent = '✅'; replay(500);
    });
    play();
    return { destroy: () => timers.forEach(clearTimeout) };
  }

  // ------------------------------------------------------------------ Futuristic: Crystal Catch
  function catcher(el, { seed, onProgress, onDone, onMiss = () => {}, need: NEED = 12 }) {
    const r = rng(seed);
    let bx = 180, got = 0, next = 0.3, drops = [], over = false, flash = 0, k = 0;
    make(el, `<p class="mzhint">Slide the tray to catch ${NEED} crystals. Catch a 💣 and you lose two.</p>`);
    const { c, g, at } = board(el);
    const move = (e) => { e.preventDefault(); bx = Math.max(40, Math.min(320, at(e).x)); };
    c.onpointerdown = (e) => { c.setPointerCapture(e.pointerId); move(e); }; c.onpointermove = move;
    const stop = loop(el, (dt) => {
      if (!over) {
        next -= dt;
        // every fourth or so is a bomb, in the same places for everyone
        if (next <= 0) { k++; drops.push({ x: 30 + r() * 300, y: -20, v: 190 + r() * 90 + Math.min(got, 14) * 6, bad: k % 4 === 0 }); next = 0.5; }
        for (const d of drops) { d.y += d.v * dt; if (!d.hit && d.y > 412 && d.y < 446 && Math.abs(d.x - bx) < 46) { d.hit = true; if (d.bad) { got = Math.max(0, got - 2); flash = 0.4; buzz(200); onMiss(); } else { got++; buzz(20); } onProgress(Math.min(0.99, got / NEED)); } }
        drops = drops.filter((d) => !d.hit && d.y < 500);
        if (got >= NEED) { over = true; onProgress(1); onDone(); }
      }
      flash -= dt;
      g.fillStyle = flash > 0 ? '#5a0d16' : '#06252b'; g.fillRect(0, 0, 360, 480);
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '30px serif';
      for (const d of drops) g.fillText(d.bad ? '💣' : '💎', d.x, d.y);
      g.fillStyle = '#2bc4d8'; g.fillRect(bx - 44, 428, 88, 16); g.fillRect(bx - 44, 414, 10, 20); g.fillRect(bx + 34, 414, 10, 20);
      g.fillStyle = '#fff'; g.font = '900 24px sans-serif'; g.fillText(`${got} / ${NEED}`, 180, 465);
    });
    return { destroy: stop };
  }

  // ------------------------------------------------------------------ Aztec: Temple Pairs
  function pairs(el, { seed, onProgress, onDone, n: NP = 8 }) {
    const r = rng(seed), faces = ['🐍', '🗿', '🌞', '🐆', '🌽', '🦅', '🏺', '🔥'].slice(0, NP), cards = shuffled([...faces, ...faces], r);
    let up = [], got = 0, t = null;
    make(el, `<p class="mzhint">Turn the stones over two at a time and match all ${NP} pairs.</p><div class="mzcount"></div><div class="mzgrid mzpairs" style="grid-template-columns:repeat(4,1fr)">${cards.map((_, i) => `<button class="mztile open" data-i="${i}"></button>`).join('')}</div>`);
    const count = el.querySelector('.mzcount'), tiles = [...el.querySelectorAll('.mztile')], say = () => { count.textContent = `${got} of ${NP} pairs`; };
    const hide = () => { clearTimeout(t); up.forEach((i) => { tiles[i].textContent = ''; tiles[i].className = 'mztile open'; }); up = []; };
    tiles.forEach((b) => b.onpointerdown = () => {
      const i = +b.dataset.i; if (up.length === 2) hide(); // a third tap does not have to wait for the two to turn back
      if (b.textContent || up.includes(i)) return;
      b.textContent = cards[i]; b.className = 'mztile'; up.push(i);
      if (up.length < 2) return;
      if (cards[up[0]] !== cards[up[1]]) { t = setTimeout(hide, 800); return; }
      up.forEach((k) => tiles[k].classList.add('done')); up = []; got++; buzz(40); say(); onProgress(got / NP);
      if (got === NP) onDone();
    });
    say();
    return { destroy: () => clearTimeout(t) };
  }

  // ------------------------------------------------------------------ Medieval: Archery
  function archery(el, { seed, onProgress, onDone, onMiss = () => {}, hits: NEED = 5 }) {
    const r = rng(seed);
    let bow = 180, hits = 0, arrow = null, cool = 0, x = 60 + r() * 240, dir = r() < 0.5 ? 1 : -1, miss = 0;
    make(el, `<p class="mzhint">Slide your finger to move the bow, lift it to shoot. The target is moving, so aim ahead. ${NEED} hits wins.</p>`);
    const { c, g, at } = board(el);
    const size = () => Math.max(17, 30 - hits * 2), speed = () => Math.min(200, 90 + hits * 18);
    const move = (e) => { e.preventDefault(); bow = Math.max(22, Math.min(338, at(e).x)); };
    let down = false;
    c.onpointerdown = (e) => { down = true; try { c.setPointerCapture(e.pointerId); } catch {} move(e); };
    c.onpointermove = (e) => { if (down) move(e); };
    c.onpointerup = (e) => { if (!down) return; down = false; move(e); if (!arrow && cool <= 0 && hits < NEED) { arrow = { x: bow, y: 410 }; cool = 0.4; } };
    c.onpointercancel = () => { down = false; };
    const stop = loop(el, (dt) => {
      cool -= dt; miss -= dt;
      if (hits < NEED) {
        x += dir * speed() * dt; if (x > 320) { x = 320; dir = -1; } if (x < 40) { x = 40; dir = 1; }
        if (arrow) {
          arrow.y -= 640 * dt;
          if (arrow.y <= 80 + size()) {
            if (Math.abs(arrow.x - x) <= size() + 4) { hits++; arrow = null; buzz(50); onProgress(hits / NEED); if (hits >= NEED) onDone(); }
            else if (arrow.y < 40) { arrow = null; miss = 0.25; onMiss(); }
          }
        }
      }
      g.fillStyle = miss > 0 ? '#4a1420' : '#1f1533'; g.fillRect(0, 0, 360, 480);
      g.fillStyle = '#3d5a2a'; g.fillRect(0, 440, 360, 40);
      if (hits < NEED) [['#fff', 1], ['#e21b3c', 0.7], ['#fff', 0.45], ['#ffd60a', 0.22]].forEach(([col, k]) => { g.fillStyle = col; g.beginPath(); g.arc(x, 80, size() * k, 0, 7); g.fill(); });
      g.strokeStyle = '#c98a3c'; g.lineWidth = 6; g.beginPath(); g.arc(bow, 452, 30, Math.PI * 1.15, Math.PI * 1.85); g.stroke();
      const a = arrow || (cool <= 0 && hits < NEED ? { x: bow, y: 410 } : null);
      if (a) { g.strokeStyle = '#f3dfae'; g.lineWidth = 4; g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(a.x, a.y + 38); g.stroke(); g.fillStyle = '#cfd6ea'; g.beginPath(); g.moveTo(a.x, a.y - 12); g.lineTo(a.x - 7, a.y + 2); g.lineTo(a.x + 7, a.y + 2); g.fill(); }
      g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '900 24px sans-serif'; g.fillText(`${hits} / ${NEED}`, 180, 24);
    });
    return { destroy: stop };
  }

  // ------------------------------------------------------------------ Industrial: Crate Stacker
  function stacker(el, { seed, onProgress, onDone, onMiss = () => {}, strict = 0, need: NEED = 8 }) {
    const r = rng(seed), H = 40, BASE = { x: 110, w: 140 };
    let stack = [BASE], w = BASE.w, x = 0, dir = 1, flash = 0, best = 0;
    make(el, `<p class="mzhint">Tap to drop each crate. Anything hanging over the edge is lost. Stack ${NEED} to win; miss the pile and you lose two.</p>`);
    const { c, g } = board(el);
    const fresh = () => { dir = r() < 0.5 ? 1 : -1; x = dir > 0 ? 0 : 360 - w; };
    c.onpointerdown = (e) => {
      e.preventDefault(); if (stack.length > NEED) return;
      const top = stack[stack.length - 1];
      let left = Math.max(x, top.x), right = Math.min(x + w, top.x + top.w);
      if (Math.abs(x - top.x) <= 7 && Math.abs(w - top.w) < 1) { left = top.x; right = top.x + top.w; } // near enough is spot on
      if (right - left < 8) { stack = stack.slice(0, Math.max(1, stack.length - 2)); w = stack[stack.length - 1].w; flash = 0.4; buzz(200); onMiss(); return fresh(); }
      if (strict && right - left < w * strict) { flash = 0.4; onMiss(); } // warm-up: a sloppy drop costs a life too
      w = right - left; stack.push({ x: left, w }); buzz(30);
      const n = stack.length - 1; if (n > best) { best = n; onProgress(Math.min(1, n / NEED)); }
      if (n >= NEED) return onDone();
      fresh();
    };
    fresh();
    const stop = loop(el, (dt) => {
      const n = stack.length - 1;
      if (n < NEED) { x += dir * (150 + Math.min(n, 9) * 17) * dt; if (x + w > 360) { x = 360 - w; dir = -1; } if (x < 0) { x = 0; dir = 1; } }
      flash -= dt;
      g.fillStyle = flash > 0 ? '#5a0d16' : '#2a2208'; g.fillRect(0, 0, 360, 480);
      const box = (bx, by, bw) => { g.fillStyle = '#c98a3c'; g.fillRect(bx, by, bw, H - 3); g.strokeStyle = '#6b4416'; g.lineWidth = 3; g.strokeRect(bx + 1.5, by + 1.5, bw - 3, H - 6); };
      const up = Math.max(0, stack.length - 7) * H; // the view climbs once the pile is high
      stack.forEach((s, i) => box(s.x, 440 - i * H + up, s.w));
      if (n < NEED) box(x, 440 - stack.length * H - 14 + up, w);
      g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '900 24px sans-serif'; g.fillText(`${n} / ${NEED}`, 180, 26);
    });
    return { destroy: stop };
  }

  // ------------------------------------------------------------------ Futuristic: Laser Run
  function laser(el, { seed, onProgress, onDone, onMiss = () => {}, beams: NB = 5, crossings = 1 }) {
    const r = rng(seed), START = 444, GOAL = 34;
    const beams = Array.from({ length: NB }, (_, i) => ({ y: Math.round(380 - i * (280 / (NB - 1))), on: 0.8 + r() * 0.5, off: 1.1 + r() * 0.6, at: r() * 3 }));
    let y = START, walking = false, t = 0, zap = 0, over = false, best = 0, leg = 0;
    make(el, `<p class="mzhint">Hold to walk, let go to stop. Get past the lasers to the crystal${crossings > 1 ? ', then carry it back' : ''}. A beam flickers just before it fires.</p>`);
    const { c, g } = board(el);
    c.onpointerdown = (e) => { e.preventDefault(); walking = true; try { c.setPointerCapture(e.pointerId); } catch {} };
    c.onpointerup = c.onpointercancel = c.onlostpointercapture = () => { walking = false; };
    const stateOf = (b) => { const p = (t + b.at) % (b.on + b.off); return p < b.on ? 'on' : p > b.on + b.off - 0.35 ? 'warn' : 'off'; };
    const stop = loop(el, (dt) => {
      if (!over) {
        t += dt; zap -= dt;
        const down = leg % 2 === 1, from = down ? GOAL : START, to = down ? START : GOAL;
        if (walking && zap <= 0) y += (down ? 85 : -85) * dt;
        if (beams.some((b) => stateOf(b) === 'on' && Math.abs(y - b.y) < 13)) { y = from; walking = false; zap = 0.5; buzz(200); onMiss(); }
        const p = (leg + Math.abs(y - from) / (START - GOAL)) / crossings; if (p > best + 0.15) { best = p; onProgress(Math.min(0.99, p)); }
        if (down ? y >= to : y <= to) { y = to; walking = false; buzz([60, 40, 60]); if (++leg >= crossings) { over = true; onProgress(1); onDone(); } }
      }
      g.fillStyle = zap > 0 ? '#5a0d16' : '#06252b'; g.fillRect(0, 0, 360, 480);
      for (const b of beams) {
        const s = stateOf(b); g.fillStyle = '#55597a'; g.fillRect(0, b.y - 9, 14, 18); g.fillRect(346, b.y - 9, 14, 18);
        if (s === 'on') { g.strokeStyle = '#ff2b55'; g.lineWidth = 6; g.setLineDash([]); } else { g.strokeStyle = s === 'warn' && Math.floor(t * 14) % 2 ? '#ff8aa0' : 'rgba(255,255,255,.1)'; g.lineWidth = 2; g.setLineDash([8, 8]); }
        g.beginPath(); g.moveTo(14, b.y); g.lineTo(346, b.y); g.stroke();
      }
      g.setLineDash([]); g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '28px serif'; g.fillText('💎', 180, leg ? y - 24 : GOAL - 4);
      g.fillStyle = walking ? '#ffd60a' : '#2bc4d8'; g.beginPath(); g.arc(180, y, 12, 0, 7); g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 3; g.stroke();
    });
    return { destroy: stop };
  }

  // ------------------------------------------------------------------ warm-up: Memory Floor
  function floor(el, { seed, onProgress, onDone, onMiss = () => {}, w: W = 4, h: H = 5 }) {
    const r = rng(seed), N = W * H;
    // a path from the bottom row to the top: up, left or right, never over itself, with a few bends in it
    let path = null;
    for (let t = 0; t < 400 && !path; t++) {
      let x = Math.floor(r() * W), y = H - 1; const seen = new Set([y * W + x]), p = [y * W + x];
      while (y > 0 && p.length < H + W + 3) {
        const ways = shuffled([[0, -1], [1, 0], [-1, 0]], r).filter(([dx, dy]) => x + dx >= 0 && x + dx < W && !seen.has((y + dy) * W + x + dx));
        if (!ways.length) break;
        x += ways[0][0]; y += ways[0][1]; seen.add(y * W + x); p.push(y * W + x);
      }
      if (y === 0 && p.length >= H + 2) path = p;
    }
    if (!path) path = Array.from({ length: H }, (_, i) => (H - 1 - i) * W);
    let at = 1, showing = true, over = false, timers = [];
    const later = (fn, ms) => timers.push(setTimeout(fn, ms));
    make(el, `<p class="mzhint">Watch the safe stones light up, then walk them in the same order from the 👣. A wrong stone costs a life.</p><div class="mzcount"></div><div class="mzfloor" style="grid-template-columns:repeat(${W},1fr);max-width:${W * 64}px">${Array.from({ length: N }, (_, i) => `<button class="mzstone" data-i="${i}"></button>`).join('')}</div>`);
    const stones = [...el.querySelectorAll('.mzstone')], count = el.querySelector('.mzcount');
    const paint = () => { stones.forEach((b, i) => { b.className = 'mzstone'; b.textContent = ''; const k = path.indexOf(i); if (k >= 0 && k < at) b.classList.add('walked'); }); stones[path[0]].textContent = '👣'; stones[path[at - 1]].textContent = '🧍'; };
    const show = (gap) => {
      showing = true; paint(); count.textContent = 'Watch…';
      path.forEach((s, k) => { if (k) later(() => stones[s].classList.add('lit'), 300 + k * gap); });
      later(() => { showing = false; paint(); count.textContent = `Your turn: ${path.length - at} stones to go`; }, 300 + path.length * gap + 800);
    };
    stones.forEach((b, i) => b.onpointerdown = () => {
      if (showing || over || path.indexOf(i) >= 0 && path.indexOf(i) < at) return;
      if (i !== path[at]) { showing = true; b.classList.add('wrong'); buzz(200); count.textContent = '❌ The floor gives way!'; onMiss(); const again = (ms) => later(() => (el.closest('.held') ? again(200) : show(170)), ms); return again(700); }
      at++; buzz(20); paint(); onProgress((at - 1) / (path.length - 1));
      count.textContent = `${path.length - at} stones to go`;
      if (at >= path.length) { over = true; count.textContent = '✅ Across!'; onDone(); }
    });
    show(330);
    return { destroy: () => timers.forEach(clearTimeout) };
  }

  // ------------------------------------------------------------------ warm-up: riddles
  // [riddle, answer, five wrong ones]. Even entries go to one riddle game and odd to the other, so neither repeats the other.
  const RIDDLES = [
    ['I have cities but no houses, mountains but no trees, and water but no fish. What am I?', 'A map', 'A painting', 'A dream', 'A desert', 'A mirror', 'A postcard'],
    ['The more you take, the more you leave behind. What are they?', 'Footsteps', 'Coins', 'Breaths', 'Promises', 'Minutes', 'Biscuits'],
    ['What has keys but opens no locks?', 'A piano', 'A jailer', 'A map', 'A castle', 'A monkey', 'A clock'],
    ['I speak without a mouth and hear without ears. I have no body, but I answer when you call. What am I?', 'An echo', 'A whistle', 'A flag', 'A ghost', 'A shadow', 'A radio'],
    ['What gets wetter the more it dries?', 'A towel', 'The sun', 'Soap', 'A river', 'A fire', 'An umbrella'],
    ['What can you catch but never throw?', 'A cold', 'A ball', 'A net', 'A frisbee', 'A boomerang', 'A fish'],
    ['Forwards I am heavy, but backwards I am not. What am I?', 'A ton', 'A stone', 'A pound', 'Lead', 'A load', 'An anchor'],
    ['What has a neck but no head, and two arms but no hands?', 'A shirt', 'A bottle', 'A guitar', 'A chair', 'A river', 'A vase'],
    ['Its maker does not want it, its buyer does not use it, and its user never sees it. What is it?', 'A coffin', 'A secret', 'A blindfold', 'A wig', 'A wedding ring', 'A surprise party'],
    ['What runs but never walks, and has a mouth but never talks?', 'A river', 'A tap', 'A clock', 'A train', 'A nose', 'A horse'],
    ['What has one eye but cannot see?', 'A needle', 'A pirate', 'A camera', 'A cyclops', 'A potato', 'A peacock'],
    ['The more of me there is, the less you can see. What am I?', 'Darkness', 'Money', 'Sunshine', 'Glass', 'Wind', 'Time'],
    ['What belongs to you, but other people use it more than you do?', 'Your name', 'Your phone', 'Your money', 'Your chair', 'Your birthday', 'Your face'],
    ['Feed me and I live. Give me a drink and I die. What am I?', 'Fire', 'A plant', 'A baby', 'A battery', 'A virus', 'A dog'],
    ['What has hands but cannot clap?', 'A clock', 'A snake', 'A tree', 'A river', 'A chair', 'A drum'],
    ['What can fill a room but takes up no space?', 'Light', 'Air', 'Water', 'Furniture', 'A crowd', 'Smoke'],
  ];
  function riddle(el, { seed, onProgress, onDone, onMiss = () => {}, set = 0, n: N = 3 }) {
    const r = rng(seed), picks = shuffled(RIDDLES.filter((_, i) => i % 2 === set), r).slice(0, N);
    let at = 0, over = false;
    make(el, '<p class="mzhint">Solve the riddle. A wrong answer costs a life.</p><div class="mzcount"></div><div class="mzriddle"></div><div class="mzanswers"></div>');
    const count = el.querySelector('.mzcount'), ask = el.querySelector('.mzriddle'), box = el.querySelector('.mzanswers');
    const deal = () => {
      const [q, right, ...wrong] = picks[at];
      count.textContent = `Riddle ${at + 1} of ${N}`; ask.textContent = q;
      box.innerHTML = shuffled([right, ...wrong], r).map((a) => `<button class="mzans">${a}</button>`).join('');
      box.querySelectorAll('.mzans').forEach((b) => b.onclick = () => {
        if (over) return;
        if (b.textContent !== right) { b.disabled = true; buzz(200); return onMiss(); }
        at++; buzz(40); onProgress(at / N);
        if (at >= N) { over = true; b.classList.add('right'); count.textContent = '✅ All solved!'; return onDone(); }
        deal();
      });
    };
    deal();
    return { destroy() {} };
  }

  // ------------------------------------------------------------------ warm-up: Impostor Seals
  function spot(el, { seed, onProgress, onDone, onMiss = () => {} }) {
    const r = rng(seed);
    const ROUNDS = [['E', 'F', 5, 6], ['O', 'Q', 6, 7], ['M', 'N', 6, 7], ['▲', '▲', 6, 7, 'tilt'], ['b', 'd', 7, 8]];
    let n = 0, odd = 0, over = false;
    make(el, '<p class="mzhint">One seal in each wall is a fake. Find it. A wrong tap costs a life.</p><div class="mzcount"></div><div class="mzseals"></div>');
    const grid = el.querySelector('.mzseals'), count = el.querySelector('.mzcount');
    const deal = () => {
      const [a, b, W, H, tilt] = ROUNDS[n]; odd = Math.floor(r() * W * H);
      count.textContent = `Wall ${n + 1} of ${ROUNDS.length}`;
      grid.style.gridTemplateColumns = `repeat(${W},1fr)`; grid.style.maxWidth = W * 50 + 'px';
      grid.innerHTML = Array.from({ length: W * H }, (_, i) => `<button class="mzseal" data-i="${i}"><span${tilt && i === odd ? ' style="transform:rotate(17deg)"' : ''}>${i === odd ? b : a}</span></button>`).join('');
      grid.querySelectorAll('.mzseal').forEach((btn) => btn.onpointerdown = (e) => {
        e.preventDefault(); if (over || btn.classList.contains('wrong')) return;
        if (+btn.dataset.i !== odd) { btn.classList.add('wrong'); buzz(200); return onMiss(); }
        n++; buzz(40); onProgress(n / ROUNDS.length);
        if (n >= ROUNDS.length) { over = true; btn.classList.add('right'); count.textContent = '✅ All found!'; return onDone(); }
        deal();
      });
    };
    deal();
    return { destroy() {} };
  }

  // ------------------------------------------------------------------ warm-up: Bomb Wires
  const WIRES = [['RED', '#ff4d5e'], ['BLUE', '#3f8cff'], ['GREEN', '#3fd16b'], ['YELLOW', '#ffd60a'], ['WHITE', '#f4f4f8']];
  function wires(el, { seed, onProgress, onDone, onMiss = () => {}, wires: NW = 6, cuts: NC = 4 }) {
    const r = rng(seed), pick = (a) => a[Math.floor(r() * a.length)];
    const cols = shuffled(Array.from({ length: NW }, (_, i) => i % Math.min(4, NW - 2)), r), pal = shuffled([0, 1, 2, 3, 4], r);
    const col = cols.map((i) => pal[i]), of = (c) => col.map((v, i) => (v === c ? i : -1)).filter((i) => i >= 0);
    const ord = (k) => ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th'][k];
    // the colour's name, printed in a different colour: read the word, not the ink
    const word = (c) => `<b style="color:${WIRES[pick([0, 1, 2, 3, 4].filter((x) => x !== c))][1]}">${WIRES[c][0]}</b>`;
    const clue = (t) => {
      const good = [], c = col[t], same = of(c);
      if (same.length === 1) good.push(`the only ${word(c)} wire`);
      else { if (same[0] === t) good.push(`the ${word(c)} wire furthest left`); if (same[same.length - 1] === t) good.push(`the ${word(c)} wire furthest right`); }
      // the one next door, named by its colour (and which of that colour, if there are two)
      const name = (k) => { const all = of(col[k]); return all.length === 1 ? `the ${word(col[k])} one` : k === all[0] ? `the left-hand ${word(col[k])}` : k === all[all.length - 1] ? `the right-hand ${word(col[k])}` : ''; };
      if (t > 0 && name(t - 1)) good.push(`the wire just right of ${name(t - 1)}`);
      if (t < NW - 1 && name(t + 1)) good.push(`the wire just left of ${name(t + 1)}`);
      if (good.length && r() < 0.8) return pick(good);
      return r() < 0.5 ? `the ${ord(t)} wire from the left` : `the ${ord(NW - 1 - t)} wire from the right`;
    };
    const order = shuffled([...Array(NW).keys()], r).slice(0, NC), says = order.map(clue);
    let n = 0, over = false;
    make(el, `<p class="mzhint">Cut the wires exactly as the note says. Read the <b>word</b>, not its colour. A wrong wire costs a life.</p><div class="mzcount"></div><div class="mznote"></div><div class="mzbomb">${col.map((c, i) => `<button class="mzwire" data-i="${i}" style="--wc:${WIRES[c][1]}" aria-label="${WIRES[c][0]} wire"><i></i></button>`).join('')}</div>`);
    const note = el.querySelector('.mznote'), count = el.querySelector('.mzcount');
    const say = () => { count.textContent = `💣 Cut ${n + 1} of ${NC}`; note.innerHTML = 'Cut ' + says[n]; };
    el.querySelectorAll('.mzwire').forEach((b) => b.onpointerdown = (e) => {
      e.preventDefault(); const i = +b.dataset.i; if (over || b.classList.contains('cut')) return;
      if (i !== order[n]) { b.classList.remove('wrong'); void b.offsetWidth; b.classList.add('wrong'); buzz(200); return onMiss(); }
      b.classList.add('cut'); n++; buzz(40); onProgress(n / NC);
      if (n >= NC) { over = true; count.textContent = '✅ Defused!'; note.textContent = 'The ticking stops.'; return onDone(); }
      say();
    });
    say();
    return { destroy() {} };
  }

  // ------------------------------------------------------------------ the Crystal Dome
  /** secs long: gold tokens +50, silver -50. onScore(points) as they are tapped, onDone(points) at the end. */
  function dome(el, { seed, secs, onScore, onDone }) {
    const r = rng(seed);
    let left = secs, gold = 0, silver = 0, over = false, said = 0;
    const score = () => Math.max(0, (gold - silver) * 50);
    const token = (bad) => ({ x: 24 + r() * 312, y: 24 + r() * 432, vx: (r() - 0.5) * 260, vy: (r() - 0.5) * 260, bad });
    const tokens = [...Array.from({ length: 8 }, () => token(false)), ...Array.from({ length: 6 }, () => token(true))];
    make(el, '<p class="mzhint">Tap the <b>gold</b> tokens: +50 each. Silver ones take 50 off!</p>');
    const { c, g, at } = board(el, 'dome');
    c.onpointerdown = (e) => {
      if (over) return; e.preventDefault(); const p = at(e);
      let i = -1, best = 32; tokens.forEach((t, k) => { const d = t.away > 0 ? 1e9 : Math.hypot(t.x - p.x, t.y - p.y); if (d < best) { best = d; i = k; } });
      if (i < 0) return;
      const t = tokens[i]; if (t.bad) { silver++; buzz(150); } else { gold++; buzz(20); }
      tokens[i] = { ...token(t.bad), y: 20, away: 1 }; onScore(score());
    };
    const stop = loop(el, (dt) => {
      if (!over) {
        left -= dt; said += dt;
        for (const t of tokens) { if (t.away > 0) { t.away -= dt; continue; } t.x += t.vx * dt; t.y += t.vy * dt; t.vx += (r() - 0.5) * 500 * dt; t.vy += (r() - 0.5) * 500 * dt; t.vx = Math.max(-170, Math.min(170, t.vx)); t.vy = Math.max(-170, Math.min(170, t.vy)); if (t.x < 18 || t.x > 342) t.vx = t.x < 18 ? Math.abs(t.vx) : -Math.abs(t.vx); if (t.y < 18 || t.y > 462) t.vy = t.y < 18 ? Math.abs(t.vy) : -Math.abs(t.vy); }
        if (left <= 0) { left = 0; over = true; onDone(score()); }
      }
      g.fillStyle = '#0d0b2b'; g.fillRect(0, 0, 360, 480);
      for (const t of tokens) { if (t.away > 0) continue; g.fillStyle = t.bad ? '#c9ced8' : '#ffd60a'; g.beginPath(); g.arc(t.x, t.y, 17, 0, 7); g.fill(); g.strokeStyle = t.bad ? '#8b93a3' : '#c08a00'; g.lineWidth = 3; g.stroke(); }
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = 'rgba(255,255,255,.92)'; g.font = '900 44px sans-serif';
      g.fillText(over ? `${score()} points!` : Math.ceil(left) + 's', 180, over ? 240 : 30);
      if (!over) { g.font = '900 20px sans-serif'; g.fillText(`${score()}`, 180, 462); }
    });
    return { destroy: stop };
  }

  /** Drawbridge Winch's red light, green light, from the seed so the screen and every phone agree. sec = seconds since the start. */
  const light = (seed, sec) => { const r = rng(seed); let t = 0; for (let i = 0; i < 60; i++) { const go = 3 + r() * 3, stop = 1.2 + r() * 1.2; if (sec < t + go) return true; t += go; if (sec < t + stop) return false; t += stop; } return true; };

  // ------------------------------------------------------------------ three locks in a row
  // Each named game is a chain: [puzzle, how hard, what the lock is called]. The sizes aim for an average player
  // finishing with 10 to 20 seconds of the two minutes left; change them here to make a game easier or harder.
  const CHAINS = {
    steady: [[key, { keys: 3 }, 'Find the gate keys'], [steady, { half: 22 }, 'The passage'], [steady, { half: 17 }, 'The narrow passage']],
    key: [[pairs, { n: 6 }, 'Temple stones'], [lock, {}, 'The stone chest'], [key, { keys: 4 }, 'The hidden keys']],
    pairs: [[key, { keys: 3 }, 'Find the keys'], [steady, { half: 23 }, 'Carry them through'], [pairs, { n: 8 }, 'The temple stones']],
    lock: [[needle, { hits: 5 }, 'Loosen the winches'], [archery, { hits: 5 }, 'Shoot the seals'], [lock, { max: 8 }, 'The great chest']],
    needle: [[stacker, { need: 7 }, 'Build the steps'], [lock, {}, 'The gatehouse code'], [needle, { hits: 8 }, 'The drawbridge']],
    archery: [[needle, { hits: 5 }, 'Wind the bow'], [steady, { half: 23 }, 'Through the dungeon'], [archery, { hits: 9 }, 'The archery range']],
    pipes: [[pump, { need: 10 }, 'Raise steam'], [stacker, { need: 8 }, 'Stack the fuel'], [pipes, { W: 5, H: 5 }, 'The great pipes']],
    pump: [[pipes, { W: 4, H: 4 }, 'Fix the pipes'], [needle, { hits: 6 }, 'Set the valves'], [pump, { need: 24 }, 'Fill the boiler']],
    stacker: [[pipes, {}, 'Open the water'], [pump, { need: 10 }, 'Power the crane'], [stacker, { need: 10 }, 'Stack the crates']],
    lights: [[catcher, { need: 30 }, 'Gather power cells'], [laser, {}, 'Reach the console'], [lights, { rounds: [4, 5, 6] }, 'The light code']],
    catch: [[lights, {}, 'Wake the ship'], [laser, {}, 'Cross the bay'], [catcher, { need: 38 }, 'Catch the crystals']],
    laser: [[lights, {}, 'Disarm the panel'], [catcher, { need: 18 }, 'Charge the suit'], [laser, { beams: 6, crossings: 2 }, 'There and back']],
    // the warm-up's own games: shorter clocks and three lives (assets/maze-phone.js counts them)
    x_snake: [[steady, { half: 20 }, 'The first passage'], [steady, { half: 15 }, 'The snake passage']],
    x_floor: [[floor, { w: 4, h: 5 }, 'The outer floor'], [floor, { w: 5, h: 6 }, 'The inner floor']],
    x_butts: [[needle, { hits: 3, widths: [0.18, 0.13, 0.09], speeds: [0.65, 0.9, 1.15] }, 'Lower the drawbridge'], [archery, { hits: 4 }, 'The archery butts']],
    x_seals: [[spot, {}, 'Find the fakes']],
    x_bombs: [[wires, { wires: 6, cuts: 4 }, 'The first charge'], [wires, { wires: 8, cuts: 5 }, 'The big one']],
    x_crane: [[stacker, { need: 8, strict: 0.6 }, 'Stack the crates']],
    x_vault: [[laser, { beams: 5 }, 'The outer vault'], [laser, { beams: 6, crossings: 2 }, 'Grab it and get out']],
    x_reactor: [[lights, { grow: [3, 10] }, 'The reactor code']],
    x_sphinx: [[riddle, { set: 0 }, 'Answer the idol']],
    x_wizard: [[riddle, { set: 1 }, 'Answer the wizard']],
  };
  /** Runs a chain: one lock at a time, each opening the next. opts.start carries on from a lock already opened. */
  function chain(id, el, { seed, onProgress, onDone, onMiss, start = 0 }) {
    const locks = CHAINS[id], N = locks.length;
    let i = Math.max(0, Math.min(N - 1, start)), part = null, timer = null;
    make(el, '<div class="mzlocks"></div><div class="mzstageh"></div>');
    const head = el.querySelector('.mzlocks'), stage = el.querySelector('.mzstageh');
    const show = () => {
      const [fn, opts, title] = locks[i];
      head.innerHTML = `<span>${locks.map((_, k) => (k < i ? '🔓' : '🔒')).join(' ')}</span><b>${N > 1 ? `Lock ${i + 1} of ${N}: ` : ''}${title}</b>`;
      const box = document.createElement('div'); box.className = 'mzpart'; box.dataset.part = fn.name; box.dataset.lock = i; stage.innerHTML = ''; stage.appendChild(box);
      part = fn(box, { ...opts, seed: seed + i * 101, onProgress: (p) => onProgress((i + Math.min(p, 0.97)) / N), onDone: opened, onMiss });
    };
    function opened() {
      i++;
      if (i >= N) { onProgress(1); return onDone(); }
      onProgress(i / N); buzz([60, 40, 120]);
      timer = setTimeout(() => {
        part?.destroy(); stage.innerHTML = `<div class="mzopened"><div>🔓</div><b>Lock ${i} open!</b><span>Next: ${locks[i][2]}</span></div>`;
        timer = setTimeout(show, 1300);
      }, 350);
    }
    show();
    return { destroy: () => { clearTimeout(timer); part?.destroy(); } };
  }

  const G = (zone, name, icon, how, id) => ({ zone, name, icon, secs: 120, how, locks: CHAINS[id].length, mount: (el, opts) => chain(id, el, opts) });
  // team games: played on the big screen with the phones as controllers (assets/maze-team.js), one crystal between the teams
  const T = (zone, name, icon, secs, how) => ({ zone, name, icon, secs, how, team: true });
  // warm-up games: kept out of the night maker (warm: true)
  const W = (zone, name, icon, kind, secs, how, id) => ({ zone, name, icon, kind, secs, how, warm: true, locks: CHAINS[id].length, mount: (el, opts) => chain(id, el, opts) });
  const GAMES = {
    x_snake: W('aztec', 'Snake Passage', '🐍', 'Skill', 40, 'Drag the stone through two twisting passages. Touch a wall and you lose a life.', 'x_snake'),
    x_floor: W('aztec', 'Temple Floor', '👣', 'Mystery', 50, 'Remember which stones are safe and walk across, twice.', 'x_floor'),
    x_butts: W('medieval', 'The Archer', '🏹', 'Skill', 45, 'Stop the needle three times: the green shrinks and the needle speeds up. Then hit a moving target four times.', 'x_butts'),
    x_seals: W('medieval', 'Impostor Seals', '🔍', 'Mystery', 40, 'Five walls of seals, one fake on each. A wrong tap costs a life.', 'x_seals'),
    x_bombs: W('industrial', 'Bomb Bay', '💣', 'Mental', 60, 'Cut the wires in the order the notes say. The colour words are printed to fool you.', 'x_bombs'),
    x_crane: W('industrial', 'Crate Crane', '📦', 'Physical', 35, 'Stack eight crates. A miss, or a crate hanging mostly off, costs a life.', 'x_crane'),
    x_vault: W('futuristic', 'Laser Vault', '🚨', 'Physical', 45, 'Get past the lasers, grab the crystal and get back out. Every zap costs a life.', 'x_vault'),
    x_reactor: W('futuristic', 'Reactor Code', '🚥', 'Mental', 100, 'Repeat the lights. The same code grows by one each time: get all ten right to win. A slip costs a life.', 'x_reactor'),
    x_sphinx: W('aztec', 'The Stone Idol', '🗿', 'Mystery', 60, 'Answer three riddles from the idol. A wrong answer costs a life.', 'x_sphinx'),
    x_wizard: W('medieval', 'The Wizard\'s Door', '🧙', 'Mental', 60, 'Three riddles open the wizard\'s door. A wrong answer costs a life.', 'x_wizard'),
    steady: G('aztec', 'Steady Hand', '✋', 'Three locks: find the gate keys, then two passages to drag through without touching the walls.', 'steady'),
    key: G('aztec', 'Hidden Key', '🗝️', 'Three locks: match the temple stones, crack the chest, then find the hidden keys.', 'key'),
    pairs: G('aztec', 'Temple Pairs', '🗿', 'Three locks: find the keys, carry them through the passage, then match the temple stones.', 'pairs'),
    lock: G('medieval', 'Code Lock', '🔐', 'Three locks: loosen the winches, shoot the seals, then crack the great chest.', 'lock'),
    needle: G('medieval', 'Stop the Needle', '⚙️', 'Three locks: build the steps, crack the gatehouse code, then lower the drawbridge.', 'needle'),
    archery: G('medieval', 'Archery', '🏹', 'Three locks: wind the bow, get through the dungeon, then hit the moving targets.', 'archery'),
    pipes: G('industrial', 'Pipes', '🔧', 'Three locks: raise steam, stack the fuel, then join the great pipes.', 'pipes'),
    pump: G('industrial', 'Pump It', '💨', 'Three locks: fix the pipes, set the valves, then fill the boiler.', 'pump'),
    stacker: G('industrial', 'Crate Stacker', '📦', 'Three locks: open the water, power the crane, then stack the crates.', 'stacker'),
    lights: G('futuristic', 'Copy the Lights', '🚥', 'Three locks: gather power cells, get past the lasers, then repeat the light code.', 'lights'),
    catch: G('futuristic', 'Crystal Catch', '🧺', 'Three locks: wake the ship, cross the laser bay, then catch the falling crystals.', 'catch'),
    laser: G('futuristic', 'Laser Run', '🚨', 'Three locks: disarm the panel, charge the suit, then cross the lasers there and back.', 'laser'),
    dome: { zone: 'dome', name: 'The Crystal Dome', icon: '💎', secs: DOME_BASE, how: `Your time is ${DOME_BASE} seconds plus ${DOME_PER} for every crystal you won. Tap gold tokens, dodge silver.`, mount: dome },
    pick: T('teams', 'Pick your team', '🤝', 30, 'Tap a colour on your phone to join that team for the night.'),
    order: T('aztec', 'Idol Order', '🗿', 120, 'TEAM GAME. Five rounds. Your idols are on your phone. Tap them in the order shown on the big screen: shout for each other! A wrong one restarts the round.'),
    winch: T('medieval', 'Drawbridge Winch', '🏰', 120, 'TEAM GAME. Tap to wind your drawbridge up. PULL on green, HOLD on red, or it slips back. First to the top wins.'),
    valves: T('industrial', 'Pressure Valves', '♨️', 120, 'TEAM GAME. Some of you pump, some vent. Keep your team’s needle in the green for 45 seconds.'),
    drone: T('futuristic', 'Drone Run', '🛸', 120, 'TEAM GAME. Half steer left, half steer right. Catch 30 crystals with your drone and dodge the bombs.'),
  };
  return { ZONES, GAMES, DOME_BASE, DOME_PER, rng, light, lock };
})();

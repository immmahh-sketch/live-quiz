/* Let's Quiz: the CHRISTMAS look for the Christmas Day night, on the host screen and the phones (December 2026).
 * XMTheme.on(true) dresses the page: Christmas colours (html[data-brand="xmas"] in assets/xmas.css), a string of twinkling lights across the top, a Christmas tree in each bottom corner
 * (host) or on the quiet screens (phone), and snow that falls lightly all the time with a heavier flurry now and then. XMTheme.on(false) takes it all away.
 * The host calls it from applyBrand() when the quiz is set to the 'xmas' brand; a phone calls it when the game it is in is a Christmas Day one. */
const XMTheme = (() => {
  let active = false, root = null, cv = null, ctx = null, raf = 0, flakes = [], W = 0, H = 0, last = 0, flurryUntil = 0, nextFlurry = 0, phone = false;
  const BULBS = ['#ff3b3b', '#ffd23f', '#3bd16f', '#3b9dff'];
  const tree = (cls) => `<svg class="xmtree ${cls}" viewBox="0 0 100 130" aria-hidden="true">
    <rect x="44" y="108" width="12" height="18" rx="2" fill="#6b3f1f"/>
    <path d="M50 8 L84 52 H66 L92 86 H70 L98 112 H2 L30 86 H8 L34 52 H16Z" fill="#14803f" stroke="#0b5a2b" stroke-width="2" stroke-linejoin="round"/>
    <path d="M50 8 L70 36 L30 36Z" fill="#1d9a4f" opacity=".55"/>
    <polygon points="50,0 54,9 63,9 56,15 59,24 50,18 41,24 44,15 37,9 46,9" fill="#ffd23f"/>
    ${[[38, 44], [62, 50], [28, 78], [52, 74], [74, 82], [40, 100], [68, 104], [20, 104]].map(([x, y], i) => `<circle class="b b${i % 4}" cx="${x}" cy="${y}" r="3.6" fill="${BULBS[i % 4]}"/>`).join('')}</svg>`;
  const garland = () => {
    const n = 22, w = 1000, pts = Array.from({ length: n + 1 }, (_, i) => { const x = i * (w / n), y = 14 + Math.sin(i / n * Math.PI * 4) * 0 + (i % 2 ? 4 : 0); return [x, y]; });
    let d = `M0 6`; for (let i = 0; i < n; i += 2) d += ` Q${(i + 1) * (w / n)} 30 ${(i + 2) * (w / n)} 6`;
    return `<svg class="xmgarland" viewBox="0 0 ${w} 44" preserveAspectRatio="none" aria-hidden="true"><path d="${d}" fill="none" stroke="#134b2d" stroke-width="3"/><path d="${d}" fill="none" stroke="#1f8a4c" stroke-width="1.2" stroke-dasharray="3 5"/>
      ${Array.from({ length: n }, (_, i) => { const t = (i + 0.5) / n, seg = Math.floor(t * (n / 2)), u = (t * (n / 2)) - seg, x0 = seg * 2 * (w / n), x1 = x0 + w / n, x2 = x0 + 2 * (w / n), y = (1 - u) * (1 - u) * 6 + 2 * (1 - u) * u * 30 + u * u * 6, x = (1 - u) * (1 - u) * x0 + 2 * (1 - u) * u * x1 + u * u * x2; return `<circle class="xmbulb" cx="${x.toFixed(1)}" cy="${(y + 5).toFixed(1)}" r="6.5" fill="${BULBS[i % 4]}" style="animation-delay:${(i * 0.37 % 1.8).toFixed(2)}s"/>`; }).join('')}</svg>`;
  };
  function build() {
    if (root) return;
    root = document.createElement('div'); root.id = 'xmtheme'; root.className = 'xmtheme';
    root.innerHTML = `${garland()}<div class="xmtrees">${tree('l')}${tree('r')}</div><canvas class="xmsnow"></canvas>`;
    document.body.appendChild(root); cv = root.querySelector('canvas'); ctx = cv.getContext('2d');
    addEventListener('resize', size); size();
  }
  function size() { if (!cv) return; const r = devicePixelRatio > 1.5 ? 1.5 : devicePixelRatio || 1; W = innerWidth; H = innerHeight; cv.width = W * r; cv.height = H * r; cv.style.width = W + 'px'; cv.style.height = H + 'px'; ctx.setTransform(r, 0, 0, r, 0, 0); }
  const flake = (top) => ({ x: Math.random() * W, y: top ? -10 : Math.random() * H, r: 1.2 + Math.random() * 3, v: 25 + Math.random() * 55, s: Math.random() * Math.PI * 2, a: 0.45 + Math.random() * 0.5 });
  function frame(now) {
    if (!active) return;
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (!nextFlurry) nextFlurry = now + 15000 + Math.random() * 25000;
    if (now > nextFlurry) { flurryUntil = now + 9000 + Math.random() * 6000; nextFlurry = flurryUntil + 40000 + Math.random() * 50000; }
    const flurry = now < flurryUntil, calm = phone ? 14 : 28, busy = phone ? 90 : 190, want = flurry ? busy : calm;
    while (flakes.length < want) flakes.push(flake(true));
    ctx.clearRect(0, 0, W, H); ctx.fillStyle = '#fff';
    for (let i = flakes.length - 1; i >= 0; i--) {
      const f = flakes[i]; f.y += f.v * dt * (flurry ? 1.6 : 1); f.x += Math.sin(now / 900 + f.s) * 18 * dt + (flurry ? 40 * dt : 0);
      if (f.y > H + 10 || f.x > W + 20) { if (flakes.length > want) { flakes.splice(i, 1); continue; } f.y = -10; f.x = Math.random() * W; }
      ctx.globalAlpha = f.a; ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, 6.283); ctx.fill();
    }
    raf = requestAnimationFrame(frame);
  }
  return {
    on(v, opts = {}) {
      phone = !!opts.phone;
      if (v && !active) { active = true; build(); document.documentElement.classList.add('xmasday'); last = performance.now(); cancelAnimationFrame(raf); raf = requestAnimationFrame(frame); }
      else if (!v && active) { active = false; cancelAnimationFrame(raf); root?.remove(); root = cv = ctx = null; flakes = []; document.documentElement.classList.remove('xmasday'); }
      if (active) { root.classList.toggle('phone', phone); document.body.classList.toggle('xmtrees-on', opts.trees !== false); }
    },
    isOn: () => active,
  };
})();

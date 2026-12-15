/* Let's Quiz: CHRISTMAS DAY, the elf's sound effects (December 2026), made with Web Audio so there are no files to load.
 * XMSFX.render(ac, out, name) plays one on any AudioContext into any node: the host passes its own sound bus (so the quiz call hears it too), a phone passes its context.
 * Names: run (he runs across, little feet and sleigh bells), peek (a sneaky pop and a giggle), spot (a magic twinkle: he is about to appear), pop (he appears on your phone),
 *        tap (caught him: a ding and a giggle), win (he has struck: a mischievous laugh), sad (he is disappointed: a wobbling wah-wah), jingle (just the bells). */
const XMSFX = (() => {
  const rnd = (a, b) => a + Math.random() * (b - a);
  /** One note: a sine, triangle, square or saw that can slide from f to f2, with a quick attack and a smooth fade. */
  function tone(ac, out, o) {
    const t = ac.currentTime + (o.t || 0), dur = o.dur || 0.12, osc = ac.createOscillator(), g = ac.createGain();
    osc.type = o.type || 'sine'; osc.frequency.setValueAtTime(o.f, t); if (o.f2) osc.frequency.exponentialRampToValueAtTime(o.f2, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(o.vol || 0.15, t + (o.attack || 0.006)); g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    let node = g; if (o.lp) { const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = o.lp; g.connect(f); node = f; }
    osc.connect(g); node.connect(out); osc.start(t); osc.stop(t + dur + 0.05);
  }
  /** A burst of noise (a footstep, a pop), filtered. */
  function puff(ac, out, o) {
    const t = ac.currentTime + (o.t || 0), dur = o.dur || 0.05, n = Math.max(1, Math.floor(ac.sampleRate * dur)), buf = ac.createBuffer(1, n, ac.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    const src = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain(); src.buffer = buf; f.type = o.type || 'lowpass'; f.frequency.value = o.freq || 900; g.gain.value = o.vol || 0.2;
    src.connect(f); f.connect(g); g.connect(out); src.start(t);
  }
  /** Sleigh bells: lots of tiny high tings, scattered over `span` seconds. */
  const bells = (ac, out, t0, n, span, vol = 0.07) => { for (let i = 0; i < n; i++) { const f = rnd(2600, 4600); tone(ac, out, { f, t: t0 + rnd(0, span), dur: rnd(0.16, 0.3), type: 'triangle', vol: vol * rnd(0.6, 1) }); tone(ac, out, { f: f * 2.41, t: t0 + rnd(0, span), dur: 0.12, vol: vol * 0.4 }); } };
  /** A little giggle: a stutter of quick squeaky notes. */
  const giggle = (ac, out, t0, vol = 0.1, high = 1) => { for (let i = 0; i < 6; i++) tone(ac, out, { f: (700 + (i % 2 ? 220 : 0) + i * 25) * high, f2: (900 + (i % 2 ? 260 : 0)) * high, t: t0 + i * 0.095, dur: 0.07, type: 'triangle', vol, lp: 3200 }); };
  const feet = (ac, out, t0, secs, vol = 0.16) => { for (let t = 0; t < secs; t += 0.115) puff(ac, out, { t: t0 + t, dur: 0.045, freq: t % 0.23 < 0.115 ? 700 : 1100, vol: vol * (t % 0.23 < 0.115 ? 1 : 0.7) }); };
  const twinkle = (ac, out, t0) => { [1319, 1568, 1976, 2349, 2637, 3136].forEach((f, i) => tone(ac, out, { f, t: t0 + i * 0.07, dur: 0.5, vol: 0.09, type: 'sine' })); };
  const SOUNDS = {
    run: (ac, out) => { feet(ac, out, 0.05, 4.2); bells(ac, out, 0, 26, 4.2); giggle(ac, out, 0.5, 0.09); giggle(ac, out, 3, 0.09, 1.12); },
    peek: (ac, out) => { tone(ac, out, { f: 300, f2: 900, dur: 0.12, type: 'sine', vol: 0.16 }); puff(ac, out, { t: 0.1, dur: 0.05, freq: 1500, vol: 0.12, type: 'bandpass' }); bells(ac, out, 0.15, 6, 0.5); giggle(ac, out, 0.7, 0.1, 1.15); tone(ac, out, { f: 900, f2: 280, t: 4, dur: 0.18, vol: 0.14 }); },
    spot: (ac, out) => { twinkle(ac, out, 0); bells(ac, out, 0.1, 14, 1.2, 0.08); giggle(ac, out, 0.9, 0.1); },
    pop: (ac, out) => { tone(ac, out, { f: 250, f2: 1000, dur: 0.1, vol: 0.18 }); puff(ac, out, { t: 0.08, dur: 0.04, freq: 1800, vol: 0.14, type: 'bandpass' }); bells(ac, out, 0.1, 8, 0.6, 0.08); },
    tap: (ac, out) => { tone(ac, out, { f: 1175, dur: 0.35, vol: 0.18 }); tone(ac, out, { f: 1568, t: 0.1, dur: 0.5, vol: 0.18 }); giggle(ac, out, 0.28, 0.12, 1.2); bells(ac, out, 0.1, 10, 0.5); },
    win: (ac, out) => { for (let i = 0; i < 4; i++) tone(ac, out, { f: 760 - i * 55, f2: 560 - i * 55, t: i * 0.19, dur: 0.15, type: 'sawtooth', vol: 0.11, lp: 2200 }); bells(ac, out, 0.1, 18, 1.1, 0.08); twinkle(ac, out, 0.8); },
    sad: (ac, out) => { tone(ac, out, { f: 520, f2: 380, dur: 0.45, type: 'triangle', vol: 0.15, lp: 2000 }); tone(ac, out, { f: 420, f2: 280, t: 0.5, dur: 0.7, type: 'triangle', vol: 0.15, lp: 1800 }); tone(ac, out, { f: 6, dur: 0.01, vol: 0.0001 }); },
    jingle: (ac, out) => bells(ac, out, 0, 18, 1.2, 0.09),
  };
  return { names: Object.keys(SOUNDS), render(ac, out, name) { const f = SOUNDS[name]; if (!f) return false; try { f(ac, out); return true; } catch (e) { console.error('XMSFX', name, e); return false; } } };
})();

/* Let's Quiz phones: CHRISTMAS DAY (November 2026), the phone half of assets/xmas.js.
 *  - 🍽 Your dish: the items greyed out until you collect them (each pops onto the dish), the ketchup beside it, what is still up for grabs, your family
 *    character with its quirk and power, and everyone else's dishes.
 *  - The item up for grabs on each question, in a chip under the top bar.
 *  - The surprises: PINCH (pick an item to nick), SPOT THE ELF (tap him), the elf's swap, Uncle Keith, the board-game row, the dinner table, the end.
 * Loaded before play.html's own script (after party-phone.js). Everything is drawn over the app (fixed layers), so the usual screens carry on underneath.
 * State arrives as s.xm; the phone sends {op: 'power' | 'pinch' | 'elf' | 'swap'} on the 'xm' channel event; the host answers a refusal on 'xmno'. */

const XPM = LQ.XMAS;
const XP = { prev: null, seq: -1, flashN: undefined, waveN: undefined, bellFor: '', hidden: '', screenKey: '', sel: {}, pw: {}, charSeen: false, elfAt: 0, gainT: null, tick: null };
const xpMe = () => P.state?.xm;
const xpHave = (s, pid = P.pid) => new Set(s.xm.plates?.[pid] || []);
const xpPl = (s, pid) => s.xm.players?.find((p) => p.pid === pid);
const xpNm = (s, pid) => xpPl(s, pid)?.name || 'someone';
const xpDishes = XPM.ITEMS.filter((i) => !i.ketchup && i.k !== 'turkey');
const xpSeenKey = () => 'lq_xm_' + (P.code || '') + '_char';
const xpSeen = () => { try { return localStorage.getItem(xpSeenKey()) === '1'; } catch { return false; } };
const xpMark = () => { try { localStorage.setItem(xpSeenKey(), '1'); } catch {} };
const xpCount = (s, pid = P.pid) => XPM.ITEMS.filter((i) => xpHave(s, pid).has(i.k)).length;

/** The dish: turkey in the middle, the eight other items round the rim, the ketchup beside it. `fresh`/`lost` are the keys that just came or went. */
function xpPlateHtml(s, pid = P.pid, fresh = [], lost = []) {
  const have = xpHave(s, pid), slot = (i, x, y, big) => `<div class="xpslot ${big ? 'big' : ''} ${have.has(i.k) ? 'got' : ''} ${fresh.includes(i.k) ? 'new' : ''} ${lost.includes(i.k) ? 'lost' : ''}" style="left:${x}%;top:${y}%" title="${esc(i.name)}">${XPM.ico(i)}<small>${esc(i.name.split(' ')[0])}</small></div>`;
  const ring = xpDishes.map((i, n) => { const a = (-90 + n * 360 / xpDishes.length) * Math.PI / 180; return slot(i, (50 + 37 * Math.cos(a)).toFixed(1), (50 + 37 * Math.sin(a)).toFixed(1)); }).join('');
  const k = XPM.item('ketchup');
  return `<div class="xpplate"><div class="xprim"></div>${slot(XPM.item('turkey'), 50, 50, true)}${ring}</div>
    <div class="xpketchup"><span class="k ${have.has('ketchup') ? 'got' : ''} ${fresh.includes('ketchup') ? 'new' : ''}">${XPM.ico(k)}</span><span>${have.has('ketchup') ? 'Ketchup: yours!' : 'Ketchup: win it on a ketchup question. It can never be stolen'}</span></div>`;
}
const xpMiniHtml = (s, skipMe) => `<div class="xpmini">${(s.xm.players || []).filter((p) => !(skipMe && p.pid === P.pid)).sort((a, b) => xpCount(s, b.pid) - xpCount(s, a.pid)).map((p) => `<div class="r"><span>${esc(p.emoji || '🙂')}</span><span class="n">${esc(p.name)}${p.pid === P.pid ? ' (you)' : ''}</span><span class="is">${XPM.ITEMS.map((i) => `<i class="${xpHave(s, p.pid).has(i.k) ? 'on' : ''}">${XPM.ico(i)}</i>`).join('')}</span><b>${xpCount(s, p.pid)}</b></div>`).join('')}</div>`;

// ---------------------------------------------------------------- every state
function xmPhoneAfter(s) {
  const x = s.xm;
  if (!x || P.view || P.teamRole === 'act') { document.body.classList.remove('xpchip-on'); for (const id of ['xpbtn', 'xpchip', 'xpsheet', 'xpfull', 'xpgain', 'xpelf', 'xppick', 'xppicked']) document.getElementById(id)?.remove(); XP.prev = null; xpCutOff(); return; }
  XPM.applyTheme(x.theme); // the host's renamed items/characters for this quiz, if any (settings.xmas.theme)
  if (typeof XMTheme !== 'undefined') { if (LQ.brand().id !== 'xmas') LQ.setBrand('xmas'); XMTheme.on(true, { phone: true, trees: ['lobby', 'final'].includes(s.phase) }); } // the Christmas look
  xpPick(s); xpWatchPlate(s); xpButton(s); xpChip(s); xpScreen(s); xpEvents(s); xpCut(s);
  const sh = document.getElementById('xpsheet'); if (sh && sh.dataset.key !== xpSheetKey(s)) xpSheet(true);
}
// ---------------------------------------------------------------- the lobby: pick your character, in the order players joined
const fmtMs = (ms) => { const t = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); };
/** The elf's sound effects (assets/xmas-sfx.js) on this phone: its own audio context, woken by any tap on the page. */
function xpSfx(name) {
  try {
    const ctx = P.actx || (P.actx = new (window.AudioContext || window.webkitAudioContext)()); if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    if (!P.xsfx) { P.xsfx = ctx.createGain(); P.xsfx.gain.value = 0.9; P.xsfx.connect(ctx.destination); }
    if (typeof XMSFX !== 'undefined') XMSFX.render(ctx, P.xsfx, name);
  } catch {}
}
addEventListener('pointerdown', () => { try { const c = P.actx || (P.actx = new (window.AudioContext || window.webkitAudioContext)()); if (c.state === 'suspended') c.resume().catch(() => {}); } catch {} }, { passive: true });
const xpOrd = (n) => n + (n % 100 > 10 && n % 100 < 14 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th'));
function xpPickOff() { document.getElementById('xppick')?.remove(); document.getElementById('xppicked')?.remove(); clearInterval(XP.pickT); XP.pickT = null; XP.pickKey = ''; }
/** The lobby: tap the family character you want. First come, first served: when somebody has a character, it is gone. The host starts a countdown; at nought anyone who has not chosen is given one. */
function xpPick(s) {
  const x = s.xm, pk = x.pick, me = x.chars?.[P.pid];
  if (s.phase !== 'lobby' || !pk) return xpPickOff();
  const waiting = (x.players || []).map((p) => p.pid).filter((p) => !x.chars?.[p]);
  XP.pickEnd = Date.now() + (pk.ms || 0); XP.pickRun = !!pk.running;
  const clock = () => (pk.running ? `⏱ <b id="xpPickT">${fmtMs(XP.pickEnd - Date.now())}</b> left to choose` : 'The host will start a countdown soon');
  if (me) { // chosen (or dealt): a small reminder while the others finish
    document.getElementById('xppick')?.remove(); clearInterval(XP.pickT); XP.pickT = null; XP.pickKey = '';
    const c = XPM.char(me); if (!c) return;
    let b = document.getElementById('xppicked'); if (!b) { b = document.createElement('div'); b.id = 'xppicked'; b.className = 'xppicked'; document.body.appendChild(b); }
    const h = `<span class="ic">${c.icon}</span><span><b>You're ${esc(c.name)}</b><small>${esc(c.quirk)}</small><small>${waiting.length ? waiting.length + ' still choosing…' : 'Everyone has chosen. Waiting for the host to start.'}</small></span>`;
    if (b.dataset.h !== h) { b.dataset.h = h; b.innerHTML = h; }
    return;
  }
  document.getElementById('xppicked')?.remove();
  const key = [pk.avail.join(), JSON.stringify(pk.taken || {}), XP.pickSel, pk.running].join('|');
  let el = document.getElementById('xppick');
  if (el && XP.pickKey === key) return;
  XP.pickKey = key; if (!pk.avail.includes(XP.pickSel)) XP.pickSel = null;
  const taker = (k) => { const pid = Object.keys(pk.taken || {}).find((p) => pk.taken[p] === k); return pid ? xpNm(s, pid) : ''; };
  const cards = XPM.CHARS.map((c) => { const on = pk.avail.includes(c.k), sel = XP.pickSel === c.k, who = taker(c.k);
    return `<button class="xppc ${on ? 'can' : 'taken'} ${sel ? 'sel' : ''}" data-c="${c.k}"><span class="ic">${c.icon}</span><span class="tx"><b>${esc(c.name)}</b><small>${esc(c.quirk)}</small><small><i>Power:</i> ${esc(c.power)}. ${esc(c.how)}</small></span>${on ? (who ? '<em>Back on offer!</em>' : '') : `<em>${esc(who || 'Taken')} has this one</em>`}</button>`; }).join('');
  const html = `<div class="xpin"><div class="xpbig">Who are you?</div><div class="xpsmall">Pick your family character for Christmas Day. Read them all, then tap the one you want: <b>first come, first served</b>. Once somebody has a character, it is gone, but there are always three to choose from: when one goes, another comes back at random.</div><div class="xppt ${pk.running ? 'mine' : ''}" id="xpPickC">${clock()}</div><div class="xppl">${cards}</div><button class="xpgo" data-ok ${XP.pickSel ? '' : 'disabled'}>${XP.pickSel ? "I'll be " + esc(XPM.char(XP.pickSel).name) : 'Tap a character'}</button></div>`;
  const scroll = el?.querySelector('.xpin')?.scrollTop || 0;
  if (!el) { el = document.createElement('div'); el.id = 'xppick'; el.className = 'xpfull xppick'; document.body.appendChild(el); }
  el.innerHTML = html; const inn = el.querySelector('.xpin'); if (inn) inn.scrollTop = scroll;
  el.querySelectorAll('.xppc.can').forEach((b) => b.onclick = () => { XP.pickSel = b.dataset.c; XP.pickKey = ''; xpPick(P.state); });
  el.querySelector('[data-ok]')?.addEventListener('click', (e) => { if (!XP.pickSel) return; e.target.disabled = true; xpMark(); send('xm', { pid: P.pid, op: 'pick', k: XP.pickSel }); setTimeout(() => { XP.pickKey = ''; if (P.state && !P.state.xm?.chars?.[P.pid]) { XP.pickSel = null; xpPick(P.state); } }, 1500); });
  clearInterval(XP.pickT); XP.pickT = setInterval(() => { const t = document.getElementById('xpPickT'); if (t) t.textContent = fmtMs(XP.pickEnd - Date.now()); }, 500);
}
/** My dish changed: items won pop on (a full-screen moment), items lost shake off. */
function xpWatchPlate(s) {
  const now = [...xpHave(s)];
  if (XP.prev === null) { XP.prev = now; XP.seq = s.xm.seq; return; }
  const gained = now.filter((k) => !XP.prev.includes(k)), lost = XP.prev.filter((k) => !now.includes(k));
  XP.prev = now;
  if (!gained.length && !lost.length) return;
  XP.fresh = gained; XP.lost = lost;
  if (document.getElementById('xpsheet')) { xpSheet(true); return; }
  xpGain(s, gained, lost);
  if (!s.xm.screen) { XP.fresh = []; XP.lost = []; } // with a surprise on screen, its dish does the popping
}
function xpGain(s, gained, lost) {
  document.getElementById('xpgain')?.remove(); clearTimeout(XP.gainT);
  const el = document.createElement('div'); el.id = 'xpgain'; el.className = 'xpgain';
  const names = gained.map((k) => XPM.item(k)).filter(Boolean), gone = lost.map((k) => XPM.item(k)).filter(Boolean), n = xpCount(s), tot = XPM.ITEMS.length;
  const msg = gained.includes('ketchup') ? XPM.ico(XPM.item('ketchup')) + ' THE KETCHUP IS YOURS!' : names.length ? `${names.map((i) => XPM.ico(i) + ' ' + esc(i.name)).join(' and ')} collected!` : '';
  const lostMsg = gone.length ? `😱 ${gone.map((i) => XPM.ico(i) + ' ' + esc(i.name)).join(' and ')} ${gone.length > 1 ? 'have' : 'has'} gone from your ${XPM.W.word}!${s.xm.screen?.line ? '<br><small>' + esc(s.xm.screen.line) + '</small>' : ''}` : '';
  el.innerHTML = `<div class="xpin"><div class="xpbig">${gained.length ? (n === tot ? `🎄 A FULL ${XPM.W.word.toUpperCase()}!` : 'Yum!') : 'Oh no!'}</div>${xpPlateHtml(s, P.pid, gained, lost)}<div class="xpmsg">${msg}${msg && lostMsg ? '<br>' : ''}${lostMsg}</div><div class="xpmeter">${n} of ${tot} on your ${XPM.W.word}</div><div class="xpsmall">Tap to carry on</div></div>`;
  el.onclick = () => { el.remove(); clearTimeout(XP.gainT); };
  document.body.appendChild(el);
  if (gained.length) for (let i = 0; i < 12; i++) { const sp = document.createElement('span'); sp.className = 'xpspark'; sp.textContent = ['✨', '⭐', '🎉'][i % 3]; sp.style.left = 30 + Math.random() * 40 + '%'; sp.style.top = '42%'; sp.style.setProperty('--dx', (Math.random() * 240 - 120) + 'px'); sp.style.setProperty('--dy', (Math.random() * -200 - 20) + 'px'); el.querySelector('.xpin').appendChild(sp); }
  if (navigator.vibrate) try { navigator.vibrate(gained.length ? [60, 40, 120] : [200]); } catch {}
  XP.gainT = setTimeout(() => el.remove(), 4200);
}
function xpButton(s) {
  const x = s.xm, me = x.chars?.[P.pid], can = x.win && !x.used?.[P.pid];
  let b = document.getElementById('xpbtn');
  if (s.phase === 'lobby') { b?.remove(); return; } // nothing on the dish yet: the lobby is for choosing a character
  if (!b) { b = document.createElement('button'); b.id = 'xpbtn'; b.className = 'xpbtn'; b.onclick = () => xpSheet(); document.body.appendChild(b); }
  b.classList.toggle('pow', !!can && !!me);
  b.innerHTML = `🍽 <b>${xpCount(s)}/${XPM.ITEMS.length}</b><small>${can && me ? 'Power ready!' : `Your ${XPM.W.word}`}</small>`;
}
function xpChip(s) {
  const x = s.xm, k = x.cur, show = k && ['typecard', 'countdown', 'question'].includes(s.phase) && !x.screen && !x.cutOn;
  const nk = x.next && !x.screen && !x.cutOn && ['countdown', 'question', 'reveal', 'scoreboard'].includes(s.phase) ? XPM.item(x.next) : null;
  let el = document.getElementById('xpchip');
  document.body.classList.toggle('xpchip-on', !!(show || nk));
  if (!show && !nk) { el?.remove(); return; }
  let html = '', ket = false;
  if (show) {
    const it = XPM.item(k), R = XPM.RARITY[it.rar], left = x.left?.[k] ?? 0, have = xpHave(s).has(k); ket = !!it.ketchup;
    if (it.ketchup) { const nine = XPM.dishes().filter((i) => xpHave(s).has(i.k)).length, full = nine === XPM.dishes().length; html = `${XPM.ico(it)} <b>THE KETCHUP QUESTION</b><small>${have ? 'You already have it!' : full ? 'You have all nine items: get this right and the ketchup is yours!' : `You need all nine items first (you have ${nine}). Answer for points anyway.`}</small>`; }
    else html = `${XPM.ico(it)} <b>Win the ${esc(it.name)}</b><small>${esc(it.cat)} · ${R.stars} ${R.label} · ${esc(R.how)} · ${left} chance${left === 1 ? '' : 's'} left${have ? ' · you already have it' : ''}</small>`;
  }
  if (nk) html += `<small class="xpnext">Coming next: ${XPM.ico(nk)} ${esc(nk.name)} ${XPM.RARITY[nk.rar].stars}${xpHave(s).has(nk.k) ? ' · you have it' : ''}</small>`;
  if (!el) { el = document.createElement('div'); el.id = 'xpchip'; document.body.appendChild(el); }
  el.className = 'xpchip' + (ket ? ' ketchup' : '') + (show ? '' : ' only-next'); if (el.dataset.h !== html) { el.dataset.h = html; el.innerHTML = html; }
}
/** The doorbell, the family's powers being played, the elf waving. */
/** The power cut on a phone. Phones off (a host panel button): black, with a small flashing "keep your phones on" in the corner. In each dark question: the question is hidden and the four answer buttons are plain dark grey boxes, so you have to read the answers off the big screen — unless this phone is in one-screen mode, where it finds its own letters instead (xpTorchStart below). */
function xpCutOff() { document.getElementById('xpblack')?.remove(); document.getElementById('xpcutbadge')?.remove(); document.body.classList.remove('xp-off', 'xp-cutq', 'xp-cutq-torch'); xpTorchOff(); }
function xpBlink() { const el = document.createElement('div'); el.className = 'xpblink'; document.body.appendChild(el); setTimeout(() => el.remove(), 1000); if (navigator.vibrate) try { navigator.vibrate([40, 60, 40]); } catch {} }
// ---------------------------------------------------------------- one-screen mode's own torch
// The same idea as the shared screen's (assets/xmas-cut.js xmTorchStart): wanders the dark question and its answers,
// weaving well up and down so it never just glides along a line and reveals it all on the way through, guaranteeing
// every letter of the question within 10s and every letter of the answers within 20s. Run locally on this phone —
// there's no shared screen for it to show on instead, and no need for every phone's beam to be in the same place.
const XPT = { raf: 0, qid: '', letters: [] };
function xpTorchOff() { cancelAnimationFrame(XPT.raf); XPT.raf = 0; XPT.qid = ''; }
function xpTorchLetters(text) {
  return String(text || '').split(/(\s+)/).map((w) => (/^\s+$/.test(w) ? ' ' : `<span class="xw">${[...w].map((c) => `<span class="xl">${esc(c)}</span>`).join('')}</span>`)).join('');
}
function xpChainLen(x, y, pts) {
  let total = 0; const rem = pts.slice();
  while (rem.length) { let bi = 0, bd = Infinity; for (let i = 0; i < rem.length; i++) { const d = Math.hypot(rem[i].cx - x, rem[i].cy - y); if (d < bd) { bd = d; bi = i; } } total += bd; x = rem[bi].cx; y = rem[bi].cy; rem.splice(bi, 1); }
  return total;
}
/** s.q is the authoritative source for the text (never scraped from the DOM): render() builds the question's own
 *  .pq/.ans-grid in this same tick, but after this runs — so the actual letter-spanning and measuring is deferred
 *  one frame, by which point they exist. Re-entrant-safe: if the question has already moved on by then, this bails. */
function xpTorchStart(s) {
  cancelAnimationFrame(XPT.raf);
  const qid = s.q.id, qText = s.q.text || '', opts = (s.q.options || []).map((o) => o.text || '');
  XPT.qid = qid; XPT.letters = [];
  requestAnimationFrame(() => {
    if (XPT.qid !== qid) return; // moved on to something else before this ever got going
    const pq = document.querySelector('.pq');
    if (pq) pq.innerHTML = xpTorchLetters(pq.textContent || qText);
    [...document.querySelectorAll('.ans-grid .abtn')].forEach((btn, i) => {
      const shape = btn.querySelector('.shape');
      btn.innerHTML = (shape ? shape.outerHTML : '') + xpTorchLetters(opts[i] ?? '');
    });
    xpTorchRun(qid, pq);
  });
}
function xpTorchRun(qid, pq) {
  const rect = (grp) => (el) => { const r = el.getBoundingClientRect(); return { el, cx: r.left + r.width / 2, cy: r.top + r.height / 2, lit: false, ever: false, grp }; };
  XPT.letters = (pq ? [...pq.querySelectorAll('.xl')] : []).map(rect('q')).concat([...document.querySelectorAll('.ans-grid .xl')].map(rect('a')));
  const W = innerWidth, H = innerHeight;
  const xs = XPT.letters.map((l) => l.cx), ys = XPT.letters.map((l) => l.cy);
  const bx0 = xs.length ? Math.min(...xs) : W * 0.1, bx1 = xs.length ? Math.max(...xs) : W * 0.9;
  const by0 = ys.length ? Math.min(...ys) : H * 0.1, by1 = ys.length ? Math.max(...ys) : H * 0.9;
  let baseX = (bx0 + bx1) / 2, baseY = (by0 + by1) / 2, x = baseX, y = baseY, tx = 0, ty = 0, target = null;
  const t0 = performance.now(); let last = t0; const qDeadline = t0 + 10000, aDeadline = t0 + 20000;
  const R = Math.max(50, Math.min(W, H * 1.6) * 0.06) * 1.3, base = Math.max(W, H) * 0.32, bob = R * 1.9;
  const frame = (now) => {
    if (XPT.qid !== qid || (XPT.letters.length && !XPT.letters[0].el.isConnected)) { XPT.raf = 0; return; }
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    const qPend = XPT.letters.filter((l) => l.grp === 'q' && !l.ever), pend = qPend.length ? qPend : XPT.letters.filter((l) => l.grp === 'a' && !l.ever);
    let speed = base;
    if (pend.length) {
      const timeLeft = Math.max(((qPend.length ? qDeadline : aDeadline) - now) / 1000, 0.05);
      speed = Math.max(base, xpChainLen(baseX, baseY, pend) / timeLeft);
      let bi = 0, bd = Infinity; pend.forEach((l, i) => { const d = Math.hypot(l.cx - baseX, l.cy - baseY); if (d < bd) { bd = d; bi = i; } });
      tx = pend[bi].cx; ty = pend[bi].cy;
    } else {
      if (!target || Math.hypot(tx - baseX, ty - baseY) < 6) { tx = bx0 + Math.random() * (bx1 - bx0); ty = by0 + Math.random() * (by1 - by0); target = true; }
    }
    const dx = tx - baseX, dy = ty - baseY, d = Math.hypot(dx, dy) || 1, step = Math.min(d, speed * dt);
    baseX += dx / d * step; baseY += dy / d * step;
    const settle = Math.min(1, d / (R * 1.6));
    x = baseX + Math.sin(now / 1900) * 8 * settle;
    y = Math.max(by0 - bob * 0.3, Math.min(by1 + bob * 0.3, baseY + (Math.sin(now / 460) * bob + Math.sin(now / 190 + 1.7) * bob * 0.35) * settle));
    for (const l of XPT.letters) { const on = Math.hypot(l.cx - x, l.cy - y) < R; if (on !== l.lit) { l.lit = on; l.el.classList.toggle('lit', on); } if (on) l.ever = true; }
    XPT.raf = requestAnimationFrame(frame);
  };
  XPT.raf = requestAnimationFrame(frame);
}
function xpCut(s) {
  const x = s.xm;
  if (XP.blinkN === undefined) XP.blinkN = x.blink?.n ?? 0;
  else if (x.blink && x.blink.n !== XP.blinkN) { XP.blinkN = x.blink.n; xpBlink(); }
  // dark the whole time the power is out (not just while a dark question is actually up): between the 4 of them, and through grading/reveal/scoreboard too,
  // so nobody's phone flashes red or green — their results for all 4 only show once, together, on the recap after the lights come back
  const off = !!x.phonesOff && !P.view, cutq = !!(x.cutOn && !P.view);
  let badge = document.getElementById('xpcutbadge');
  if ((x.cutOn || off) && !P.view) { if (!badge) { badge = document.createElement('div'); badge.id = 'xpcutbadge'; badge.className = 'xpcutbadge'; badge.innerHTML = '<span>🔦</span><b>Power cut</b><small>keep your phones on!</small>'; document.body.appendChild(badge); } } else badge?.remove();
  let bl = document.getElementById('xpblack');
  if (off) { if (!bl) { bl = document.createElement('div'); bl.id = 'xpblack'; bl.className = 'xpblack'; document.body.appendChild(bl); } } else bl?.remove();
  document.body.classList.toggle('xp-off', off);
  // one-screen mode: find the letters locally instead of just hiding them and relying on a shared screen
  const torch = P.oneScreen && cutq && !off && s.phase === 'question' && s.q && !P.answered[s.q.id];
  if (torch) {
    document.body.classList.remove('xp-cutq'); document.body.classList.add('xp-cutq-torch');
    if (XPT.qid !== s.q.id) xpTorchStart(s);
  } else {
    document.body.classList.remove('xp-cutq-torch'); if (XPT.raf) xpTorchOff();
    document.body.classList.toggle('xp-cutq', cutq && !off);
  }
}
function xpEvents(s) {
  const x = s.xm;
  if (XP.flashN === undefined) XP.flashN = x.flash?.n ?? 0;
  else if (x.flash && x.flash.n !== XP.flashN) { XP.flashN = x.flash.n; if ((s.now || Date.now()) - x.flash.at < 9000) partyFlash({ icon: x.flash.icon, text: `${x.flash.name}: ${x.flash.text}` }); }
  if (XP.waveN === undefined) XP.waveN = x.wave ?? 0;
  else if (x.wave !== XP.waveN) { XP.waveN = x.wave; const e = document.createElement('div'); e.className = 'xpmini-elf'; e.innerHTML = typeof xmElfHtml === 'function' ? xmElfHtml('peek') : '🧝'; e.style.right = (8 + Math.random() * 60) + 'vw'; document.body.appendChild(e); xpSfx('peek'); setTimeout(() => e.remove(), 4000); }
  const bk = x.bell ? s.q?.id || 'q' : '';
  if (bk && bk !== XP.bellFor) { XP.bellFor = bk; partyFlash({ icon: '🔔', text: 'Ding dong! Auntie Maureen is at the door: DOUBLE POINTS on this question!' }); }
  if (!bk) XP.bellFor = '';
}

// ---------------------------------------------------------------- the dish sheet
const xpSheetKey = (s) => [s.xm.seq, s.xm.win, s.xm.used?.[P.pid], s.xm.chars?.[P.pid], s.xm.cur || '', s.xm.screen ? 1 : 0, s.phase === 'question' ? 'q' : ''].join('|');
function xpSheet(refresh) {
  const s = P.state; if (!s?.xm) return;
  const old = document.getElementById('xpsheet'); if (old && !refresh) { old.remove(); return; }
  const x = s.xm, have = xpHave(s), me = XPM.char(x.chars?.[P.pid]), el = old || document.createElement('div');
  el.id = 'xpsheet'; el.className = 'xpsheet'; el.dataset.key = xpSheetKey(s);
  const miss = XPM.ITEMS.filter((i) => !have.has(i.k));
  const list = miss.length ? miss.map((i) => { const R = XPM.RARITY[i.rar], left = x.left?.[i.k] ?? 0; return `<div class="xpli"><span class="ic">${XPM.ico(i)}</span><span class="nm">${esc(i.name)}<br><small>${esc(i.cat)}</small></span><span class="st">${R.stars}<br>${i.ketchup ? 'ketchup questions' : `${left} chance${left === 1 ? '' : 's'} left`}</span></div>`; }).join('') : `<div class="xpli">🎄 Nothing missing: a full ${XPM.W.word}!</div>`;
  const used = x.used?.[P.pid], pwHtml = me ? `<div class="xpchar"><div class="t"><span class="ic">${me.icon}</span><div><b>You are ${esc(me.name)}</b></div></div>
      <p><b>Quirk:</b> ${esc(me.quirk)}</p><p><b>Power:</b> ${esc(me.power)}. ${esc(me.how)}</p>${xpArmed(s)}
      ${used ? '<p class="xpsmall">✅ Power used.</p>' : `<div id="xpPw"></div>`}</div>` : '';
  const cl = x.clock;
  el.innerHTML = `<div class="xpin"><div class="xphead"><b>🍽 Your ${esc(XPM.W.word)}</b><button class="xpclose" data-xc>Close</button></div>
    ${cl ? `<div class="xpday">${cl.icon} ${cl.time} · ${esc(cl.scene)}</div>` : ''}
    ${xpPlateHtml(s, P.pid, XP.fresh || [], XP.lost || [])}
    <div class="xpmeter" style="text-align:center">${xpCount(s)} of ${XPM.ITEMS.length} · every item missing costs 2,000, a full ${XPM.W.word} pays 5,000</div>
    <div class="xplist">${list}</div>${pwHtml}
    <p class="xpsmall" style="margin-top:10px"><b>Everyone's ${esc(XPM.W.word)}s</b></p>${xpMiniHtml(s)}</div>`;
  XP.fresh = []; XP.lost = [];
  if (!old) document.body.appendChild(el);
  el.querySelector('[data-xc]').onclick = () => el.remove();
  el.onclick = (e) => { if (e.target === el) el.remove(); };
  if (me && !used) xpPowerUi(el, s, me);
}
const xpArmed = (s) => { const a = s.xm.armed?.[P.pid]; return a ? `<p class="xpsmall">⏳ Armed: ${a === 'wake' ? 'double points and a guaranteed item on the next item question' : 'insured on the next item question'}.</p>` : s.xm.shield?.[P.pid] ? `<p class="xpsmall">🚪 In your room: safe from thieves and the elf for ${s.xm.shield[P.pid]} more item question${s.xm.shield[P.pid] === 1 ? '' : 's'}.</p>` : ''; };
/** The power button, and whatever it needs: an item, a player, or both. */
function xpPowerUi(el, s, me) {
  const box = el.querySelector('#xpPw'); if (!box) return;
  const can = s.xm.win, others = (s.xm.players || []).filter((p) => p.pid !== P.pid), st = XP.pw;
  const send_ = () => { send('xm', { pid: P.pid, op: 'power', target: st.target || null, k: st.k || null }); XP.pw = {}; XP.pwKey = ''; el.remove(); };
  const why = can ? '' : '<p class="xpsmall">Powers are used between questions: wait for the answer or the scores.</p>';
  const draw = () => {
    let h = why;
    if (me.need === 'item') { const miss = XPM.ITEMS.filter((i) => i.rar === 2 && !xpHave(s).has(i.k)); h += miss.length ? `<div class="xpitems">${miss.map((i) => `<button class="xpitem ${st.k === i.k ? 'sel' : ''}" data-k="${i.k}" ${can ? '' : 'disabled'}>${XPM.ico(i)}</button>`).join('')}</div>` : '<p class="xpsmall">You have every uncommon item already.</p>'; }
    if (me.need === 'target' || me.need === 'steal') h += `<div class="xpwho">${others.map((p) => `<button data-t="${p.pid}" class="${st.target === p.pid ? 'sel' : ''}" ${can ? '' : 'disabled'}>${esc(p.emoji || '🙂')} ${esc(p.name)}</button>`).join('')}</div>`;
    if (me.need === 'steal' && st.target) { const ks = (s.xm.plates?.[st.target] || []).filter((k) => k !== 'ketchup'); h += ks.length ? `<div class="xpitems">${ks.map((k) => `<button class="xpitem ${st.k === k ? 'sel' : ''}" data-k="${k}" ${can ? '' : 'disabled'}>${XPM.ico(XPM.item(k))}${xpHave(s).has(k) ? '<small>💥</small>' : ''}</button>`).join('')}</div><p class="xpsmall">💥 = you already have it, so you smash their copy.</p>` : '<p class="xpsmall">They have nothing you can take.</p>'; }
    const ready = can && (me.need === '' || (me.need === 'item' && st.k) || (me.need === 'target' && st.target) || (me.need === 'steal' && st.target && st.k));
    h += `<button class="xpgo" data-go ${ready ? '' : 'disabled'}>Use ${esc(me.power)}</button>`;
    box.innerHTML = h;
    box.querySelectorAll('[data-t]').forEach((b) => b.onclick = () => { st.target = b.dataset.t; st.k = null; XP.pwKey = 't' + st.target; draw(); });
    box.querySelectorAll('[data-k]').forEach((b) => b.onclick = () => { st.k = b.dataset.k; XP.pwKey = (st.target || '') + st.k; draw(); });
    box.querySelector('[data-go]').onclick = send_;
  };
  draw();
}

// ---------------------------------------------------------------- the surprises (full-screen layers)
function xpScreen(s) {
  const sc = s.xm.screen;
  let el = document.getElementById('xpfull');
  if (sc && ['cut', 'lights'].includes(sc.kind)) { el?.remove(); XP.screenKey = ''; return; }
  if (!sc) { if (el) { el.remove(); } XP.screenKey = ''; XP.hidden = ''; clearInterval(XP.tick); document.getElementById('xpelf')?.remove(); if (!xpSeen() && s.phase !== 'lobby' && s.xm.chars?.[P.pid]) xpCharCard(s); return; }
  document.getElementById('xpgain')?.remove(); document.getElementById('xpsheet')?.remove(); document.getElementById('xpchar')?.remove();
  if (XP.hidden === sc.id) { el?.remove(); return; }
  const key = [sc.id, sc.step, sc.spotter || '', sc.line, XP.sel.a || '', XP.sel.b || '', XP.sel.k || '', XP.sel.t || ''].join('|');
  if (el && XP.screenKey === key) return;
  XP.screenKey = key;
  if (!el) { el = document.createElement('div'); el.id = 'xpfull'; el.className = 'xpfull'; document.body.appendChild(el); }
  const me = s.xm.chars?.[P.pid], c = XPM.CHARS.find((x) => x.k === me);
  const fr = XP.fresh || [], lo = XP.lost || []; XP.fresh = []; XP.lost = [];
  const close = `<button class="xpclose" data-hide style="margin-top:10px">Hide this</button>`;
  let body = '', spot = false;
  const secs = () => `<div class="xpsmall">⏱ <b id="xpCount">${Math.ceil((sc.ms || 0) / 1000)}</b>s</div>`;
  XP.countEnd = Date.now() + (sc.ms || 0);
  if (sc.kind === 'elf') {
    if (sc.step === 'spot' && XP.sfxSpot !== sc.id) { XP.sfxSpot = sc.id; xpSfx('spot'); }
    if (sc.step === 'done' && XP.sfxDone !== sc.id) { XP.sfxDone = sc.id; if (sc.spotter === P.pid) xpSfx(sc.ok ? 'win' : 'sad'); }
  }
  const mineRow = () => { const have = XPM.ITEMS.filter((i) => xpHave(s).has(i.k)); return `<div class="xpsmall xpmine">You already have: ${have.length ? have.map((i) => XPM.ico(i)).join(' ') : 'nothing yet'}<br>An item marked 💥 is one you already have: taking it smashes their copy instead.</div>`; };
  const optBtns = () => { const groups = {}; for (const o of sc.opts || []) (groups[o.pid] = groups[o.pid] || []).push(o); return Object.entries(groups).map(([pid, os]) => `<div class="xpli" style="margin:4px 0"><span class="nm">${esc(xpNm(s, pid))}</span>${os.map((o) => `<button class="xpitem rar${XPM.item(o.k)?.rar || 1} ${o.have ? 'have' : ''}" data-p="${pid}|${o.k}">${XPM.ico(XPM.item(o.k))}${o.have ? '<small>💥</small>' : ''}</button>`).join('')}</div>`).join(''); };
  if (sc.kind === 'pinch' || (sc.kind === 'elf' && sc.step !== 'spot')) {
    const big = sc.kind === 'elf' ? '🧝 YOU SPOTTED HIM!' : `🤚 ${esc(sc.title || 'PINCH!')}`;
    if (sc.step === 'pick' && sc.by === P.pid) body = `<div class="xpbig">${big}</div><div class="xpmsg">${esc(sc.sub || (sc.kind === 'elf' ? `Quick: take an item off somebody's ${XPM.W.word}!` : `You were the quickest finger! Take an item off somebody's ${XPM.W.word}.`))}</div>${secs()}${mineRow()}${optBtns()}`;
    else if (sc.step === 'pick') body = `<div class="xpbig">${sc.kind === 'elf' ? '🧝 SPOTTED!' : '🤚 ' + esc(sc.title || 'PINCH!')}</div><div class="xpmsg">${esc(xpNm(s, sc.by))} ${sc.kind === 'elf' ? 'spotted the elf first and' : 'won the right to take an item and'} is choosing…</div>${secs()}${xpMiniHtml(s)}`;
    else body = `<div class="xpbig">${sc.kind === 'elf' ? '🧝 ' + esc(sc.ok ? (sc.head?.elf?.win || 'THE ELF HAS STRUCK!') : (sc.head?.elf?.lose || 'NOTHING HAPPENED')) : sc.ok ? '🤚 GOTCHA!' : '🛡 FOILED!'}</div><div class="xpmsg">${esc(sc.line)}</div>${xpPlateHtml(s, P.pid, fr, lo)}${close}`;
  } else if (sc.kind === 'elf') {
    spot = true; body = `<div class="xpbig">🧝 ${esc(sc.head?.elf?.spot || 'SPOT THE ELF!')}</div><div class="xpmsg">${esc(sc.head?.elf?.spotBody || `He's hiding somewhere on your screen. Tap him first and you take an item off somebody's ${XPM.W.word}!`)}</div>${secs()}`;
  } else if (sc.kind === 'target') {
    if (sc.step === 'pick' && sc.by === P.pid) body = `<div class="xpbig">😈 THE CHASER WON!</div><div class="xpmsg">Choose a player. A random item comes off their ${XPM.W.word}.</div>${secs()}<div class="xpwho">${(sc.targets || []).map((p) => `<button data-tg="${p}">${esc(xpPl(s, p)?.emoji || '🙂')} ${esc(xpNm(s, p))}</button>`).join('')}</div>`;
    else if (sc.step === 'pick') body = `<div class="xpbig">😈 THE CHASER WON!</div><div class="xpmsg">${esc(xpNm(s, sc.by))} is choosing whose ${XPM.W.word} to raid…</div>${secs()}`;
    else body = `<div class="xpbig">😈 ${sc.ok ? `OFF THE ${XPM.W.word.toUpperCase()}!` : 'FOILED!'}</div><div class="xpmsg">${esc(sc.line)}</div>${xpPlateHtml(s, P.pid, fr, lo)}${close}`;
  } else if (sc.kind === 'nominate') {
    const iWin = (sc.win || []).includes(P.pid), iLose = (sc.lose || []).includes(P.pid);
    if (sc.step === 'pick' && iWin) body = `<div class="xpbig">🏆 YOU WON THE MOST HEXAGONS!</div><div class="xpmsg">Tap an item and it comes off <b>every</b> player on the other team's ${XPM.W.word}. The number is how many of them have it.</div>${secs()}<div class="xpitems">${(sc.items || []).map((o) => `<button class="xpitem rar${XPM.item(o.k)?.rar || 1}" data-n="${o.k}" ${o.n ? '' : 'style="opacity:.35"'}>${XPM.ico(XPM.item(o.k))}<small>${o.n}</small></button>`).join('')}</div>`;
    else if (sc.step === 'pick') body = `<div class="xpbig">🏆 BLOCKBUSTERS</div><div class="xpmsg">${iLose ? 'The other team is choosing an item to take off <b>your whole team</b>…' : 'Whoever won the most hexagons for the winning team is choosing an item to take off the losing team…'}</div>${secs()}`;
    else body = `<div class="xpbig">${sc.ok ? '💥 GONE!' : 'NOTHING TO TAKE'}</div><div class="xpmsg">${esc(sc.line)}</div>${xpPlateHtml(s, P.pid, fr, lo)}${close}`;
  } else if (sc.kind === 'board') {
    const ps = [...(s.xm.players || [])].sort((a, b) => b.score - a.score || xpCount(s, b.pid) - xpCount(s, a.pid)), me = ps.findIndex((p) => p.pid === P.pid);
    body = `<div class="xpbig">🏆 SCOREBOARD</div><div class="xpmsg">${me >= 0 ? `You are ${xpOrd(me + 1)} with ${ps[me].score.toLocaleString('en-GB')} points and ${xpCount(s)} of ${XPM.ITEMS.length} items on your ${XPM.W.word}.` : ''}</div><div class="xpmini">${ps.slice(0, 10).map((p, i) => `<div class="r"><b>${i + 1}</b><span>${esc(p.emoji || '🙂')}</span><span class="n">${esc(p.name)}${p.pid === P.pid ? ' (you)' : ''}</span><b>${p.score.toLocaleString('en-GB')}</b><span>🍽 ${xpCount(s, p.pid)}/${XPM.ITEMS.length}</span></div>`).join('')}</div>${close}`;
  } else if (sc.kind === 'ketchup') {
    const nine = XPM.dishes().filter((i) => xpHave(s).has(i.k)).length, full = nine === XPM.dishes().length, have = xpHave(s).has('ketchup'), nm = (l) => (l || []).map((p) => esc(xpNm(s, p))).join(', ');
    body = `<div class="xpbig">🍅 KETCHUP QUESTION NEXT</div><div class="xpmsg">${have ? 'You already have the ketchup!' : full ? 'You have all nine items: get the next question right and the ketchup is yours!' : `You have ${nine} of 9 items, so you cannot win the ketchup this time. Answer for points anyway.`}</div>${(sc.elig || []).length ? `<div class="xpsmall">In the running: ${nm(sc.elig)}</div>` : `<div class="xpsmall">Nobody has a full ${XPM.W.word} yet.</div>`}${xpMiniHtml(s)}${close}`;
  } else if (sc.kind === 'cutrecap') {
    const log = sc.log || [], mine = log.map((lq, i) => ({ n: i + 1, right: lq.right, r: lq.by?.[P.pid] })), tot = mine.reduce((a, m) => a + (m.r?.points || 0), 0), got = mine.filter((m) => m.r?.correct).length;
    body = `<div class="xpbig">💡 THE LIGHTS ARE BACK ON!</div><div class="xpmsg">You got ${got} of ${log.length} right in the dark · ${tot > 0 ? '+' : ''}${tot.toLocaleString('en-GB')} points</div><div class="xpmini">${mine.map((m) => `<div class="r"><b>Q${m.n}</b><span class="n">${esc(m.right)}</span><span>${m.r?.correct ? '✔' : '✘'}</span></div>`).join('')}</div>${close}`;
  } else if (sc.kind === 'uncle') body = `<div class="xpbig">${esc(sc.head?.uncle || '🧔 UNCLE KEITH')}</div><div class="xpmsg">${esc(sc.line)}</div>${xpPlateHtml(s, P.pid, fr, lo)}${close}`;
  else if (sc.kind === 'monopoly') body = `<div class="xpbig">${esc(sc.head?.monopoly || '🎲 THE BOARD-GAME ROW')}</div><div class="xpmsg">${esc(sc.line)}</div>${close}`;
  else if (sc.kind === 'table') body = `<div class="xpbig">🍽 WHO HAS WHAT</div>${xpPlateHtml(s, P.pid, fr, lo)}${xpMiniHtml(s)}${close}`;
  else if (sc.kind === 'final') {
    const f = s.xm.final?.[P.pid];
    body = `<div class="xpbig">${esc(sc.head?.final || '🎄 THE DINNER IS SERVED')}</div>${xpPlateHtml(s, P.pid, fr, lo)}<div class="xpmsg">${f ? (f.full ? `A FULL ${XPM.W.word.toUpperCase()}! +${f.delta.toLocaleString('en-GB')} points` : `${f.missing} item${f.missing === 1 ? '' : 's'} missing: ${f.delta.toLocaleString('en-GB')} points`) : ''}</div>${xpMiniHtml(s)}${close}`;
  }
  el.className = 'xpfull'; el.innerHTML = `<div class="xpin">${body}</div>`;
  el.querySelector('[data-hide]')?.addEventListener('click', () => { XP.hidden = sc.id; el.remove(); });
  el.querySelectorAll('[data-p]').forEach((b) => b.onclick = () => { const [pid, k] = b.dataset.p.split('|'); send('xm', { pid: P.pid, op: 'pinch', target: pid, k }); b.disabled = true; });
  el.querySelectorAll('[data-tg]').forEach((b) => b.onclick = () => { send('xm', { pid: P.pid, op: 'target', target: b.dataset.tg }); el.querySelectorAll('[data-tg]').forEach((x) => x.disabled = true); });
  el.querySelectorAll('[data-n]').forEach((b) => b.onclick = () => { send('xm', { pid: P.pid, op: 'nominate', k: b.dataset.n }); el.querySelectorAll('[data-n]').forEach((x) => x.disabled = true); });
  clearInterval(XP.tick); XP.tick = setInterval(() => { const c = document.getElementById('xpCount'); if (c) c.textContent = Math.max(0, Math.ceil((XP.countEnd - Date.now()) / 1000)); }, 500);
  if (spot) xpElf(s, sc);
  else document.getElementById('xpelf')?.remove();
}
/** The elf pops up in a random place on this phone (on the first visit Auntie Maureen sees him three seconds before anyone else). */
function xpElf(s, sc) {
  // Maureen's head start is for the first elf only; after that everyone sees him together.
  const me = s.xm.chars?.[P.pid], late = sc.first && me !== 'maureen' ? XPM.CFG.MAUREEN_HEAD_START_MS : 0, wait = Math.max(0, late - (sc.age || 0)) + 300 + Math.random() * 900;
  document.getElementById('xpelf')?.remove();
  setTimeout(() => {
    const cur = P.state?.xm?.screen; if (!cur || cur.id !== sc.id || cur.step !== 'spot') return;
    const b = document.createElement('button'); b.id = 'xpelf'; b.className = 'xpelf'; b.innerHTML = typeof xmElfHtml === 'function' ? xmElfHtml('wave') : '🧝';
    b.style.left = (8 + Math.random() * 70) + 'vw'; b.style.top = (22 + Math.random() * 58) + 'vh';
    b.onclick = () => { send('xm', { pid: P.pid, op: 'elf' }); xpSfx('tap'); b.remove(); if (navigator.vibrate) try { navigator.vibrate(80); } catch {} };
    document.body.appendChild(b); xpSfx('pop');
  }, wait);
}
/** The first time: who you are in the family. */
function xpCharCard(s) {
  if (document.getElementById('xpchar')) return;
  const c = XPM.char(s.xm.chars?.[P.pid]); if (!c) return;
  const el = document.createElement('div'); el.id = 'xpchar'; el.className = 'xpfull';
  el.innerHTML = `<div class="xpin"><div class="xpsmall">It's Christmas Day. You are…</div><div style="font-size:5rem;line-height:1.1">${c.icon}</div><div class="xpbig">${esc(c.name)}</div>
    <div class="xpchar" style="text-align:left"><p><b>Your quirk (always on):</b> ${esc(c.quirk)}</p><p><b>Your power (once):</b> ${esc(c.power)}. ${esc(c.how)}</p></div>
    <p class="xpsmall">Build your ${esc(XPM.W.word)} by getting questions right: each item belongs to a category. Every item missing at the end costs 2,000, and a full ${esc(XPM.W.word)} pays 5,000. Tap 🍽 any time to see your ${esc(XPM.W.word)} and use your power.</p><button class="xpgo" data-ok>Let's go!</button></div>`;
  el.querySelector('[data-ok]').onclick = () => { xpMark(); el.remove(); };
  document.body.appendChild(el);
}

/* Let's Quiz host screen: CHRISTMAS DAY (November 2026, reworked 15 December 2026). The whole night is one Christmas Day, and everyone is building their Christmas dinner.
 *  - The dish: nine items, each tied to a question category (a question's `xi` says which), plus the tomato ketchup. Get a question right to collect its item; the rarer
 *    the item, the fewer of the fastest right answers collect it (common 4, uncommon 2, rare 1). The ketchup is only for a plate with all nine other items, and goes to everyone with a full plate who gets its question right.
 *  - The end: every item missing costs 2,000; a full dish pays 5,000.
 *  - Taking things: every fifth item question the quickest right answer gets a PINCH; the ELF visits after fixed questions and the first player to tap him picks an item to
 *    take; an item you already have destroys theirs instead. The ketchup can never be taken, swapped or blown up. Three wrong answers in a row cost a random item.
 *    Group games feed the dish too (race, hot potato, wipeout, King of the Hill, Blockbusters, the Chase). Uncle Keith, the board-game row and the doorbell stay.
 *  - The power cut: questions flagged `xcut` (and the three before them flicker) play in the dark; the host runs it from the host panel (assets/xmas-cut.js draws it).
 *  - The family: everyone picks a character in the lobby, first come first served, before a 3 minute countdown the host starts runs out; then the rest are dealt one.
 * Settings: settings.xmas = { on: true }. A question's item is `q.xi`. State is G.xm. Loaded after party.js and traitors.js; host.html calls
 * xmGameStart / xmStartQuestion / xmAfterGrade / xmState / xmDecorate / xmInterlude / xmEnd / xmScreenNext / xmRenderScreen / xmFinal, routes the 'xm' channel to onXm,
 * and the host panel (traitors.js hostCtl / hostBarState) calls xmCtl / xmPanel. The phones' half is assets/xmas-phone.js; the data is assets/xmas-data.js.
 * Names start xm to stay clear of host.html's. */

const XM = LQ.XMAS, XC = XM.CFG;
/** A line of the power-cut script: the host's own rewrite for this quiz (settings.xmText[id]) if there is one, else the standard line. */
const xmText = (id) => XM.xmasText(id, G.quiz.settings);
/** What to call a player's collection in the smaller status lines ("fell off the X!") — "plate" unless this quiz renamed it. */
const xmWord = () => XM.W.word;
const xmOn = () => !!(G?.quiz?.settings?.xmas?.on && G.xm && !WARMUP && !PREVIEW);
const xmSet = () => G?.quiz?.settings?.xmas || {};
const xmDish = (q) => (q?.xi && !q.xcut && XM.item(q.xi) ? q.xi : null);
/** The extra line a group game's title card needs on Christmas Day, so players know what it does to the dish. */
const xmHowNote = (k) => (!xmOn() ? '' : ({ potato: xmText('night.potato'), koth: xmText('night.koth'), blockbusters: xmText('night.blockbusters'), wipeout: xmText('night.wipeout') }[k] || ''));
const xmPlate = (pid) => (G.xm.plates[pid] = G.xm.plates[pid] || {});
const xmHas = (pid, k) => !!G.xm.plates[pid]?.[k];
const xmItemsOf = (pid) => Object.keys(xmPlate(pid)).filter((k) => k !== 'ketchup'); // what anyone can take: the ketchup is safe
const xmCountAll = (pid) => XM.ITEMS.filter((i) => xmHas(pid, i.k)).length;
const xmFull9 = (pid) => XM.dishes().every((i) => xmHas(pid, i.k));
const xmName = (k) => { const i = XM.item(k); return i ? `${i.icon} ${i.name}` : k; };
const xmBlank = () => ({ answered: false, correct: false, partial: 0, points: 0 });
let xmTimer = null;
const xmArm = (fn, ms) => { clearTimeout(xmTimer); xmTimer = setTimeout(fn, ms); };
const xmPush = () => { try { if (typeof trCtlPushSoon === 'function') trCtlPushSoon(); } catch {} }; // the host panel redraws its buttons

// ---------------------------------------------------------------- setting up
function xmDishTotal() { return G.quiz.questions.filter((q) => xmDish(q) && xmDish(q) !== 'ketchup' && partyPlain(q) && !LQ.isPractice(G.quiz, q)).length; }
/** The night's smaller surprises, each at a share of the item questions done. (The elf, the plate scoreboards and the power cut run on fixed question numbers.) */
function xmPlan() {
  const n = Math.max(4, xmDishTotal()), at = (f) => Math.max(1, Math.round(n * f));
  return [{ kind: 'uncle', at: at(0.25) }, { kind: 'uncle', at: at(0.68) }, { kind: 'monopoly', at: at(0.8) }, { kind: 'bell', at: at(0.2) }, { kind: 'bell', at: at(0.55) }].map((e, i) => ({ ...e, id: i, done: false }));
}
function xmEnsure(deal = true) {
  if (!G?.quiz?.settings?.xmas?.on || WARMUP || PREVIEW) return;
  XM.applyTheme(xmSet().theme);
  if (!G.xm) G.xm = { plates: {}, chars: {}, used: {}, shield: {}, armed: {}, spilled: {}, nanUsed: {}, done: 0, queue: [], screen: null, seq: 0, flash: null, waveN: 0, bellNext: false, bellArmed: false, cutLog: [], final: null, finalDone: false, plan: xmPlan(), log: [],
    pickCd: null, bonus: [], wrong: {}, elfDone: {}, tableDone: {}, cutOn: false, nv: false, phonesOff: false, cutIntroDone: false, lightsDone: false, blink: null };
  for (const q of G.quiz.questions) if (q.xcut) { q.time = XC.CUT_TIME; delete q.xi; } // the four in the dark: a minute each, and no food
  if (deal) xmDealAll(); // anyone who has not picked by the time the game starts is dealt a character
}
// ---------------------------------------------------------------- picking a character in the lobby
// First come, first served: the first player to tap a character has it, until it is gone, but there are always three on offer: when one is taken, another (a random one
// already taken) comes back. The host starts a 3 minute countdown on the host panel; at nought everyone who has not chosen is dealt one.
const xmPlayers = () => Object.keys(G.players);
const xmRealBots = () => (G.bots || []).map((b) => b.pid);
const xmTaken = () => new Set(Object.values(G.xm.chars).filter(Boolean));
/** What is on offer right now: always at least three characters (as many as are untaken, topped up with taken ones brought back at random). When one is chosen, another comes back so there are still three. */
function xmAvail() {
  const x = G.xm, taken = xmTaken(), fresh = XM.CHARS.filter((c) => !taken.has(c.k)).map((c) => c.k), want = Math.min(3, XM.CHARS.length);
  x.bonus = (x.bonus || []).filter((k) => taken.has(k)); // a brought-back character that nobody holds any more is simply untaken again
  while (fresh.length + x.bonus.length < want) { const pool = XM.CHARS.map((c) => c.k).filter((k) => !fresh.includes(k) && !x.bonus.includes(k)); if (!pool.length) break; x.bonus.push(partyPick(pool)); }
  while (fresh.length + x.bonus.length > want && x.bonus.length) x.bonus.pop(); // enough untaken ones now: no need for any brought back
  return [...fresh, ...x.bonus];
}
function xmPickDo(pid, k, auto) {
  const x = G.xm; if (!x || G.phase !== 'lobby' || !G.players[pid] || x.chars[pid] || !xmAvail().includes(k)) return false;
  x.bonus = (x.bonus || []).filter((b) => b !== k); // a brought-back character, once chosen, goes again
  x.chars[pid] = k; xmPlate(pid); persist(); sound('ding');
  if (typeof renderLobbyPlayers === 'function') renderLobbyPlayers();
  xmLobbyPaint(); broadcastState(); xmPush(); return true;
}
function xmPickStart() { const x = G.xm; x.pickCd = { until: Date.now() + XC.PICK_CD_MS, total: XC.PICK_CD_MS }; xmPickRun(); persist(); broadcastState(); xmLobbyPaint(); xmPush(); }
function xmPickStop() { G.xm.pickCd = null; persist(); broadcastState(); xmLobbyPaint(); xmPush(); }
function xmPickEnd() { const x = G.xm; x.pickCd = null; xmDealAll(); persist(); if (typeof renderLobbyPlayers === 'function') renderLobbyPlayers(); broadcastState(); xmLobbyPaint(); xmPush(); }
let xmPickT = null;
function xmPickRun() {
  if (xmPickT) return;
  xmPickT = setInterval(() => {
    if (!xmOn() || G.phase !== 'lobby') { clearInterval(xmPickT); xmPickT = null; return; }
    const x = G.xm, now = Date.now();
    for (const pid of xmRealBots()) if (G.players[pid] && !x.chars[pid]) { x.botAt = x.botAt || {}; x.botAt[pid] = x.botAt[pid] || now + rnd(1500, 9000); if (now >= x.botAt[pid]) xmPickDo(pid, partyPick(xmAvail()), true); }
    if (x.pickCd && now >= x.pickCd.until) return xmPickEnd();
    xmLobbyPaint();
  }, 500);
}
/** The strip on the host lobby screen: the countdown and how many have chosen. */
function xmLobbyBar() { if (G?.quiz?.settings?.xmas?.on && !WARMUP && !PREVIEW) { xmEnsure(false); xmPickRun(); } return xmOn() ? '<div id="xmPickBar" class="xmpickbar"></div>' : ''; }
function xmLobbyPaint() {
  const el = document.getElementById('xmPickBar'); if (!el || !xmOn()) return;
  const x = G.xm, n = xmPlayers().length, got = xmPlayers().filter((p) => x.chars[p]).length, left = x.pickCd ? Math.max(0, x.pickCd.until - Date.now()) : 0;
  const mm = Math.floor(left / 60000), ss = String(Math.floor(left / 1000) % 60).padStart(2, '0');
  const h = x.pickCd ? `<div class="xmpickclock">⏱ ${mm}:${ss}</div><div class="xmpicktxt">Choose your family character on your phone, first come first served.<br>${got} of ${n} have chosen. Anyone who has not chosen when the clock hits nought is given one.</div>`
    : `<div class="xmpicktxt">🎄 Choose your family character on your phone, first come first served: ${got} of ${n} have chosen. The 3 minute countdown starts from the host panel.</div>`;
  if (el.dataset.h !== h) { el.dataset.h = h; el.innerHTML = h; }
}
/** Someone has joined the lobby. */
function xmLobbyJoin() {
  if (!G?.quiz?.settings?.xmas?.on || WARMUP || PREVIEW || G.phase !== 'lobby') return;
  xmEnsure(false); xmPickRun(); xmLobbyPaint(); broadcastState();
}
function xmDeal(pid) {
  if (G.xm.chars[pid]) return;
  // the least-used family member first, so nobody is Nan twice until everyone has been somebody
  const used = Object.values(G.xm.chars), n = (k) => used.filter((u) => u === k).length, low = Math.min(...XM.CHARS.map((c) => n(c.k)));
  G.xm.chars[pid] = partyPick(XM.CHARS.filter((c) => n(c.k) === low).map((c) => c.k));
}
function xmDealAll() { for (const pid of Object.keys(G.players)) { xmDeal(pid); xmPlate(pid); } }
function xmGameStart() { xmEnsure(); if (xmOn()) { G.xm.pickCd = null; persist(); } }

// ---------------------------------------------------------------- dishes
function xmGive(pid, k, from) { xmPlate(pid)[k] = { q: G.qIndex, from: from || null }; G.xm.seq++; }
function xmTakeAway(pid, k) { delete xmPlate(pid)[k]; G.xm.seq++; }
const xmLog = (text) => { G.xm.log.push({ t: Date.now(), text }); G.xm.log = G.xm.log.slice(-60); };
/** Nobody can be robbed twice by the same trick: a shield, or Nan's first save. '' means the dish is open. */
function xmProtected(pid, by) {
  if (by && G.xm.chars[by] === 'keith') return '';
  if (G.xm.shield[pid] > 0) return `${pname(pid)} is hiding in their room`;
  if (G.xm.chars[pid] === 'nan' && !G.xm.nanUsed[pid]) { G.xm.nanUsed[pid] = true; return `${pname(pid)} swatted them away: "Not on my watch!"`; }
  return '';
}
/** One item leaves a dish. If the taker is missing it, it goes onto their dish; if they already have it, it is simply destroyed. The ketchup is never touched. */
function xmSteal(thief, victim, k, o = {}) {
  if (k === 'ketchup' || !G.players[thief] || !G.players[victim] || thief === victim || !xmHas(victim, k)) return { ok: false, line: `${pname(thief)} found nothing to take` };
  const who = G.xm.chars[thief] === 'dog' && !o.open ? 'Somebody' : pname(thief), mine = xmHas(thief, k);
  const why = xmProtected(victim, thief);
  if (why) return { ok: false, line: `${who} went for ${pname(victim)}'s ${xmName(k)}… but ${why}` };
  xmTakeAway(victim, k); if (!mine) xmGive(thief, k, victim);
  xmLog(`${pname(thief)} ${mine ? 'destroyed' : 'stole'} ${XM.item(k).name} ${mine ? 'on' : 'from'} ${pname(victim)}'s ${xmWord()}`);
  return { ok: true, destroyed: mine, line: mine ? `${who} already had the ${xmName(k)}, so smashed ${pname(victim)}'s!` : `${who} nicked ${pname(victim)}'s ${xmName(k)}!`, thief, victim, k };
}
/** Two dishes swap one item each (Mum). A side with nothing the other lacks just gives. */
function xmSwap(a, b, o = {}) {
  if (!G.players[a] || !G.players[b] || a === b) return { ok: false, line: 'Nobody to swap with' };
  const give = (x, y) => xmItemsOf(x).filter((k) => !xmHas(y, k)), pa = give(a, b), pb = give(b, a);
  if (!pa.length && !pb.length) return { ok: false, line: `${pname(a)} and ${pname(b)} have nothing the other one is missing` };
  for (const [x, list] of [[a, pa], [b, pb]]) if (list.length) { const why = xmProtected(x, o.by); if (why) return { ok: false, line: `The swap failed: ${why}` }; }
  const ka = pa.length ? partyPick(pa) : null, kb = pb.length ? partyPick(pb) : null;
  if (ka) { xmTakeAway(a, ka); xmGive(b, ka, a); }
  if (kb) { xmTakeAway(b, kb); xmGive(a, kb, b); }
  xmLog(`${pname(o.by)} swapped ${pname(a)} and ${pname(b)}`);
  return { ok: true, line: ka && kb ? `${pname(a)} gave up ${xmName(ka)} and got ${pname(b)}'s ${xmName(kb)}` : ka ? `${pname(a)}'s ${xmName(ka)} went to ${pname(b)}` : `${pname(b)}'s ${xmName(kb)} went to ${pname(a)}`, a, b, ka, kb };
}
/** A random item drops off a dish (the ketchup never does). Returns the key, or null if there was nothing to lose. */
function xmLoseRandom(pid, why) {
  const ks = xmItemsOf(pid); if (!ks.length) return null;
  const k = partyPick(ks); xmTakeAway(pid, k); xmLog(`${pname(pid)} lost ${XM.item(k).name}${why ? ' (' + why + ')' : ''}`); return k;
}
const xmDrop = (pid, k, why) => { (G.q.xdrop = G.q.xdrop || []).push({ pid, k, why: why || '' }); };

// ---------------------------------------------------------------- the questions
function xmLeft(k) {
  const qs = G.quiz.questions, from = G.phase === 'lobby' ? 0 : ['reveal', 'scoreboard'].includes(G.phase) ? G.qIndex + 1 : G.qIndex;
  let n = 0; for (let i = from; i < qs.length; i++) if (xmDish(qs[i]) === k && !LQ.isPractice(G.quiz, qs[i])) n++; return n;
}
/** The item up for grabs in the next question after this one ("coming next"). */
function xmNextItem() {
  if (!G?.quiz?.questions || !['countdown', 'question', 'grading', 'reveal', 'scoreboard', 'typecard', 'round'].includes(G.phase)) return null;
  const qs = G.quiz.questions, from = ['typecard', 'round', 'countdown', 'question', 'grading'].includes(G.phase) ? G.qIndex + 1 : G.qIndex + 1;
  for (let i = from; i < qs.length; i++) { if (qs[i].type === 'slide') continue; const k = xmDish(qs[i]); return k ? { k, n: i + 1 } : { k: null, n: i + 1, xcut: !!qs[i].xcut }; }
  return null;
}
// the power cut: which questions play in the dark, and which three before them flicker
function xmCutInfo() {
  const qs = G.quiz.questions, idxs = qs.map((q, i) => (q.xcut ? i : -1)).filter((i) => i >= 0);
  if (!idxs.length) return null;
  const first = idxs[0], fl = []; for (let i = first - 1; i >= 0 && fl.length < XC.FLICKER_QS; i--) if (qs[i].type !== 'slide') fl.push(i);
  return { first, last: idxs[idxs.length - 1], idxs, fl };
}
const xmNextQIndex = (i) => { const qs = G.quiz.questions; for (let j = i + 1; j < qs.length; j++) if (qs[j].type !== 'slide') return j; return -1; };
/** The doorbell rings here, while the question's title/text is already up on the countdown but nobody can answer yet
 *  — so players are looking at the screen, not heads-down answering, when Auntie Maureen interrupts. Called from
 *  host.html's startCountdown, well before xmStartQuestion turns the armed bell into this question's double points. */
function xmPreQuestion(q) {
  if (!xmOn() || !partyPlain(q) || !G.xm.bellNext) return;
  G.xm.bellNext = false; G.xm.bellArmed = true; xmBellShow();
}
function xmStartQuestion(q) {
  if (!xmOn()) return;
  xmDealAll();
  const k = xmDish(q); G.q.xk = k || null;
  if (k && partyPlain(q)) { G.q.xarm = G.xm.armed; G.xm.armed = {}; }
  if (G.xm.bellArmed) { G.q.xbell = true; G.xm.bellArmed = false; }
  const ci = xmCutInfo();
  if (q.xcut) { G.q.xcut = true; G.q.xcutN = ci ? ci.idxs.indexOf(G.qIndex) + 1 : 1; G.xm.cutOn = true; G.xm.nv = true; G.xm.phonesOff = false; }
  if (ci && ci.fl.includes(G.qIndex)) xmFlickerPlan();
}
/** The three questions before the power cut: the screens go black for a moment, a couple of times, like the lights in the house just before the power goes. */
function xmFlickerPlan() {
  const q = question(), qi = G.qIndex, t = (q.time || 20) * 1000;
  for (const at of [rnd(2500, Math.max(3500, t * 0.4)), rnd(Math.max(4000, t * 0.5), Math.max(6000, t - 3000))]) setTimeout(() => { if (G.phase === 'question' && G.qIndex === qi) xmBlink(); }, at);
}
function xmBlink() {
  const x = G.xm; x.blink = { n: (x.blink?.n || 0) + 1, at: Date.now() };
  if (typeof xmBlinkShow === 'function') xmBlinkShow(); broadcastState();
}
/** After marking (before the points are added): who collects the item, the family's quirks, the three-wrong rule, and what the night does next. */
function xmAfterGrade(byPlayer) {
  if (!xmOn() || practiceQ()) return;
  const q = question(), x = G.xm, plain = partyPlain(q), k = xmDish(q);
  const mult = G.q.xcut ? XC.CUT_MULT : G.q.xbell ? 2 : 1;
  if (mult > 1) for (const r of Object.values(byPlayer)) if (r.points > 0) { r.points *= mult; partyNote(r, G.q.xcut ? '🕯 Power cut: double points!' : "🔔 Auntie Maureen's bonus: double points!"); }
  G.q.xgot = []; G.q.xslow = [];
  // a dark question's result never shows on its own (the phones and screen stay black): it's banked here for the one recap when the lights come back
  if (G.q.xcut) {
    const opts = (q.options || []).filter((o) => o.text && o.text.trim()), right = opts.find((o) => o.id === q.correct);
    x.cutLog.push({ n: G.q.xcutN || x.cutLog.length + 1, text: q.text, right: right ? right.text : '', by: Object.fromEntries(Object.entries(byPlayer).map(([pid, r]) => [pid, { correct: !!r.correct, points: r.points || 0 }])) });
  }
  if (plain) xmWrongRun(byPlayer);
  if (plain && k) xmCollect(q, k, byPlayer);
  else if (plain && q.type === 'smash') xmSmashAfter(byPlayer); // Answer Smash: the fastest 3 right answers each collect a bonus item
  else if (!plain) { try { xmGroupAfter(q, byPlayer); } catch (e) { console.error('xmGroupAfter', e); } }
  persist();
}
/** Three wrong answers in a row cost a random item (not the ketchup). */
function xmWrongRun(byPlayer) {
  const x = G.xm;
  for (const pid of xmPlayers()) {
    const r = byPlayer[pid]; if (r?.frozen) continue;
    if (r?.correct) { x.wrong[pid] = 0; continue; }
    const here = (typeof present !== 'undefined' && present.has(pid)) || xmRealBots().includes(pid);
    if (!r?.answered && !here) continue;
    x.wrong[pid] = (x.wrong[pid] || 0) + 1;
    if (x.wrong[pid] >= XC.WRONG_RUN) {
      x.wrong[pid] = 0; const k = xmLoseRandom(pid, `${XC.WRONG_RUN} wrong in a row`);
      if (k) { partyNote(byPlayer[pid] = byPlayer[pid] || xmBlank(), `😱 ${XC.WRONG_RUN} wrong in a row: your ${XM.item(k).icon} ${XM.item(k).name} fell off the ${xmWord()}!`); xmDrop(pid, k, 'wrong'); }
    }
  }
}
/** Answer Smash (Double Points round): not tied to one dish item, so this races on being first rather than on any one item —
 *  the fastest 3 right answers each take one item they are still missing, picked at random (never the ketchup, which only a
 *  full plate can win). Anyone else who got it right, or one of the fastest 3 whose plate is already full, gets nothing this time. */
function xmSmashAfter(byPlayer) {
  const rights = Object.entries(byPlayer).filter(([pid, r]) => G.players[pid] && r.correct).sort((a, b) => (G.q.answers[a[0]]?.elapsed ?? 1e9) - (G.q.answers[b[0]]?.elapsed ?? 1e9));
  rights.slice(0, 3).forEach(([pid, r]) => {
    const missing = XM.dishes().filter((i) => !xmHas(pid, i.k)); if (!missing.length) return;
    const item = missing[Math.floor(Math.random() * missing.length)];
    xmGive(pid, item.k, null); G.q.xgot.push({ pid, k: item.k }); partyNote(r, `${item.icon} Answer Smash bonus: the ${item.name} is yours!`);
  });
  rights.slice(3).forEach(([, r]) => partyNote(r, '🏃 Right, but not quick enough for a bonus item this time'));
}
function xmCollect(q, k, byPlayer) {
  const x = G.xm, item = XM.item(k), arm = G.q.xarm || {}, got = [], slow = [];
  const rights = Object.entries(byPlayer).filter(([pid, r]) => G.players[pid] && r.correct && !r.frozen && !r.blocked).sort((a, b) => (G.q.answers[a[0]]?.elapsed ?? 1e9) - (G.q.answers[b[0]]?.elapsed ?? 1e9)).map(([pid]) => pid);
  const take = (pid, how) => { xmGive(pid, k, null); got.push({ pid, k }); const r = byPlayer[pid] = byPlayer[pid] || xmBlank(); partyNote(r, `${item.icon} ${how || `You collected the ${item.name}!`}`); if (x.chars[pid] === 'grandad' && item.rar >= 3) { r.points += XC.WAKE_RARE; partyNote(r, `👴 Grandad wakes up for the good stuff: +${XC.WAKE_RARE}`); } };
  if (item.ketchup) {
    for (const pid of rights) {
      if (xmHas(pid, 'ketchup')) continue;
      if (xmSet().ketchupFull === false || xmFull9(pid)) take(pid, `THE KETCHUP IS YOURS! Your ${xmWord()} is complete!`); else partyNote(byPlayer[pid], `🍅 Right, but the ketchup is only for a ${xmWord()} with all nine other items (you have ${XM.dishes().filter((i) => xmHas(pid, i.k)).length} of 9)`);
    }
  } else {
    const cand = rights.filter((pid) => !xmHas(pid, k) && !x.spilled[pid]), quota = XM.quota(item.rar);
    cand.forEach((pid, i) => { if (i < quota || arm[pid] === 'wake') take(pid); else { slow.push(pid); partyNote(byPlayer[pid], `${item.icon} Right, but not quick enough: the ${item.name} went to quicker fingers`); } });
    for (const pid of rights) if (xmHas(pid, k) && !got.some((g) => g.pid === pid) && !cand.includes(pid)) partyNote(byPlayer[pid], `${item.icon} You already have the ${item.name}`);
    for (const pid of rights) if (x.spilled[pid] && !xmHas(pid, k)) partyNote(byPlayer[pid], `🥣 The gravy was spilled on your ${xmWord()}: no ${item.name} this time`);
    for (const pid of Object.keys(arm)) {
      if (arm[pid] === 'insure' && !rights.includes(pid) && G.players[pid] && !xmHas(pid, k) && !x.spilled[pid]) take(pid, `Insurance paid out: the ${item.name} is yours even though you missed it!`);
      if (arm[pid] === 'wake' && byPlayer[pid]?.points > 0) { byPlayer[pid].points *= 2; partyNote(byPlayer[pid], '👴 Wake Up! Double points'); }
    }
    for (const [pid, r] of Object.entries(byPlayer)) if (G.players[pid] && r.answered && !r.correct && x.chars[pid] === 'cousin' && !xmHas(pid, k)) { r.points += XC.COUSIN_WRONG; partyNote(r, `🧠 Well, actually… +${XC.COUSIN_WRONG}`); }
    x.spilled = {};
    for (const pid of Object.keys(x.shield)) { x.shield[pid]--; if (x.shield[pid] <= 0) delete x.shield[pid]; }
    x.done++;
    if (x.done % XC.PINCH_EVERY === 0 && rights.length) { // the quickest right answer who has not had a pinch lately, so one fast player does not get them all
      const recent = (x.pinchBy = x.pinchBy || []).slice(-Math.max(1, Math.floor(xmPlayers().length / 3))), by = rights.find((pid) => !recent.includes(pid)) || rights[0];
      x.pinchBy.push(by); x.queue.push({ kind: 'pinch', by });
    }
    for (const e of x.plan) if (!e.done && e.at <= x.done) { e.done = true; if (e.kind === 'bell') x.bellNext = true; else x.queue.push({ kind: e.kind }); }
  }
  G.q.xgot = got; G.q.xslow = slow;
}
/** The group games feed the plate too. */
function xmGroupAfter(q, byPlayer) {
  const x = G.xm, st = G.q.results?.stats || {}, note = (pid, t) => partyNote(byPlayer[pid] = byPlayer[pid] || xmBlank(), t);
  if (q.type === 'potato') for (const e of st.exploded || []) { const k = xmLoseRandom(e.pid, 'the bomb'); note(e.pid, k ? `💥 The bomb blew up your ${XM.item(k).icon} ${XM.item(k).name}!` : `💥 The bomb went off, but there was nothing on your ${xmWord()} to blow up`); if (k) xmDrop(e.pid, k, 'bomb'); }
  if (q.type === 'race' && st.winner?.pid && G.players[st.winner.pid]) x.queue.push({ kind: 'pinch', by: st.winner.pid, title: xmText('game.race.title'), sub: xmText('game.race.sub') });
  if (q.type === 'wipeout') {
    const k = xmDish(q), out = G.q.wipe?.out || [];
    if (k) for (const pid of xmPlayers()) if (!out.includes(pid) && !xmHas(pid, k)) { xmGive(pid, k, null); G.q.xgot.push({ pid, k }); note(pid, `${XM.item(k).icon} You survived the wipeout: the ${XM.item(k).name} is yours!`); }
  }
  if (q.type === 'chase') {
    const c = st.chaser?.pid;
    if (c && G.players[c]) {
      if (st.result === 'home') { const k = xmLoseRandom(c, 'lost the chase'); note(c, k ? `😬 The team got home: you lost your ${XM.item(k).icon} ${XM.item(k).name}` : 'The team got home, but you had nothing to lose'); if (k) xmDrop(c, k); }
      else if (st.result === 'caught') x.queue.push({ kind: 'target', by: c, title: xmText('game.chase.title'), sub: xmText('game.chase.sub') });
    }
  }
  if (q.type === 'blockbusters') {
    const bb = G.q.bb; if (bb && bb.winner >= 0) {
      const winTeam = Object.keys(bb.teams).filter((p) => G.players[p] && bb.teams[p] === bb.winner), lose = Object.keys(bb.teams).filter((p) => G.players[p] && bb.teams[p] !== bb.winner);
      // the choice goes to whoever won the most hexagons for the winning team, not a race across the whole team
      const win = winTeam.length ? [winTeam.slice().sort((a, b) => (bb.scores?.[b] || 0) - (bb.scores?.[a] || 0))[0]] : [];
      if (win.length && lose.length) x.queue.push({ kind: 'nominate', win, lose });
    }
  }
}

// ---------------------------------------------------------------- interludes: pinch, the elf, Uncle Keith, the argument, the plates, the power cut, the end
/** After a question (host presses Next): the next surprise in the queue, if there is one. */
function xmInterlude() {
  if (!xmOn() || G.xm.screen || G.phase === 'lobby') return false;
  const x = G.xm, qn = qNum(G.qIndex), ci = xmCutInfo();
  if (!G.quiz.questions[G.qIndex]?.xcut || ci?.last === G.qIndex) { // (not between two of the dark questions)
    if (XC.ELF_AT.includes(qn) && !x.elfDone[qn]) { x.elfDone[qn] = true; x.queue.push({ kind: 'elf' }); }
    if (XC.TABLE_AT.includes(qn) && !x.tableDone[qn]) { x.tableDone[qn] = true; x.queue.push({ kind: 'table' }); }
    else if (XC.BOARD_EVERY && qn > 0 && qn % XC.BOARD_EVERY === 0 && !(x.boardDone = x.boardDone || {})[qn] && !XC.TABLE_AT.includes(qn)) { x.boardDone[qn] = true; x.queue.push({ kind: 'board' }); } // a points scoreboard every 10 questions (the plates screens at 20, 40, 60 and 80 show points too)
  }
  if (ci && x.cutOn && !x.lightsDone && G.qIndex === ci.last) return xmOpen({ kind: 'lights' }); // the lights flicker back on
  if (x.cutOn) return false; // nothing else butts in on the dark
  if (ci && !x.cutIntroDone && xmNextQIndex(G.qIndex) === ci.first) return xmOpen({ kind: 'cut' }); // the power goes
  if (x.queue.length) return xmOpen(x.queue.shift());
  // a ketchup question is next: first, who has a full plate and so can win it
  const nq = xmNextQIndex(G.qIndex); x.ketchupShown = x.ketchupShown || {};
  if (nq >= 0 && xmDish(G.quiz.questions[nq]) === 'ketchup' && !x.ketchupShown[nq]) { x.ketchupShown[nq] = true; return xmOpen({ kind: 'ketchup' }); }
  return false;
}
function xmOpen(e) {
  const x = G.xm, now = Date.now(), id = uid('s');
  if (e.kind === 'pinch' || e.kind === 'target') {
    const opts = e.kind === 'target' ? xmPlayers().filter((p) => p !== e.by && xmItemsOf(p).length).map((p) => ({ pid: p, k: null })) : xmPinchOptions(e.by, e);
    x.screen = { id, kind: e.kind, step: opts.length ? 'pick' : 'done', by: e.by, t0: now, until: now + XC.PINCH_MS, title: e.title || '', sub: e.sub || '', onlyVictim: e.onlyVictim || null, resume: e.resume || null,
      res: opts.length ? null : { ok: false, line: e.kind === 'target' ? 'Nobody has anything left to lose.' : `${pname(e.by)} was quickest, but there is nothing on any ${xmWord()} they can take!` } };
    if (opts.length) { xmArm(() => { if (x.screen?.id === id && x.screen.step === 'pick') xmPickAuto(); }, XC.PINCH_MS); if (xmRealBots().includes(e.by)) setTimeout(() => { if (x.screen?.id === id && x.screen.step === 'pick') xmPickAuto(); }, rnd(2500, 6000)); }
    sound('whoosh');
  } else if (e.kind === 'elf') {
    x.elfN = (x.elfN || 0) + 1; // Auntie Maureen's head start is for the first visit only
    x.screen = { id, kind: 'elf', step: 'spot', t0: now, until: now + XC.ELF_SPOT_MS, spotter: null, by: null, res: null, first: x.elfN === 1 }; sound('elfspot'); setTimeout(() => { if (x.screen?.id === id) sound('elfrun'); }, 900);
    xmArm(() => { if (x.screen?.id === id && x.screen.step === 'spot') xmElfSpotEnd(); }, XC.ELF_SPOT_MS);
    for (const pid of xmRealBots()) if (chance(0.3)) setTimeout(() => { if (x.screen?.id === id && x.screen.step === 'spot') xmElfTap(pid); }, rnd(2500, XC.ELF_SPOT_MS - 1500));
    sound('whoosh');
  } else if (e.kind === 'nominate') {
    x.screen = { id, kind: 'nominate', step: 'pick', t0: now, until: now + XC.PINCH_MS, win: e.win, lose: e.lose, by: null, res: null };
    xmArm(() => { if (x.screen?.id === id && x.screen.step === 'pick') xmNominateAuto(); }, XC.PINCH_MS);
    const b = e.win.find((p) => xmRealBots().includes(p)); if (b) setTimeout(() => { if (x.screen?.id === id && x.screen.step === 'pick') xmNominateAuto(); }, rnd(2500, 6000));
    sound('whoosh');
  } else if (e.kind === 'ketchup') {
    const elig = xmPlayers().filter((p) => xmFull9(p) && !xmHas(p, 'ketchup')), have = xmPlayers().filter((p) => xmHas(p, 'ketchup'));
    x.screen = { id, kind: 'ketchup', step: 'done', t0: now, elig, have }; sound(elig.length ? 'fanfare' : 'trombone');
  } else if (e.kind === 'uncle') { x.screen = { id, kind: 'uncle', step: 'done', t0: now, res: xmUncle() }; sound('caught'); }
  else if (e.kind === 'monopoly') { x.screen = { id, kind: 'monopoly', step: 'done', t0: now, res: xmMonopoly() }; sound('gong'); }
  else if (e.kind === 'table' || e.kind === 'board') { x.screen = { id, kind: e.kind, step: 'done', t0: now, qn: qNum(G.qIndex) }; sound('ding'); }
  else if (e.kind === 'cut') { x.screen = { id, kind: 'cut', step: 'dark', t0: now }; x.cutOn = true; x.nv = true; x.phonesOff = false; x.torchOn = false; }
  else if (e.kind === 'lights') { x.screen = { id, kind: 'lights', step: 'done', t0: now }; xmLightsOn(); xmArm(() => { if (x.screen?.id === id) xmOpen({ kind: 'cutrecap' }); }, 4500); }
  else if (e.kind === 'cutrecap') { x.screen = { id, kind: 'cutrecap', step: 'done', t0: now, log: x.cutLog }; x.cutLog = []; sound('fanfare'); }
  else return false;
  persist(); render(); broadcastState(); xmPush();
  return true;
}
/** What the taker can go for: every item on the other dishes except the ketchup. One they already have is marked (have): taking it destroys the other copy. */
function xmPinchOptions(by, sc) {
  const out = [], x = G.xm; sc = sc || x.screen || {};
  for (const v of xmPlayers()) {
    if (v === by || (sc.onlyVictim && v !== sc.onlyVictim) || (sc.kind === 'elf' && x.chars[v] === 'teen')) continue;
    for (const k of xmItemsOf(v)) out.push({ pid: v, k, have: xmHas(by, k) });
  }
  return out;
}
const xmPickKinds = ['pinch', 'elf', 'target', 'nominate'];
/** King of the Hill (host.html kothJudge): the head-to-head winner picks an item off the loser's plate. Returns true if a pick screen opened (kothAfterPick carries on afterwards). */
function xmKothPick(by, victim) {
  if (!xmOn() || !G.players[by] || !G.players[victim] || !xmItemsOf(victim).length) return false;
  return xmOpen({ kind: 'pinch', by, onlyVictim: victim, resume: 'koth', title: xmText('game.koth.title'), sub: xmText('game.koth.sub') });
}
function xmPinchDo(by, victim, k) {
  const sc = G.xm.screen; if (!sc || !['pinch', 'elf'].includes(sc.kind) || sc.step !== 'pick') return;
  clearTimeout(xmTimer);
  sc.res = xmSteal(by, victim, k); sc.step = 'done';
  if (sc.res.ok) { sc.hit = { victim, k, by: G.xm.chars[by] === 'dog' ? null : by }; }
  sound(sc.kind === 'elf' ? (sc.res.ok ? 'elfwin' : 'elfsad') : sc.res.ok ? 'caught' : 'whoosh'); persist(); render(); broadcastState(); xmPush();
}
/** The taker dithered: pick for them. */
function xmPickAuto() {
  const sc = G.xm.screen; if (!sc || sc.step !== 'pick') return;
  if (sc.kind === 'target') return xmTargetDo(sc.by, partyPick(xmPlayers().filter((p) => p !== sc.by && xmItemsOf(p).length) || [sc.by]));
  const o = xmPinchOptions(sc.by, sc);
  if (!o.length) { clearTimeout(xmTimer); sc.res = { ok: false, line: 'There was nothing left worth taking.' }; sc.step = 'done'; persist(); render(); broadcastState(); xmPush(); return; }
  const mine = o.filter((x) => !x.have), p = partyPick(mine.length ? mine : o); xmPinchDo(sc.by, p.pid, p.k);
}
/** The chaser won: the player they choose loses a random item. */
function xmTargetDo(by, victim) {
  const sc = G.xm.screen; if (!sc || sc.kind !== 'target' || sc.step !== 'pick' || !G.players[victim] || victim === by) return;
  clearTimeout(xmTimer);
  const why = xmProtected(victim, by);
  if (why) sc.res = { ok: false, line: `${pname(by)} went for ${pname(victim)}… but ${why}` };
  else { const k = xmLoseRandom(victim, 'the chaser'); sc.res = k ? { ok: true, line: `${pname(by)} picked ${pname(victim)}: their ${xmName(k)} came off the ${xmWord()}!`, victim, k } : { ok: false, line: `${pname(victim)} had nothing left to lose.` }; }
  sc.step = 'done'; sound(sc.res.ok ? 'caught' : 'whoosh'); persist(); render(); broadcastState(); xmPush();
}
/** Blockbusters: the first player on the winning team to name an item takes it off every player on the losing team. */
function xmNominateDo(pid, k) {
  const sc = G.xm.screen; if (!sc || sc.kind !== 'nominate' || sc.step !== 'pick' || !sc.win.includes(pid) || !XM.item(k) || k === 'ketchup') return;
  clearTimeout(xmTimer);
  const hit = []; for (const v of sc.lose) if (xmHas(v, k)) { xmTakeAway(v, k); hit.push(v); }
  sc.by = pid; sc.k = k; sc.res = { ok: hit.length > 0, line: hit.length ? `${pname(pid)} named the ${xmName(k)}: ${hit.map(pname).join(', ')} lost theirs!` : `${pname(pid)} named the ${xmName(k)}, but the other team had none to lose.`, hit };
  xmLog(`Blockbusters: ${pname(pid)} took the ${XM.item(k).name} off the losing team`);
  sc.step = 'done'; sound(hit.length ? 'caught' : 'whoosh'); persist(); render(); broadcastState(); xmPush();
}
function xmNominateAuto() {
  const sc = G.xm.screen; if (!sc || sc.kind !== 'nominate' || sc.step !== 'pick') return;
  const count = {}; for (const v of sc.lose) for (const k of xmItemsOf(v)) count[k] = (count[k] || 0) + 1;
  const best = Object.entries(count).sort((a, b) => b[1] - a[1])[0]; xmNominateDo(sc.win[0], best ? best[0] : 'turkey');
}
/** Uncle Keith takes an item from the fullest dish that is not shielded and slips it to someone with an emptier one. */
function xmUncle() {
  const x = G.xm, cands = xmPlayers().filter((p) => xmItemsOf(p).length && !(x.shield[p] > 0)).sort((a, b) => xmItemsOf(b).length - xmItemsOf(a).length);
  if (!cands.length) return { ok: false, line: `He looked at every ${xmWord()}… and found nothing worth pinching.` };
  const top = xmItemsOf(cands[0]).length, victim = partyPick(cands.filter((p) => xmItemsOf(p).length === top)), ks = xmItemsOf(victim);
  const k = partyPick(ks), rcv = xmPlayers().filter((p) => p !== victim && !xmHas(p, k)).sort((a, b) => Object.keys(xmPlate(a)).length - Object.keys(xmPlate(b)).length);
  if (!rcv.length) return { ok: false, line: `He eyed ${pname(victim)}'s ${xmName(k)}, but everybody already had one.` };
  const low = Object.keys(xmPlate(rcv[0])).length, to = partyPick(rcv.filter((p) => Object.keys(xmPlate(p)).length === low));
  xmTakeAway(victim, k); xmGive(to, k, victim); xmLog(`Uncle Keith moved ${XM.item(k).name} from ${pname(victim)} to ${pname(to)}`);
  return { ok: true, line: `He pinched ${pname(victim)}'s ${xmName(k)} and slipped it to ${pname(to)}!`, victim, to, k };
}
/** The board-game row: the top two swap places on the scoreboard (their scores swap). */
function xmMonopoly() {
  const rk = ranked(); if (rk.length < 2) return { ok: false, line: 'Nobody to argue with.' };
  const a = rk[0], b = rk[1];
  if (a.score === b.score) return { ok: false, line: `${a.name} and ${b.name} argued for ages… and ended up exactly level.` };
  const t = a.score; a.score = b.score; b.score = t;
  xmLog(`Board-game row: ${a.name} and ${b.name} swapped scores`);
  return { ok: true, line: `${a.name} ends up on ${a.score.toLocaleString('en-GB')} and ${b.name} takes top spot on ${b.score.toLocaleString('en-GB')}!`, a: a.id, b: b.id };
}
/** The elf: the first player to tap him gets to take an item (the same choice as a pinch). */
function xmElfTap(pid) {
  const sc = G.xm.screen; if (!sc || sc.kind !== 'elf' || sc.step !== 'spot' || sc.spotter || !G.players[pid]) return;
  clearTimeout(xmTimer);
  sc.spotter = pid; sc.by = pid; sc.until = Date.now() + XC.PINCH_MS; sound('elftap');
  if (!xmPinchOptions(pid, sc).length) { sc.step = 'done'; sc.res = { ok: false, line: `${pname(pid)} spotted the elf first, but there is nothing on any ${xmWord()} they can take.` }; persist(); render(); broadcastState(); xmPush(); return; }
  sc.step = 'pick'; const id = sc.id; xmArm(() => { if (G.xm.screen?.id === id && G.xm.screen.step === 'pick') xmPickAuto(); }, XC.PINCH_MS);
  if (xmRealBots().includes(pid)) setTimeout(() => { if (G.xm.screen?.id === id && G.xm.screen.step === 'pick') xmPickAuto(); }, rnd(2000, 5000));
  persist(); render(); broadcastState(); xmPush();
}
function xmElfSpotEnd() {
  const sc = G.xm.screen; if (!sc || sc.kind !== 'elf' || sc.step !== 'spot' || sc.spotter) return;
  clearTimeout(xmTimer); sc.res = { ok: false, line: 'Nobody spotted the elf, so he slipped away with nothing this time.' }; sc.step = 'done'; sound('elfsad'); persist(); render(); broadcastState(); xmPush();
}
/** The host presses Next on one of these screens. */
function xmScreenNext() {
  const sc = G.xm?.screen; if (!sc) return false;
  if (sc.step === 'pick' && xmPickKinds.includes(sc.kind)) { xmPickAuto(); return true; }
  if (sc.kind === 'elf' && sc.step === 'spot') { xmElfSpotEnd(); return true; }
  if (sc.kind === 'cut') return xmCutNext(sc);
  clearTimeout(xmTimer); G.xm.screen = null; persist(); broadcastState(); xmPush();
  if (sc.resume === 'koth' && typeof kothAfterPick === 'function') { render(); kothAfterPick(); return true; }
  if (sc.kind === 'final') { G.xm.finalDone = true; finish(); return true; }
  nextFrom(G.qIndex); return true;
}
// the power cut intro: the host screen is black, then the phones go off, then the torch. Each step is a host panel button (or Next).
function xmCutStep(step) {
  const sc = G.xm?.screen; if (!sc || sc.kind !== 'cut') return false;
  const order = ['dark', 'phones', 'torch'];
  if (order.indexOf(step) <= order.indexOf(sc.step) && !(step === 'phones' && sc.step === 'phones')) return false;
  sc.step = step; if (step === 'phones') G.xm.phonesOff = true; if (step === 'torch') { G.xm.torchOn = true; }
  sound(step === 'phones' ? 'whoosh' : 'ding'); persist(); render(); broadcastState(); xmPush(); return true;
}
function xmCutNext(sc) {
  if (sc.step === 'dark') { xmCutStep('phones'); return true; }
  if (sc.step === 'phones') { xmCutStep('torch'); return true; }
  const x = G.xm; x.cutIntroDone = true; x.phonesOff = false; x.torchOn = false; x.screen = null; persist(); broadcastState(); xmPush(); nextFrom(G.qIndex); return true;
}
/** The lights flicker back on: cameras back to normal, phones back, the host screen lit again. */
function xmLightsOn() {
  const x = G.xm; x.cutOn = false; x.nv = false; x.phonesOff = false; x.torchOn = false; x.lightsDone = true; persist(); broadcastState();
  if (typeof xmCutRefresh === 'function') xmCutRefresh();
}

// ---------------------------------------------------------------- the end of the night
/** Every item missing costs 2,000 (1,500 for Mum); a full dish pays 5,000. Done once. */
function xmApplyFinal() {
  if (!G.xm || G.xm.final) return;
  const out = {};
  for (const pid of xmPlayers()) {
    const have = xmCountAll(pid), missing = XM.ITEMS.length - have, per = G.xm.chars[pid] === 'mum' ? 1500 : Math.abs(XC.MISSING), full = missing === 0, delta = full ? XC.FULL : -missing * per;
    G.players[pid].score += delta; out[pid] = { have, missing, delta, full, per };
  }
  G.xm.final = out; persist();
}
function xmFinal() { if (xmOn()) xmApplyFinal(); }
function xmEnd() {
  if (!xmOn() || G.xm.finalDone) return false;
  xmApplyFinal();
  G.xm.screen = { id: uid('s'), kind: 'final', step: 'done', t0: Date.now() };
  sound('fanfare'); persist(); render(); broadcastState(); confetti();
  return true;
}

// ---------------------------------------------------------------- the family's powers (phones: 'xm' on the channel)
const xmNo = (pid, why) => send('xmno', { pid, why });
const xmWindow = () => xmOn() && !G.xm.screen && !G.xm.cutOn && ['round', 'slide', 'typecard', 'countdown', 'reveal', 'scoreboard'].includes(G.phase);
/** A power being played: big on the host screen, and it STAYS until the host clears it on the host panel. */
function xmFlash(icon, name, text) { G.xm.flash = { n: (G.xm.flash?.n || 0) + 1, icon, name, text, at: Date.now(), cleared: false }; xmFlashShow(); xmPush(); }
function xmFlashShow() {
  const f = G.xm?.flash; document.getElementById('xmflash')?.remove(); if (!f || f.cleared) return;
  const el = document.createElement('div'); el.id = 'xmflash'; el.className = 'xmflash';
  el.innerHTML = `<div class="xmf-icon">${f.icon}</div><div class="xmf-name">${esc(f.name)}</div><div class="xmf-text">${esc(f.text)}</div>`;
  document.body.appendChild(el);
}
/** Next clears every pop-up that is sitting over the screen: a power being played, the doorbell, a power card. */
function xmClearBanners() {
  if (G?.xm?.flash && !G.xm.flash.cleared) { G.xm.flash.cleared = true; persist(); xmPush(); }
  for (const id of ['xmflash', 'xmbell', 'cardflash']) document.getElementById(id)?.remove();
}
function xmFlashClear() { const f = G.xm?.flash; if (f) f.cleared = true; const el = document.getElementById('xmflash'); if (el) { el.classList.add('out'); setTimeout(() => el.remove(), 700); } persist(); xmPush(); }
function onXm(m) {
  if (!xmOn() || !G.players[m.pid]) return;
  const pid = m.pid, x = G.xm;
  if (m.op === 'pick') { xmPickDo(pid, m.k); return; }
  if (m.op === 'pinch') { const sc = x.screen; if (sc && ['pinch', 'elf'].includes(sc.kind) && sc.step === 'pick' && sc.by === pid && xmPinchOptions(pid, sc).some((o) => o.pid === m.target && o.k === m.k)) xmPinchDo(pid, m.target, m.k); return; }
  if (m.op === 'target') { const sc = x.screen; if (sc?.kind === 'target' && sc.step === 'pick' && sc.by === pid) xmTargetDo(pid, m.target); return; }
  if (m.op === 'nominate') return xmNominateDo(pid, m.k);
  if (m.op === 'elf') return xmElfTap(pid);
  if (m.op === 'power') return xmPower(pid, m);
}
function xmPower(pid, m) {
  const x = G.xm, ch = x.chars[pid], C = XM.char(ch);
  if (!C) return;
  if (!xmWindow()) return xmNo(pid, x.cutOn ? 'No powers during the power cut!' : 'Powers are used between questions: wait for the answer or the scores.');
  if (x.used[pid]) return xmNo(pid, 'You have already used your power tonight.');
  const done = (text) => { x.used[pid] = true; xmFlash(C.icon, `${pname(pid)}: ${C.power}`, text); persist(); sound('ding'); render(); broadcastState(); };
  const tgt = G.players[m.target] && m.target !== pid ? m.target : null;
  if (ch === 'nan') {
    const it = XM.item(m.k); if (!it || it.rar !== 2 || it.ketchup) return xmNo(pid, 'Pick a missing uncommon item.');
    if (xmHas(pid, it.k)) return xmNo(pid, `You already have the ${it.name}.`);
    xmGive(pid, it.k, null); return done(`${pname(pid)} pulled the ${it.icon} ${it.name} out of their handbag!`);
  }
  if (ch === 'grandad') { x.armed[pid] = 'wake'; return done(`${pname(pid)} woke up: double points on the next item question!`); }
  if (ch === 'cousin') { x.armed[pid] = 'insure'; return done(`${pname(pid)} took out insurance on the next item question.`); }
  if (ch === 'teen') { x.shield[pid] = XC.HIDE_Q; return done(`${pname(pid)} has gone to their room. Nobody can touch their ${xmWord()} for a while.`); }
  if (ch === 'maureen') { if (!tgt) return xmNo(pid, 'Pick someone else.'); x.spilled[tgt] = true; return done(`${pname(pid)} spilled the gravy on ${pname(tgt)}'s ${xmWord()}!`); }
  if (ch === 'mum') {
    if (!tgt) return xmNo(pid, 'Pick someone to swap with.');
    const r = xmSwap(pid, tgt, { by: pid }); if (!r.ok) return xmNo(pid, r.line);
    return done(`${pname(pid)} swapped seats with ${pname(tgt)}: ${r.line}`);
  }
  if (ch === 'dog') {
    if (!tgt || !xmHas(tgt, m.k) || m.k === 'ketchup') return xmNo(pid, `Pick someone and an item from their ${xmWord()}.`);
    const r = xmSteal(pid, tgt, m.k, { open: true }); if (!r.ok && !/swatted|hiding/.test(r.line)) return xmNo(pid, r.line);
    return done(r.ok ? `Something went missing from ${pname(tgt)}'s ${xmWord()}… and the dog looks very pleased with itself.` : r.line.replace(pname(pid), 'The dog'));
  }
  if (ch === 'keith') {
    const cands = xmPlayers().filter((p) => p !== pid && xmItemsOf(p).length).sort((a, b) => xmItemsOf(b).length - xmItemsOf(a).length);
    if (!cands.length) return xmNo(pid, `There is nothing on any ${xmWord()} to take.`);
    const top = xmItemsOf(cands[0]).length, v = partyPick(cands.filter((p) => xmItemsOf(p).length === top)), lacks = xmItemsOf(v).filter((k) => !xmHas(pid, k)), k = partyPick(lacks.length ? lacks : xmItemsOf(v));
    const r = xmSteal(pid, v, k, { open: true }); return done(`${pname(pid)} did a dodgy deal: ${r.line}`);
  }
}
/** Test bots play their power now and then, between questions. */
function xmBotPlay() {
  if (!G.test || G.xm.botAt2 === G.qIndex || !xmWindow()) return;
  G.xm.botAt2 = G.qIndex; const qi = G.qIndex;
  for (const pid of xmRealBots()) if (!G.xm.used[pid] && chance(0.2)) setTimeout(() => {
    if (!xmWindow() || G.qIndex !== qi || G.xm.used[pid]) return;
    const others = xmPlayers().filter((p) => p !== pid), ch = G.xm.chars[pid];
    const t = others.length ? partyPick(others) : null, keys = t ? xmItemsOf(t) : [];
    const unc = XM.ITEMS.filter((i) => i.rar === 2 && !xmHas(pid, i.k));
    onXm({ pid, op: 'power', target: t, k: ch === 'dog' ? partyPick(keys.length ? keys : ['x']) : unc[0]?.k });
  }, rnd(1000, 5000));
}

// ---------------------------------------------------------------- the host panel (the host's phone): extra buttons for this game
/** The buttons the host panel shows for Christmas Day, as { id, t, on, dis, cls, big }. */
function xmPanel() {
  if (!xmOn()) return null;
  const x = G.xm, out = [], sc = x.screen;
  if (G.phase === 'lobby') {
    const left = x.pickCd ? Math.max(0, x.pickCd.until - Date.now()) : 0;
    out.push({ id: 'xm:pickstart', big: true, on: !!x.pickCd, t: x.pickCd ? `⏱ Countdown running (${Math.floor(left / 60000)}:${String(Math.floor(left / 1000) % 60).padStart(2, '0')}): tap to stop` : '⏱ Start the 3 minute countdown' });
    out.push({ id: 'xm:pickend', t: '✅ Give everyone a character now' });
  }
  if (x.flash && !x.flash.cleared) out.push({ id: 'xm:flash', big: true, cls: 'warn', t: `✖ Clear the power on the big screen (${x.flash.name.split(':')[0]})` });
  if (sc?.kind === 'cut') {
    out.push({ id: 'xm:phones', on: x.phonesOff, dis: sc.step !== 'dark', t: x.phonesOff ? '📵 Phones are off' : '📵 Turn the phones off' });
    out.push({ id: 'xm:torch', on: !!x.torchOn, dis: sc.step === 'torch' || sc.step === 'dark', t: x.torchOn ? '🔦 Torch is on' : '🔦 Get the torch' });
  }
  if (x.cutOn && !sc) out.push({ id: 'xm:lights', cls: 'warn', t: '💡 Bring the lights back now' });
  if (sc?.kind === 'elf' && sc.step === 'spot') out.push({ id: 'xm:elfend', t: '🧝 The elf runs off' });
  if (sc && ['pinch', 'elf', 'target', 'nominate'].includes(sc.kind) && sc.step === 'pick') out.push({ id: 'xm:pickfor', t: '🎲 Choose for them' });
  return out;
}
/** A host panel button pressed: returns a short note ('' when all is well). */
function xmCtl(name) {
  if (!xmOn()) return 'This quiz is not a Christmas Day night.';
  const x = G.xm;
  if (name === 'xm:pickstart') { if (G.phase !== 'lobby') return 'The characters are chosen in the lobby.'; if (x.pickCd) xmPickStop(); else xmPickStart(); return ''; }
  if (name === 'xm:pickend') { if (G.phase !== 'lobby') return ''; xmPickEnd(); return ''; }
  if (name === 'xm:flash') { xmFlashClear(); return ''; }
  if (name === 'xm:phones') return xmCutStep('phones') ? '' : 'Not now.';
  if (name === 'xm:torch') { if (x.screen?.kind === 'cut' && x.screen.step === 'dark') xmCutStep('phones'); return xmCutStep('torch') ? '' : 'Not now.'; }
  if (name === 'xm:lights') { if (!x.cutOn) return ''; xmLightsOn(); render(); return ''; }
  if (name === 'xm:elfend') { xmElfSpotEnd(); return ''; }
  if (name === 'xm:pickfor') { xmPickAuto(); return ''; }
  return '';
}

// ---------------------------------------------------------------- the phones' share of all this
function xmPublicScreen() {
  const sc = G.xm.screen; if (!sc) return null;
  // head: the reskinnable headings the phones show for the kinds they render by hand (elf/uncle/monopoly/final) — the phone has no settings of its own, so the host resolves these and sends them along.
  const head = { elf: { spot: xmText('elf.spot.heading'), spotBody: xmText('elf.spot.body'), win: xmText('elf.win.heading'), lose: xmText('elf.lose.heading') }, uncle: xmText('mom.uncle.heading'), monopoly: xmText('mom.monopoly.heading'), final: xmText('final.heading') };
  const now = Date.now(), out = { id: sc.id, kind: sc.kind, step: sc.step, by: sc.by || null, spotter: sc.spotter || null, ms: sc.until ? Math.max(0, sc.until - now) : 0, age: sc.t0 ? now - sc.t0 : 0, first: !!sc.first, line: sc.res?.line || '', ok: sc.res?.ok ?? null, a: sc.a || null, b: sc.b || null, title: sc.title || '', sub: sc.sub || '', head };
  if (sc.step === 'pick' && ['pinch', 'elf'].includes(sc.kind)) out.opts = xmPinchOptions(sc.by, sc);
  if (sc.kind === 'target' && sc.step === 'pick') out.targets = xmPlayers().filter((p) => p !== sc.by && xmItemsOf(p).length);
  if (sc.kind === 'ketchup') { out.elig = sc.elig; out.have = sc.have; }
  if (sc.kind === 'nominate') { out.win = sc.win; out.lose = sc.lose; out.items = XM.dishes().map((i) => ({ k: i.k, n: sc.lose.filter((v) => xmHas(v, i.k)).length })); out.k = sc.k || null; }
  if (sc.kind === 'cutrecap') out.log = sc.log || [];
  return out;
}
function xmClock() { const t = G.quiz.questions.length, i = G.phase === 'lobby' ? 0 : Math.min(G.qIndex + (['reveal', 'scoreboard'].includes(G.phase) ? 1 : 0), t); return LQ.XMAS.clock(t ? i / t : 0); }
function xmState(s) {
  if (!xmOn()) return;
  XM.applyTheme(xmSet().theme);
  const x = G.xm, q = question(), cur = ['typecard', 'countdown', 'question', 'grading', 'reveal'].includes(G.phase) ? xmDish(q) : null;
  const left = {}; for (const i of XM.ITEMS) left[i.k] = xmLeft(i.k);
  const nx = xmNextItem();
  s.xm = { plates: Object.fromEntries(xmPlayers().map((p) => [p, Object.keys(xmPlate(p))])), chars: x.chars, used: x.used, shield: x.shield, armed: x.armed, spilled: x.spilled, left, cur, win: xmWindow(), flash: x.flash && !x.flash.cleared ? x.flash : null, wave: x.waveN, seq: x.seq, theme: xmSet().theme || null,
    screen: xmPublicScreen(), clock: xmClock(), bell: !!(G.phase === 'question' && G.q?.xbell), next: nx ? nx.k : null, nextCut: !!nx?.xcut,
    cutq: G.phase === 'question' && G.q?.xcut ? { n: G.q.xcutN || 1, of: XC.DARK_QS } : null, cutOn: !!x.cutOn, phonesOff: !!x.phonesOff, nv: !!x.nv, blink: x.blink,
    players: Object.values(G.players).sort((a, b) => (a.joinedAt || 0) - (b.joinedAt || 0)).map((p) => ({ pid: p.id, name: p.name, emoji: p.emoji || '', score: p.score })), final: x.final || null, qty: xmPlayers().length,
    pick: G.phase === 'lobby' ? (() => { xmPickRun(); return { avail: xmAvail(), taken: Object.fromEntries(Object.entries(x.chars).filter(([, k]) => k)), until: x.pickCd ? x.pickCd.until : 0, ms: x.pickCd ? Math.max(0, x.pickCd.until - Date.now()) : 0, total: XC.PICK_CD_MS, running: !!x.pickCd }; })() : null };
}

// ---------------------------------------------------------------- the host screen
const xmRowHtml = (pid, fin, rank) => {
  const n = xmCountAll(pid), f = fin?.[pid];
  return `<div class="xmrow ${f?.full ? 'full' : ''}">${rank ? `<b class="xmrk">${rank}</b>` : ''}<span class="xmrn">${esc(pem(pid))} ${esc(pname(pid))}</span><b class="xmrs">${(G.players[pid]?.score || 0).toLocaleString('en-GB')}</b><span class="xmris">${XM.ITEMS.map((i) => `<i class="xmi ${xmHas(pid, i.k) ? 'on' : ''}" title="${esc(i.name)}">${XM.ico(i)}</i>`).join('')}</span><b class="xmrc">${n}/${XM.ITEMS.length}</b>${f ? `<b class="xmrd ${f.delta < 0 ? 'neg' : 'pos'}">${f.delta > 0 ? '+' : ''}${f.delta.toLocaleString('en-GB')}</b>` : ''}</div>`;
};
const xmTableHtml = (fin, byScore) => {
  const list = xmPlayers().sort((a, b) => byScore ? G.players[b].score - G.players[a].score || xmCountAll(b) - xmCountAll(a) : xmCountAll(b) - xmCountAll(a) || G.players[b].score - G.players[a].score);
  const two = list.length > 10, rows = two ? Math.ceil(list.length / 2) : list.length;
  // two columns: fill the left column top-to-bottom first, then the right (grid-auto-flow: column), not row-by-row
  return `<div class="xmtable ${two ? 'two' : ''}" style="${two ? `grid-auto-flow:column;grid-template-rows:repeat(${rows},auto)` : ''}">${list.map((p, i) => xmRowHtml(p, fin, byScore ? i + 1 : 0)).join('')}</div>`;
};
let xmCountT = null;
function xmRenderScreen() {
  const sc = G.xm.screen, cl = xmClock();
  clearInterval(xmCountT); xmCountT = setInterval(() => { const c = document.getElementById('xmCount'); if (!c) return clearInterval(xmCountT); c.textContent = Math.max(0, Math.ceil((+c.dataset.end - Date.now()) / 1000)); }, 500);
  if (sc.kind === 'cut' && typeof xmCutScene === 'function') return xmCutScene(sc);
  if (sc.kind === 'lights' && typeof xmLightsScene === 'function') return xmLightsScene(sc);
  const wrap = (inner, btn) => { stage.innerHTML = `<div class="stage-top"><div class="pillbox"><span class="hpill">${esc(xmText('night.pill'))}</span><span class="hpill">${cl.icon} ${cl.time} · ${esc(cl.scene)}</span></div></div><div class="stage-main xmstage">${inner}</div>${hostBar(`<button class="btn btn-ghost" data-act="end">End game</button>${btn}`)}`; bind(); };
  const next = (label) => `<button class="btn btn-primary" data-act="primary">${label}</button>`;
  const secs = (ms) => `<div class="xmclock" id="xmCount" data-end="${Date.now() + Math.max(0, ms)}">${Math.max(0, Math.ceil(ms / 1000))}</div>`;
  const elfPic = (cls) => (typeof xmElfHtml === 'function' ? xmElfHtml(cls) : '🧝');
  if (sc.kind === 'pinch') {
    if (sc.step === 'pick') return wrap(`<div class="xmbig">🤚 ${esc(sc.title || 'PINCH!')}</div><p class="xmline"><b>${esc(pem(sc.by))} ${esc(pname(sc.by))}</b> ${sc.sub ? esc(sc.sub.replace('You won', 'won').replace('Take', 'takes').replace(/^you /i, '')) : `was the quickest finger on that question. They may take any item from another ${xmWord()}: if they already have it, they smash the other copy.`} They are choosing on their phone right now…</p>${secs(sc.until - Date.now())}${xmTableHtml()}`, next('Pick for them ▶'));
    return wrap(`<div class="xmbig">🤚 ${sc.res?.ok ? (sc.res.destroyed ? 'SMASHED!' : 'GOTCHA!') : 'FOILED!'}</div><p class="xmline big">${esc(sc.res?.line || '')}</p>${xmTableHtml()}`, next('Continue ▶'));
  }
  if (sc.kind === 'target') {
    if (sc.step === 'pick') return wrap(`<div class="xmbig">😈 ${esc(sc.title || xmText('game.chase.title'))}</div><p class="xmline"><b>${esc(pem(sc.by))} ${esc(pname(sc.by))}</b> chooses a player: a random item comes off their ${xmWord()}. They are choosing on their phone right now…</p>${secs(sc.until - Date.now())}${xmTableHtml()}`, next('Choose for them ▶'));
    return wrap(`<div class="xmbig">😈 ${sc.res?.ok ? `OFF THE ${xmWord().toUpperCase()}!` : 'FOILED!'}</div><p class="xmline big">${esc(sc.res?.line || '')}</p>${xmTableHtml()}`, next('Continue ▶'));
  }
  if (sc.kind === 'nominate') {
    const names = (sc.win || []).map(pname).join(', ');
    if (sc.step === 'pick') return wrap(`<div class="xmbig">${esc(xmText('game.bb.title'))}</div><p class="xmline"><b>${esc(names)}</b> won the most hexagons for the winning team: tapping an item on their phone takes it off <b>every</b> player on the other team.</p>${secs(sc.until - Date.now())}${xmTableHtml()}`, next('Choose for them ▶'));
    return wrap(`<div class="xmbig">${sc.res?.ok ? '💥 GONE!' : 'NOTHING TO TAKE'}</div><p class="xmline big">${esc(sc.res?.line || '')}</p>${xmTableHtml()}`, next('Continue ▶'));
  }
  if (sc.kind === 'elf') {
    if (sc.step === 'spot') return wrap(`<div class="xmelfrun">${elfPic('run')}</div><div class="xmbig">${esc(xmText('elf.spot.heading'))}</div><p class="xmline">${esc(xmText('elf.spot.body'))}</p>${secs(sc.until - Date.now())}`, next('Skip ▶'));
    if (sc.step === 'pick') return wrap(`<div class="xmelfwave">${elfPic('wave')}</div><div class="xmbig">${esc(pname(sc.spotter))} ${esc(xmText('elf.spotted.suffix'))}</div><p class="xmline">${esc(pem(sc.spotter))} ${esc(pname(sc.spotter))} is choosing an item to take…</p>${secs(sc.until - Date.now())}${xmTableHtml()}`, next('Choose for them ▶'));
    return wrap(`<div class="xmelfwave">${elfPic(sc.res?.ok ? 'cheeky' : 'sad')}</div><div class="xmbig">${esc(sc.res?.ok ? xmText('elf.win.heading') : xmText('elf.lose.heading'))}</div><p class="xmline big">${esc(sc.res?.line || '')}</p>${xmTableHtml()}`, next('Continue ▶'));
  }
  if (sc.kind === 'ketchup') {
    const names = (l) => l.map((p) => `${esc(pem(p))} ${esc(pname(p))}`).join(', ');
    return wrap(`<div class="xmbig">🍅 THE KETCHUP QUESTION IS NEXT</div><p class="xmline">Only a ${xmWord()} with all nine other items can win the ketchup. Everyone with a full ${xmWord()} who gets the next question right wins it.</p>${sc.elig.length ? `<p class="xmline big">In the running: ${names(sc.elig)}</p>` : `<p class="xmline big">Nobody has a full ${xmWord()} yet, so nobody can win it this time. Answer for points!</p>`}${sc.have.length ? `<p class="xmline small">Already won it: ${names(sc.have)}</p>` : ''}${xmTableHtml()}`, next('Ketchup question ▶'));
  }
  if (sc.kind === 'cutrecap') {
    const log = sc.log || [], tot = {}; for (const pid of xmPlayers()) tot[pid] = 0;
    for (const lq of log) for (const [pid, r] of Object.entries(lq.by || {})) tot[pid] = (tot[pid] || 0) + (r.points || 0);
    const qRows = log.map((lq, i) => `<div class="xmcqrow"><b>Q${i + 1}</b><span>${esc(lq.text)}</span><span class="xmcqright">✔ ${esc(lq.right)}</span></div>`).join('');
    const pRows = xmPlayers().sort((a, b) => tot[b] - tot[a]).map((pid) => `<div class="xmrow"><span class="xmrn">${esc(pem(pid))} ${esc(pname(pid))}</span><b class="xmrc">${log.filter((lq) => lq.by?.[pid]?.correct).length}/${log.length}</b><b class="xmrd ${tot[pid] < 0 ? 'neg' : 'pos'}">${tot[pid] > 0 ? '+' : ''}${tot[pid].toLocaleString('en-GB')}</b></div>`).join('');
    return wrap(`<div class="xmbig">${esc(xmText('mom.cutrecap.heading'))}</div><div class="xmcqlist">${qRows}</div><div class="xmtable">${pRows}</div>`, next('Carry on ▶'));
  }
  if (sc.kind === 'uncle') return wrap(`<div class="xmbig">${esc(xmText('mom.uncle.heading'))}</div><p class="xmline big">${esc(sc.res?.line || '')}</p>${xmTableHtml()}`, next('Continue ▶'));
  if (sc.kind === 'monopoly') return wrap(`<div class="xmbig">${esc(xmText('mom.monopoly.heading'))}</div><p class="xmline">${esc(xmText('mom.monopoly.body'))}</p><p class="xmline big">${esc(sc.res?.line || '')}</p>`, next('Continue ▶'));
  if (sc.kind === 'board') return wrap(`<div class="xmbig">${esc(xmText('mom.board.heading'))}</div><p class="xmline small">After ${sc.qn} questions: points, and how many of the ${XM.ITEMS.length} items each player has on their ${xmWord()}</p>${xmTableHtml(null, true)}`, next('Carry on ▶'));
  if (sc.kind === 'table') return wrap(`<div class="xmbig">${esc(xmText('mom.table.heading'))}</div><p class="xmline small">${XM.ITEMS.map((i) => `${XM.ico(i)} ${i.name} · ${xmLeft(i.k)} left`).join(' &nbsp;·&nbsp; ')}</p>${xmTableHtml()}`, next('Carry on ▶'));
  if (sc.kind === 'final') {
    const fin = G.xm.final || {}, full = xmPlayers().filter((p) => fin[p]?.full);
    return wrap(`<div class="xmbig">${esc(xmText('final.heading'))}</div><p class="xmline">${full.length ? `A full ${xmWord()}: ${esc(full.map(pname).join(', '))}. +${XC.FULL.toLocaleString('en-GB')} each!` : `Nobody completed their ${xmWord()}.`} Every missing item costs ${Math.abs(XC.MISSING).toLocaleString('en-GB')}.</p>${xmTableHtml(fin)}`, next('Final results 🏆'));
  }
  return wrap('', next('Continue ▶'));
}
/** Boxes that sit over the stage (the item up for grabs, who collected it) go just under the title bar, so they never cover the round, the question number or the answers' writing. */
function xmBelowTop(el) { const tb = document.querySelector('.stage-top'); el.style.top = Math.round((tb ? tb.getBoundingClientRect().bottom : 70) + 8) + 'px'; }
let xmWaveAt = 0;
/** Over the stage: the clock, the item up for grabs and the one coming next, who collected it, the power cut, and the elf running across now and then. */
function xmDecorate() {
  ['xmhud', 'xmclock', 'xmchip', 'xmgot', 'xmnext', 'xmdropped', 'xmdrop'].forEach((id) => document.getElementById(id)?.remove());
  if (G && xmOn() && G.xm.flash && !G.xm.flash.cleared && !document.getElementById('xmflash')) xmFlashShow(); // a power is still up until the host clears it
  if (typeof xmCutRefresh === 'function') xmCutRefresh();
  // in the dark nobody can see the round card or the "how this question works" card: they go by themselves
  if (G && xmOn() && G.xm.cutOn && !G.xm.screen && ['round', 'typecard'].includes(G.phase) && G.xm.skipKey !== G.phase + G.qIndex) {
    G.xm.skipKey = G.phase + G.qIndex; const ph = G.phase, qi = G.qIndex;
    setTimeout(() => { if (xmOn() && G.xm.cutOn && G.phase === ph && G.qIndex === qi && !G.xm.screen) primaryAction(); }, 500);
  }
  if (!G || !xmOn() || G.phase === 'lobby' || G.phase === 'final') return;
  // Everything the game adds to the host screen lives in ONE strip inside the title bar (`.stage-top`), under the round and question pills: it is part of the page layout, so it
  // can never sit on the question, the answers or the timer, and it never moves. (The screen's own fixed layers are only the full-screen moments: the power banner, the doorbell, the dark.)
  document.body.classList.toggle('xm-notrees', ['question', 'grading', 'reveal', 'scoreboard'].includes(G.phase)); // the trees stay off the answers
  const top = document.querySelector('#stage .stage-top'); if (!top || G.xm.screen) { xmBotPlay(); return; }
  const parts = [], q = question(), k = ['typecard', 'countdown', 'question'].includes(G.phase) ? xmDish(q) : null, cl = xmClock();
  if (!G.xm.cutOn) parts.push(`<span id="xmclock" class="xh xh-clock"><span>${cl.icon}</span><b>${cl.time}</b><small>${esc(cl.scene)}</small></span>`);
  if (k && !G.xm.cutOn) {
    const it = XM.item(k), R = XM.RARITY[it.rar], left = xmLeft(k), grp = !partyPlain(q);
    if (it.ketchup) parts.push(`<span id="xmchip" class="xh xh-chip ketchup">${XM.ico(it)} <b>THE KETCHUP QUESTION</b><small>Only a full ${xmWord()} (all nine other items) can win it. It can never be stolen.</small></span>`);
    else parts.push(`<span id="xmchip" class="xh xh-chip">${XM.ico(it)} <b>${grp ? 'Survive to win' : 'Win'} the ${esc(it.name)}</b><small>${esc(it.cat)} · ${R.stars} ${R.label}${grp ? '' : ' · ' + esc(R.how)} · ${left} left</small></span>`);
  }
  // "coming next": from the question onwards
  const nx = !G.xm.cutOn && ['question', 'grading', 'reveal', 'scoreboard'].includes(G.phase) ? xmNextItem() : null;
  if (nx?.k) { const it = XM.item(nx.k), R = XM.RARITY[it.rar]; parts.push(`<span id="xmnext" class="xh xh-next"><small>Coming next</small>${XM.ico(it)} <b>${esc(it.name)}</b> <span>${R.stars}</span></span>`); }
  if (['reveal', 'scoreboard'].includes(G.phase) && G.q?.xgot && !G.xm.cutOn) {
    const by = {}; for (const g of G.q.xgot) (by[g.k] = by[g.k] || []).push(g.pid);
    const bits = Object.entries(by).map(([kk, ps]) => `${XM.ico(XM.item(kk))} ${esc(XM.item(kk).name)}: ${esc(ps.map(pname).join(', '))}`);
    const slow = (G.q.xslow || []).length ? `<span>😬 Right but too slow: ${esc(G.q.xslow.map(pname).join(', '))}</span>` : '';
    const other = (G.q.xdrop || []).filter((d) => d.why !== 'wrong'), lost = other.length ? `<span>😱 Dropped: ${esc(other.map((d) => `${pname(d.pid)} (${XM.item(d.k)?.name})`).join(', '))}</span>` : '';
    if (bits.length || slow || lost) parts.push(`<span id="xmgot" class="xh xh-got">${bits.length ? `<b>🍽 Collected</b> ${bits.join(' · ')}` : '<b>🍽 Nobody collected anything</b>'}${slow}${lost}</span>`);
    // three wrong in a row: its own notice, naming who lost what
    const wr = (G.q?.xdrop || []).filter((d) => d.why === 'wrong' && XM.item(d.k));
    if (wr.length) parts.push(`<span id="xmdrop" class="xh xh-drop"><b>😱 ${XC.WRONG_RUN} WRONG IN A ROW</b>${wr.map((d) => `<span><b>${esc(pem(d.pid))} ${esc(pname(d.pid))}</b> lost ${XM.ico(XM.item(d.k))} ${esc(XM.item(d.k).name)}</span>`).join('')}</span>`);
  }
  if (parts.length) { const hud = document.createElement('div'); hud.id = 'xmhud'; hud.className = 'xmhud'; hud.innerHTML = parts.join(''); top.style.flexWrap = 'wrap'; top.appendChild(hud); }
  if (['reveal', 'scoreboard'].includes(G.phase) && Date.now() - xmWaveAt > 90000 && chance(0.3) && !G.xm.cutOn) { xmWaveAt = Date.now(); xmElfWave(); G.xm.waveN++; broadcastState(); }
  xmBotPlay();
}
function xmElfWave() {
  document.getElementById('xmelf')?.remove();
  const el = document.createElement('div'); el.id = 'xmelf'; el.className = 'xmelf ' + partyPick(['run', 'peek', 'peek-r']); el.innerHTML = typeof xmElfHtml === 'function' ? xmElfHtml(el.className.includes('run') ? 'run' : 'peek') : '🧝';
  document.body.appendChild(el); sound(el.className.includes('run') ? 'elfrun' : 'elfpeek'); setTimeout(() => el.remove(), 7000);
}
function xmBellShow() {
  const el = document.createElement('div'); el.className = 'xmbell'; el.innerHTML = '<div class="xmbell-i">🔔</div><div class="xmbell-t">DING DONG!</div><div class="xmbell-s">Auntie Maureen is at the door with a bonus: DOUBLE POINTS on this question!</div>';
  document.body.appendChild(el); sound('ding'); setTimeout(() => el.classList.add('out'), 3600); setTimeout(() => el.remove(), 4400);
}
/** In auto mode the host's clicks come from the phones, so a screen waiting for a choice must not be skipped by the auto-advance. */
function xmArmAuto() { /* nothing: scheduleAuto already stands down while a screen is up (host.html) */ }

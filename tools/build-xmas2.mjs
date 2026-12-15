// Builds the Christmas Day night, version 2 (15 December 2026 rules). Fills every round from the question bank (no AI) and lays the night out on fixed
// question numbers, because the elf, the plate scoreboards and the power cut all run on question numbers (assets/xmas-data.js CFG).
//   LQ_PASSWORD=... node tools/build-xmas2.mjs [--title "Christmas Day · 19 Dec"] [--save] [--id <existing quiz id>] [--fake]
// --fake builds the layout from placeholder questions (no server, no password) and writes tools/xmas2-fake.json for the headless tests.
// Always writes tools/xmas2-last.json. --save saves it (a new quiz, or --id to replace an existing one).
import fs from 'node:fs'; import vm from 'node:vm'; import path from 'node:path'; import url from 'node:url';
const here = path.dirname(url.fileURLToPath(import.meta.url)), ROOT = path.join(here, '..');
const args = process.argv.slice(2), arg = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d), has = (k) => args.includes(k);
const FAKE = has('--fake');
const KEY = 'sb_publishable_RGaIB8W145BFCWzOxamQvA_7VIkTHMU';
const api = async (action, body) => {
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch('https://safcrtrfdzsnftghibot.supabase.co/functions/v1/quiz-api', { method: 'POST', headers: { 'content-type': 'application/json', apikey: KEY, Authorization: 'Bearer ' + KEY }, body: JSON.stringify({ password: process.env.LQ_PASSWORD, action, ...body }) });
      const d = await r.json().catch(() => ({})); if (!r.ok || d.error) throw new Error(d.error || 'HTTP ' + r.status); return d;
    } catch (e) { if (i === 3) throw e; await new Promise((s) => setTimeout(s, 1500)); }
  }
};
const uid = (p) => p + '_' + Math.random().toString(36).slice(2, 10);
const shuffle = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

const ctxv = { document: { addEventListener() {}, querySelector() { return null; }, querySelectorAll() { return []; }, createElement() { return { style: {}, setAttribute() {}, appendChild() {} }; }, head: { appendChild() {} } }, location: { href: 'https://letsquiz.uk/', search: '', pathname: '/' }, navigator: { userAgent: 'node' }, localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} }, sessionStorage: { getItem() { return null; }, setItem() {}, removeItem() {} }, setTimeout, clearTimeout, setInterval, clearInterval, console, fetch, URLSearchParams, URL, crypto };
ctxv.window = ctxv; vm.createContext(ctxv);
for (const f of ['assets/common.js', 'assets/xmas-data.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctxv);
const LQ = ctxv.LQ, X = LQ.XMAS, XC = X.CFG;

const TITLE = arg('--title', 'Christmas Day · ' + new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }));
const settings = { ...LQ.DEFAULT_SETTINGS, brand: 'xmas', xmas: { on: true }, hostPanel: true, screenClean: true, hostUi: { panel: ['skip', 'end', 'back', 'music', 'call', 'fs', 'audiofix', 'pause', 'cam', 'hurry', 'brkplus', 'brkminus', 'addbots'] }, scoreEvery: 'round', showAnswersOnPhones: true };

// ---------------------------------------------------------------- what each dish asks (category in the bank, and the mix of question types: plenty of variety)
const DISH = {
  turkey: { cat: 'Christmas', mix: { choice: 4, text: 2, tf: 1, order: 1, wheel: 1, rhyme: 1 } },
  potatoes: { cat: 'Christmas films', mix: { choice: 3, text: 2, reveal: 2, dingbat: 1, tf: 1, highlow: 1 } },
  pigs: { cat: 'Christmas songs', mix: { tune: 5, choice: 2, text: 1, highlow: 1 } },
  stuffing: { cat: 'History', mix: { choice: 3, text: 2, order: 1, tf: 1 } },
  parsnips: { cat: 'Geography', mix: { pin: 3, choice: 2, nearest: 1, tf: 1 } },
  sprouts: { cat: 'Food and drink', mix: { choice: 3, text: 1, wheel: 1, tf: 1, rhyme: 1 } },
  gravy: { cat: 'Christmas TV', mix: { choice: 2, text: 2, highlow: 1, rhyme: 1 } },
  cranberry: { cat: 'Sport', mix: { choice: 2, text: 1, nearest: 1, tf: 1, pin: 1 } },
  yorkie: { cat: 'Science', mix: { choice: 3, order: 1, tf: 1, nearest: 1 } },
};
// ---------------------------------------------------------------- the night, by question number (questions only, slides do not count)
// special: what sits at that number instead of a plain item question. cut: the four in the dark. The rest are item questions.
const SPECIAL = { 15: 'potato', 27: 'wipeout:stuffing', 31: 'ketchup', 35: 'koth', 44: 'chase', 50: 'blockbusters', 56: 'cut', 57: 'cut', 58: 'cut', 59: 'cut', 64: 'ketchup', 69: 'wipeout:sprouts', 74: 'race', 81: 'ketchup', 83: 'unique', 84: 'smash', 85: 'smash', 86: 'smash', 87: 'smash', 88: 'smash', 89: 'chase' };
const TOTAL = 89;
// rounds: [first question number, title, intro]
const ROUNDS = [[1, '🧦 Stockings and presents', 'Morning has broken. Time to start collecting.'], [21, '🍳 Cooking the dinner', 'The kitchen is a war zone.'], [31, '🍅 The Ketchup Question', 'You need all nine items. Beat the 1% question and the ketchup is yours.'], [32, '🎁 Presents and carols', 'Wrapping paper everywhere.'],
  [44, '😈 The Chaser', 'Lose, and you lose something off your plate.'], [45, '🍽 The big dinner', 'Everybody to the table!'], [56, '🕯 Power Cut', 'Lights out.'], [60, "👑 The King's speech", 'Everybody stand.'], [64, '🍅 The Ketchup Question', 'You need all nine items. Beat the 1% question and the ketchup is yours.'],
  [65, '📺 Telly and the board games', 'The King has spoken. Now the arguing begins.'], [81, '🍅 The Ketchup Question', 'The last chance for the ketchup.'], [82, '🥃 Leftovers', 'Cold turkey sandwiches and late-night telly.'], [84, 'Double Points: Answer Smash', ''], [89, 'The Final Chase', '']];

const need = {}; // type request list: [{ key, cat, type, n, diff }]
const askList = [];
for (const [k, d] of Object.entries(DISH)) for (const [type, n] of Object.entries(d.mix)) askList.push({ key: k + '|' + type, topic: d.cat, type, n, diff: X.RARITY[X.item(k).rar].diff });
const dishSlots = []; for (let n = 1; n <= TOTAL; n++) if (!SPECIAL[n]) dishSlots.push(n);
const wantDish = Object.values(DISH).reduce((a, d) => a + Object.values(d.mix).reduce((x, y) => x + y, 0), 0);
console.log(`${dishSlots.length} item-question slots, dish mixes add up to ${wantDish}`);

// ---------------------------------------------------------------- getting the questions
const used = []; // texts already taken, so the bank is never asked for the same one twice
const timeFor = (q) => LQ.timeFor(q.kind || q.type, settings);
let fakeN = 0;
async function fetchQs(topic, type, n, diff, extra = {}) {
  if (FAKE) { return Array.from({ length: n }, () => { const q = LQ.newQuestion(type === 'reveal' ? 'text' : type, settings); fakeN++; q.text = `${topic} ${type} #${fakeN}`; q.difficulty = diff;
    if (q.type === 'choice') { q.options.forEach((o, i) => { o.text = 'Option ' + 'ABCD'[i]; }); q.correct = q.options[0].id; } if (q.type === 'text') q.answers = ['x']; if (q.type === 'nearest') { q.answer = '10'; } return q; }); }
  const out = []; let tries = 0;
  while (out.length < n && tries < 4) {
    tries++;
    const ask = { topic, title: topic, brief: '', usedPictures: [], count: Math.min(n - out.length, ['potato', 'koth', 'blockbusters', 'chase', 'wipeout', 'race', 'unique'].includes(type) ? 1 : 6), difficulty: diff || 'mixed', useBank: true, bankOnly: true, types: [type], avoid: used.slice(-300), ...extra };
    let res; try { res = await api('generate', { ...ask, quizId: QUIZ_ID }); } catch (e) { console.log(`  ${topic} ${type}: ${e.message}`); break; }
    if (!res.questions?.length) break;
    for (const q of res.questions) { const key = GAME_TYPES.includes(q.type) ? 'g:' + (q.id || JSON.stringify(q.rows || q.pairs || q.text || '').slice(0, 400)) : GENERIC.includes(q.kind || q.type) ? 'k:' + norm(q.phrase || (q.track ? q.track + ' ' + q.artist : '') || (q.answers || [])[0] || q.smash || q.id) : q.text; if (used.includes(key)) continue; if (isBanned(q)) { dupes++; used.push(key); console.log('  skipped (in a warm-up):', String(q.text).slice(0, 70)); continue; } q.time = timeFor(q); used.push(key); out.push(q); }
  }
  return out;
}
let QUIZ_ID = arg('--id', null);
// ---- nothing that has been in a warm-up (or the Christmas warm-ups' boards) may be asked tonight: every string in those quizzes goes on a banned list
const norm = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const banned = new Set(); let bannedFrom = [];
if (!FAKE) {
  const list = (await api('list', {})).quizzes || [];
  const warm = list.filter((q) => /warm-?up|earn points before|box clever|bridge of lies/i.test(q.title) && q.id !== QUIZ_ID);
  const walk = (n) => { if (typeof n === 'string') { const t = norm(n); if (t.length >= 12) banned.add(t); } else if (Array.isArray(n)) n.forEach(walk); else if (n && typeof n === 'object') Object.values(n).forEach(walk); };
  for (const w of warm) { try { const g = await api('get', { id: w.id }); walk(g.quiz?.questions || g.questions || []); bannedFrom.push(w.title); } catch (e) { console.log('could not read warm-up', w.title, e.message); } }
  console.log(`Warm-up check: ${bannedFrom.length} quizzes read, ${banned.size} strings banned`);
}
const GAME_TYPES = ['potato', 'koth', 'blockbusters', 'chase', 'race', 'unique', 'wipeout', 'smash'];
// picture, dingbat, tune and wheel questions share generic wording ("Picture Reveal: who is this?"), so they are matched on their answer instead
const GENERIC = ['reveal', 'dingbat', 'tune', 'wheel', 'smash', 'catchphrase'];
const isBanned = (q) => {
  if (!banned.size || GAME_TYPES.includes(q.type)) return false;
  if (GENERIC.includes(q.kind || q.type)) { const k = norm(q.phrase || (q.track ? q.track + ' ' + q.artist : '') || (q.answers || [])[0] || q.smash || ''); return k.length >= 8 && banned.has(k); }
  const t = norm(q.text); if (t.length >= 12 && banned.has(t)) return true; const ans = [q.answers?.[0], q.options?.find?.((o) => o.id === q.correct)?.text, q.answer].filter(Boolean).map(norm); return false && ans.length; };
let dupes = 0;
if (!FAKE && !QUIZ_ID && has('--save')) { const r = await api('save', { quiz: LQ.quizForSave(LQ.normalizeQuiz({ title: TITLE, settings, rounds: [], questions: [] })) }); QUIZ_ID = r.quiz.id; console.log('Draft created', QUIZ_ID); }

const short = [];
const pools = {}; // dish -> questions
for (const a of askList) {
  const [k] = a.key.split('|'); pools[k] = pools[k] || [];
  // the picture, dingbat and tune stock is not filed under "Christmas films" and the like: try the topic, then looser ones
  const topics = a.type === 'reveal' || a.type === 'dingbat' ? ['General knowledge', a.topic] : a.type === 'tune' ? [a.topic, 'Christmas music', 'Christmas', 'Music', 'Pop music'] : [a.topic];
  const got = []; for (const t of topics) { if (got.length >= a.n) break; got.push(...await fetchQs(t, a.type, a.n - got.length, a.diff)); }
  // short of one type: top up with plain multiple choice from the same category
  if (got.length < a.n) { short.push(`${a.topic} ${a.type}: ${got.length}/${a.n}`); got.push(...await fetchQs(a.topic, 'choice', a.n - got.length, a.diff)); }
  if (got.length < a.n) got.push(...await fetchQs('General knowledge', 'choice', a.n - got.length, a.diff)); // the topic is used up: general knowledge fills the gap
  got.forEach((q) => { q.xi = k; q.category = q.category || a.topic; });
  pools[k].push(...got); console.log(`  ${a.topic} · ${a.type}: ${got.length}/${a.n}`);
}
// a few spares (one multiple-choice per dish) for any special slot the bank cannot fill
const spares = [];
for (const [k, d] of Object.entries(DISH)) { const r = await fetchQs(d.topic || d.cat, 'choice', 1, X.RARITY[X.item(k).rar].diff); r.forEach((q) => { q.xi = k; q.category = d.cat; }); spares.push(...r); }
// the special questions
const sp = {};
async function special(name, topic, type, n = 1, extra = {}) { const r = []; for (const t of [topic, 'General knowledge', 'Sport', 'Music', 'Entertainment', 'History']) { if (r.length >= n) break; r.push(...await fetchQs(t, type, n - r.length, 'medium', extra)); } if (r.length < n) short.push(`${name}: ${r.length}/${n}`); return r; }
const games = { potato: await special('Hot Potato', 'General knowledge', 'potato'), koth: await special('King of the Hill', 'General knowledge', 'koth'), blockbusters: await special('Blockbusters', 'General knowledge', 'blockbusters'), chase: await special('The Chase', 'General knowledge', 'chase', 2),
  race: await special('The Race', 'General knowledge', 'race'), unique: await special('Only One', 'Christmas', 'unique'), smash: await special('Answer Smash', 'Christmas', 'smash', 5), cut: await special('Power cut', 'General knowledge', 'choice', 4, { difficulty: 'medium' }),
  wipeStuffing: await special('Wipeout', 'History', 'wipeout'), wipeSprouts: await special('Wipeout', 'Food and drink', 'wipeout') };

// ---------------------------------------------------------------- lay it out
const slide = (text, body, extra = {}) => ({ ...LQ.newQuestion('slide', settings), id: uid('q'), text, body, ...extra });
// item questions: dish counts in order, no dish twice running, no question type twice running (as far as the numbers allow)
const pending = Object.fromEntries(Object.entries(pools).map(([k, l]) => [k, shuffle(l)]));
function nextItem(lastDish, lastType, wantByDish) {
  const dishes = Object.keys(pending).filter((k) => pending[k].length).sort((a, b) => pending[b].length / (wantByDish[b] || 1) - pending[a].length / (wantByDish[a] || 1));
  for (const strict of [2, 1, 0]) for (const k of dishes) {
    if (strict >= 1 && k === lastDish) continue;
    const i = pending[k].findIndex((q) => strict < 2 || (q.kind || q.type) !== lastType); if (i < 0) continue;
    return pending[k].splice(i, 1)[0];
  }
  return null;
}
const wantByDish = Object.fromEntries(Object.entries(pools).map(([k, l]) => [k, l.length]));
const seq = []; // [questionNumber, question]
let lastDish = null, lastType = null;
const ketchups = shuffle(X.KETCHUP_QS).slice(0, 3).sort((a, b) => b.pct - a.pct);
let ki = 0, ci = 0, cutI = 0, smashI = 0;
for (let n = 1; n <= TOTAL; n++) {
  const sp_ = SPECIAL[n]; let q = null;
  if (sp_ === 'potato') q = games.potato[0]; else if (sp_ === 'koth') { q = games.koth[0]; if (q) { q.maxRounds = 30; q.h2hWins = 3; } } else if (sp_ === 'blockbusters') q = games.blockbusters[0];
  else if (sp_ === 'chase') q = games.chase[ci++]; else if (sp_ === 'race') q = games.race[0]; else if (sp_ === 'unique') q = games.unique[0]; else if (sp_ === 'smash') q = games.smash[smashI++];
  else if (sp_ === 'cut') { q = games.cut[cutI++]; if (q) { q.xcut = true; q.time = XC.CUT_TIME; delete q.xi; } }
  else if (sp_?.startsWith('wipeout')) { q = (sp_.endsWith('stuffing') ? games.wipeStuffing : games.wipeSprouts)[0]; if (q) q.xi = sp_.split(':')[1]; }
  else if (sp_ === 'ketchup') { const kd = ketchups[ki++]; q = { ...LQ.newQuestion('club', settings), id: uid('q'), text: kd.text, answers: kd.answers.slice(), pct: kd.pct, why: kd.why, handMade: true, category: 'The 1% question', difficulty: 'hard', media: { kind: 'none' }, partial: false, xi: 'ketchup', time: 60 }; }
  else { q = nextItem(lastDish, lastType, wantByDish); lastDish = q?.xi || lastDish; lastType = q ? (q.kind || q.type) : lastType; }
  if (!q && sp_ && sp_ !== 'ketchup') { q = nextItem(lastDish, lastType, wantByDish) || spares.shift() || null; if (q) short.push(`#${n} ${sp_} filled with an item question`); }
  if (!q) { short.push('no question for #' + n); continue; }
  q.id = q.id || uid('q'); seq.push([n, q]);
}
// rounds and slides
const rounds = [], questions = [];
const welcome = { id: uid('r'), title: 'Welcome', intro: '', brief: '', mix: {}, count: 0, types: [], practice: false }; rounds.push(welcome);
const fam = X.CHARS.map((c) => `${c.icon} ${c.name}: ${c.power}`).join('\n');
questions.push(
  slide('Welcome to Christmas Day!', 'Join on your phone at letsquiz.uk/play. Tonight is one long Christmas Day, from stockings at 7am to midnight, and everybody is building a Christmas dinner.', { round: welcome.id }),
  slide('🎄 Build your Christmas dinner', `Every question belongs to a category, and every category is a dish: ${X.dishes().map((i) => `${i.icon} ${i.name}`).join(', ')}. Get a question right to win the item for your plate. Rare items go to the fastest 1 right answer, uncommon to the fastest 2, common to the fastest 4.\n\nThe last item is 🍅 tomato ketchup. You need all nine other items first: then everyone with a full plate who gets a ketchup question right wins it, and it can never be stolen.\n\nBeware: the elf, the quickest finger and the group games can take things from your plate. Three wrong answers in a row costs you an item.\n\nAt the end, every item missing costs you 2,000 points. A full plate pays 5,000.`, { round: welcome.id }),
  slide('👨‍👩‍👧 Meet the family', `Everyone picks a family member in the lobby, first come first served, with a quirk that always works and one power to play between questions. Tap 🍽 on your phone to see yours.\n\n${fam}`, { round: welcome.id }));
let cur = null;
for (const [n, q] of seq) {
  const rd = ROUNDS.filter(([from]) => from <= n).pop();
  if (!cur || cur.from !== rd[0]) { cur = { from: rd[0], r: { id: uid('r'), title: rd[1], intro: rd[2], brief: '', mix: {}, count: 0, types: [], practice: false, ...(rd[1].startsWith('Double') ? { double: true } : {}) } }; rounds.push(cur.r); }
  q.round = cur.r.id; cur.r.mix[q.kind === 'reveal' ? 'text' : q.type] = (cur.r.mix[q.kind === 'reveal' ? 'text' : q.type] || 0) + 1; cur.r.count++;
  questions.push(q);
  if (n === 44) { // half-time straight after the chaser
    const hr = { id: uid('r'), title: 'Half-time', intro: '', brief: '', mix: {}, count: 0, types: [], practice: false }; rounds.push(hr);
    questions.push(slide('Half-time!', 'Top up your drinks, stretch your legs and check your plate. The dinner is only half cooked.', { round: hr.id, break: true, breakMins: 15 }));
  }
}
for (const r of rounds) r.types = Object.keys(r.mix);
settings.rounds = rounds;
const quiz = LQ.normalizeQuiz({ title: TITLE, settings, rounds, questions });
if (QUIZ_ID) quiz.id = QUIZ_ID;

// ---------------------------------------------------------------- checks
const bad = []; quiz.questions.forEach((q, i) => { const p = FAKE ? [] : LQ.validate(q); if (p.length) bad.push(`#${i + 1} ${String(q.text || q.type).slice(0, 50)}: ${p[0]}`); });
const real = quiz.questions.filter((q) => q.type !== 'slide'), types = {}; for (const q of real) { const t = q.kind || q.type; types[t] = (types[t] || 0) + 1; }
let n = 0; const at = {}; quiz.questions.forEach((q) => { if (q.type !== 'slide') { n++; at[n] = q; } });
console.log(`\n${quiz.rounds.length} rounds, ${quiz.questions.length} items (${real.length} questions). Types: ${JSON.stringify(types)}`);
console.log('elf after', XC.ELF_AT.map((x) => x + ':' + (at[x] ? (at[x].kind || at[x].type) : 'MISSING')).join(' '), '| plates after', XC.TABLE_AT.join(','));
console.log('power cut:', Object.entries(at).filter(([, q]) => q.xcut).map(([i]) => i).join(','), '| chases at', Object.entries(at).filter(([, q]) => q.type === 'chase').map(([i]) => i).join(','));
const out = path.join(here, FAKE ? 'xmas2-fake.json' : 'xmas2-last.json'); fs.writeFileSync(out, JSON.stringify(LQ.quizForSave(quiz), null, 1));
console.log(`warm-up duplicates skipped: ${dupes}`);
if (short.length) console.log('SHORT:', short.join('; '));
if (bad.length) console.log('NOT PLAYABLE:', bad.join('\n  '));
if (has('--save') && !FAKE) { const r = await api('save', { quiz: LQ.quizForSave(quiz) }); console.log('SAVED', r.quiz?.id || JSON.stringify(r).slice(0, 200)); } else console.log('(nothing saved)');

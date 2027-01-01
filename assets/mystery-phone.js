/* Let's Quiz: the murder mystery night, the phone's half. The screen follows the big screen; the case file (exhibits,
 * statements, what this team has been told) is always a tap away; in a questioning round the captain picks a suspect
 * and a question, and the answer comes to every phone in that team, with the suspect's face and voice. Any phone in a
 * team can work a lock; the captain gives the hunch and locks in the accusation.
 * The screen is drawn again only when something on it changes, so films and scrolling are left alone. */
const MYSP = { sig: '', pick: '', exMode: false, pending: null, seen: null, sheet: '', tab: 'ev', until: 0, clockT: null, sent: {}, confirm: false, lock: null, spoke: '', blocked: false };
const MYS_TIMED = ['questions', 'lock', 'hunch', 'accuse', 'interval'];
const mysPhoneAudio = new Audio();
// a phone only lets a sound start by itself once it has played one from a tap
let mysUnlocked = false;
document.addEventListener('pointerdown', () => {
  if (!P.state?.mys) return;
  if (MYSP.blocked) { MYSP.blocked = false; mysUnlocked = true; mysPhoneAudio.play().catch(() => {}); return; } // the voice that was waiting for a tap
  if (mysUnlocked) return;
  mysUnlocked = true;
  if (!mysPhoneAudio.src) { mysPhoneAudio.src = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA='; mysPhoneAudio.play().catch(() => { mysUnlocked = false; }); }
}, true);
function mysSpeak(url) { if (!url) return; MYSP.blocked = false; mysPhoneAudio.src = url; mysPhoneAudio.play().catch((e) => { if (e?.name === 'NotAllowedError') MYSP.blocked = true; }); }

const mysMine = (m) => m.asked?.[P.pid] || [];
const mysPerson = (m, k) => m.people?.[k] || { name: k };

/** Called on every update while a mystery item is up. */
function mysPhone(s) {
  const m = s.mys;
  if (MYSP.pending && (mysMine(m).length > MYSP.pending.had || Date.now() - MYSP.pending.at > 6000)) MYSP.pending = null;
  else if (MYSP.pending && Date.now() - MYSP.pending.sent > 1800) { MYSP.pending.sent = Date.now(); send('answer', { pid: P.pid, qId: s.q.id, answer: MYSP.pending.a }); }
  if (MYS_TIMED.includes(m.step)) MYSP.until = Date.now() + (m.remainingMs || 0);
  // a tap that has not shown up in the state yet is sent again
  for (const [k, x] of Object.entries(MYSP.sent)) {
    if (x.item !== m.item || x.done(m) || Date.now() - x.at > 7000) delete MYSP.sent[k];
    else if (Date.now() - x.last > 1800) { x.last = Date.now(); send('answer', { pid: P.pid, qId: s.q.id, answer: x.a }); }
  }
  const team = [m.lock?.open?.[P.pid] || '', m.lock?.wrong?.[P.pid] || 0, m.lock?.hint ? 'h' : '', m.hunch?.[P.pid] || '', JSON.stringify(m.picks?.[P.pid] || {}), m.lockedAt?.[P.pid] ? 'L' : '', JSON.stringify(m.won?.[P.pid] || {}), MYSP.confirm ? 'c' : ''];
  const sig = [m.item, m.step, m.card, s.paused ? 'p' : '', m.file.length, m.met.length, mysMine(m).length, m.allow, MYSP.pick, MYSP.exMode ? 'x' : '', MYSP.pending ? 'w' : '', P.member ? 'm' : '', ...team].join(':');
  if (sig !== MYSP.sig || !$('#mysroot')) { MYSP.sig = sig; mysDraw(s); }
  if (m.solo) mysNarrate(m);
  // an answer that has just arrived is shown and spoken
  const n = mysMine(m).length;
  if (MYSP.seen === null || n < MYSP.seen) MYSP.seen = n;
  else if (n > MYSP.seen) { MYSP.seen = n; mysShowAnswer(m, mysMine(m)[n - 1]); try { navigator.vibrate && navigator.vibrate(120); } catch {} }
  mysSheetSync(m);
}

// ---- playing alone: there is no big screen, so the phone reads everything out and moves the night on
const mysVoice = (m) => (MYS_TIMED.includes(m.step) ? (m.step === 'questions' ? '' : m.audio) : m.c?.audio) || '';
function mysNarrate(m) {
  const key = m.item + ':' + m.card; if (key === MYSP.spoke) return;
  MYSP.spoke = key;
  const url = mysVoice(m);
  if (url) mysSpeak(url); else mysPhoneAudio.pause();
}
function mysSoloBar(m) {
  const mine = P.pid, btn = (label, cls = 'btn-primary btn-lg') => `<button class="btn ${cls} btn-block" data-mysnext="${mysEsc(m.item)}:${m.card}">${label}</button>`;
  const voice = mysVoice(m) ? '<button class="btn btn-ghost btn-block" data-mysvoice>🔊 Hear it again</button>' : '';
  let next = '';
  if (!MYS_TIMED.includes(m.step)) next = btn(m.step === 'reveal' && m.card === (m.n || 0) - 1 ? 'See how you did ▶' : 'Next ▶');
  else if (m.step === 'questions') next = MYSP.pending ? '' : btn('Done questioning ▶', (m.used?.[mine] || 0) < m.allow ? 'btn-ghost' : 'btn-primary btn-lg');
  else if (m.step === 'lock') next = m.lock?.open?.[mine] ? btn('Carry on ▶') : btn('Give up: open it for me', 'btn-ghost');
  else if (m.step === 'hunch') next = m.hunch?.[mine] ? btn('Carry on ▶') : '';
  else if (m.step === 'interval') next = btn('Carry on ▶');
  else if (m.step === 'accuse') next = m.lockedAt?.[mine] ? btn('To the reveal ▶') : '';
  return voice + next;
}

function mysDraw(s) {
  const m = s.mys;
  let body = '';
  if (m.step === 'questions') body = mysQuestionsHtml(s);
  else if (m.step === 'lock') body = mysLockHtml(m);
  else if (m.step === 'hunch') body = mysHunchHtml(m);
  else if (m.step === 'interval') body = `<div class="mysp story"><h2>${mysEsc(m.head || 'Interval')}</h2>${m.solo ? '<p class="muted">Stretch your legs. Your case file is below: carry on when you are ready.</p>' : `<div class="mysbig" id="mysPClock">${LQ.clockText(m.remainingMs || 0)}</div><p class="muted">Your case file is below if you want to go back over it.</p>`}</div>`;
  else if (m.step === 'accuse') body = mysAccuseHtml(m);
  else if (m.step === 'reveal') body = mysRevealPhoneHtml(m);
  else if (m.step === 'statements') {
    const p = mysPerson(m, m.c.who);
    body = `<div class="mysp say">${mysMedia({ video: p.video, image: p.img }, 'mysportrait')}<h2>${mysEsc(p.name)}</h2><div class="mysrole">${mysEsc(p.role)}</div><p class="myswords">“${mysEsc(m.c.text)}”</p></div>`;
  } else if (m.step === 'evidence') {
    const e = m.file.find((x) => x.k === m.c.ex) || m.file[m.file.length - 1];
    body = `<div class="mysp"><div class="mystag">Exhibit ${mysEsc(e?.k)} · added to your case file</div><h2>${mysEsc(e?.title)}</h2>${mysExhibitHtml(e)}</div>`;
  } else {
    body = `<div class="mysp story">${m.c.plan ? mysPlanImg(m.c.image) : mysMedia({ video: m.c.video, image: m.c.image }, m.c.portrait ? 'mysportrait' : 'mysscenepic')}<h2>${mysEsc(m.c.title)}</h2>${m.c.text ? `<p class="myswords">${mysEsc(m.c.text)}</p>` : ''}${m.solo ? '' : '<p class="muted small">Listen to the big screen.</p>'}</div>`;
  }
  mysKeepClips(app, () => { app.innerHTML = `<div class="app-top"><span>${mysEsc(P.name)}</span><span>${mysEsc(m.title || '')}</span><span></span></div><div id="mysroot">${body}</div>
    <div class="mysfoot">${m.solo ? mysSoloBar(m) : ''}<button class="btn btn-ghost btn-block" data-mysfile>🗂 Case file${m.file.length ? ` · ${m.file.length} exhibit${m.file.length === 1 ? '' : 's'}` : ''}</button></div>`; });
  $('[data-mysfile]').onclick = () => { MYSP.sheet = 'file'; mysSheet(m); };
  app.querySelector('.mysfoot').classList.toggle('solo', !!m.solo);
  $('#mysroot').classList.toggle('solo', !!m.solo);
  $('[data-mysvoice]')?.addEventListener('click', () => mysSpeak(mysVoice(P.state.mys)));
  $$('[data-mysnext]').forEach((b) => b.onclick = () => {
    const at = b.dataset.mysnext; b.disabled = true;
    mysDo('next', { next: at }, (x) => `${x.item}:${x.card}` !== at || (x.step === 'lock' && !!x.lock?.open?.[P.pid]));
    setTimeout(() => { if (b.isConnected) b.disabled = false; }, 2500);
  });
  $$('[data-myswho]').forEach((b) => b.onclick = () => { MYSP.pick = b.dataset.myswho; MYSP.exMode = false; mysAgain(); });
  $$('[data-mysback]').forEach((b) => b.onclick = () => { if (MYSP.exMode) MYSP.exMode = false; else MYSP.pick = ''; mysAgain(); });
  $$('[data-mysex]').forEach((b) => b.onclick = () => { MYSP.exMode = true; mysAgain(); });
  $$('[data-mysask]').forEach((b) => b.onclick = () => {
    const a = b.dataset.mysask.startsWith('ex:') ? { w: MYSP.pick, ex: b.dataset.mysask.slice(3) } : { w: MYSP.pick, k: b.dataset.mysask };
    MYSP.pending = { a, had: mysMine(P.state.mys).length, at: Date.now(), sent: Date.now() };
    MYSP.pick = ''; MYSP.exMode = false;
    send('answer', { pid: P.pid, qId: P.state.q.id, answer: a });
    mysAgain();
  });
  $$('[data-myshear]').forEach((b) => b.onclick = () => { const x = mysMine(P.state.mys)[+b.dataset.myshear]; if (x) mysShowAnswer(P.state.mys, x); });
  mysMountLock(m);
  $$('[data-myshunch]').forEach((b) => b.onclick = () => { const k = b.dataset.myshunch; mysDo('hunch', { hunch: k }, (x) => x.hunch?.[P.pid] === k); });
  $$('[data-mysopt]').forEach((b) => b.onclick = () => { const [part, v] = b.dataset.mysopt.split('|'); MYSP.confirm = false; mysDo('pick:' + part, { part, v }, (x) => x.picks?.[P.pid]?.[part] === v); });
  $('[data-myslock]')?.addEventListener('click', () => {
    if (!MYSP.confirm) { MYSP.confirm = true; return mysAgain(); }
    MYSP.confirm = false; mysDo('lock', { lock: true }, (x) => !!x.lockedAt?.[P.pid]);
  });
  clearInterval(MYSP.clockT);
  if (MYS_TIMED.includes(m.step)) { const tick = () => { const el = $('#mysPClock'); if (!el) return clearInterval(MYSP.clockT); if (!P.state?.paused) el.textContent = LQ.clockText(Math.max(0, MYSP.until - Date.now())); }; tick(); MYSP.clockT = setInterval(tick, 500); }
}
function mysAgain() { MYSP.sig = ''; if (P.state?.mys) mysPhone(P.state); }
/** Sends a team's choice, and keeps sending it until the big screen shows it has it. */
function mysDo(key, a, done) {
  MYSP.sent[key] = { a, done, item: P.state.mys.item, at: Date.now(), last: Date.now() };
  send('answer', { pid: P.pid, qId: P.state.q.id, answer: a });
}
const mysHead = (m, sub = '') => `<div class="mysqbar"><span>${sub}</span><b id="mysPClock">${LQ.clockText(m.remainingMs || 0)}</b></div>`;

// ---- the two locks
function mysLockHtml(m) {
  const L = m.lock || {}, title = `<h2>${mysEsc(m.head)}</h2>`;
  if (L.open?.[P.pid]) return `<div class="mysp">${mysHead(m, '🔓 Open')}${title}${(L.ex || []).map((e) => `<div class="mystag">Exhibit ${mysEsc(e.k)}</div><h3>${mysEsc(e.title)}</h3>${mysExhibitHtml(e)}`).join('')}</div>`;
  return `<div class="mysp">${mysHead(m, '🔒 Locked')}${title}<p class="mysnote">${mysEsc(m.line)}</p>${L.hint ? `<p class="myshint">💡 ${mysEsc(L.hint)}</p>` : ''}<div id="myslock" class="mz"></div></div>`;
}
/** The working part of a lock is built once and carried across redraws, so a half-cracked code is not lost. */
function mysMountLock(m) {
  const el = $('#myslock'); if (!el) return;
  const L = m.lock, key = m.item + ':' + P.pid;
  if (MYSP.lock?.key !== key) {
    const box = document.createElement('div');
    MYSP.lock = { key, box, wrong: 0, typed: '' };
    if (L.kind === 'pin') mysPinPad(box);
    else LQMaze.lock(box, { seed: [...key].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7), onProgress() {}, onDone() { mysDo('open', { solved: true }, (x) => !!x.lock?.open?.[P.pid]); } });
  }
  el.appendChild(MYSP.lock.box);
  const wrong = L.wrong?.[P.pid] || 0;
  if (L.kind === 'pin' && wrong > MYSP.lock.wrong) { MYSP.lock.wrong = wrong; MYSP.lock.clear('Not that one. Try again.'); try { navigator.vibrate?.(200); } catch {} }
}
function mysPinPad(box) {
  const me = MYSP.lock;
  box.innerHTML = `<div class="mzdials">${'<b></b>'.repeat(4)}</div><p class="mysnote" data-say></p><div class="mzpad" style="grid-template-columns:repeat(3,1fr)">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button class="mzkey" data-n="${n}">${n}</button>`).join('')}<button class="mzkey" data-n="del">⌫</button><button class="mzkey" data-n="0">0</button></div>`;
  const dials = [...box.querySelectorAll('.mzdials b')], say = box.querySelector('[data-say]');
  const show = () => dials.forEach((d, i) => { d.textContent = me.typed[i] ?? ''; });
  me.clear = (words) => { me.typed = ''; me.busy = false; say.textContent = words; show(); };
  box.querySelectorAll('.mzkey').forEach((k) => k.onclick = () => {
    if (me.busy) return;
    if (k.dataset.n === 'del') me.typed = me.typed.slice(0, -1); else { me.typed += k.dataset.n; say.textContent = ''; }
    show();
    if (me.typed.length === 4) {
      const guess = me.typed, had = P.state.mys.lock?.wrong?.[P.pid] || 0;
      me.busy = true; say.textContent = 'Trying it…';
      mysDo('open', { guess }, (x) => !!x.lock?.open?.[P.pid] || (x.lock?.wrong?.[P.pid] || 0) > had);
      setTimeout(() => { if (me.busy) me.clear(''); }, 8000);
    }
  });
}

// ---- the first hunch and the accusation
function mysHunchHtml(m) {
  const mine = m.hunch?.[P.pid] || '';
  return `<div class="mysp">${mysHead(m, mine ? '✔ Hunch given' : 'Your first hunch')}<h2>${mysEsc(m.head)}</h2><p class="mysnote">${P.member ? '👥 Your captain picks. Tell them who you think.' : mine ? (m.solo ? 'You can change your mind before you carry on.' : 'You can change your mind until the vote closes.') : m.solo ? 'Tap the one you suspect.' : 'Tap one. Only your team knows.'}</p>${mysFacesHtml(m, !P.member, mine)}</div>`;
}
function mysAccuseHtml(m) {
  const mine = m.picks?.[P.pid] || {}, locked = !!m.lockedAt?.[P.pid], can = !locked && !P.member, parts = m.parts || [];
  const full = parts.every((x) => mine[x.k]);
  return `<div class="mysp">${mysHead(m, locked ? '🔒 Locked in' : 'Your accusation')}<h2>${mysEsc(m.head)}</h2>${P.member ? '<p class="mysnote">👥 Your captain locks it in. Argue it out with them.</p>' : ''}${parts.map((x) => `<h3>${mysEsc(x.label)} <small>${x.points}</small></h3>${x.options.map((o) => `<button class="mysopt${mine[x.k] === o.k ? ' on' : ''}" ${can ? `data-mysopt="${mysEsc(x.k)}|${mysEsc(o.k)}"` : 'disabled'}>${mysEsc(o.t)}</button>`).join('')}`).join('')}${can ? `<button class="btn btn-primary btn-lg btn-block mysgo" data-myslock ${full ? '' : 'disabled'}>${!full ? 'Pick all four first' : MYSP.confirm ? 'Tap again: no changing it' : '🔒 Lock it in'}</button>` : ''}${locked ? `<p class="mysnote">${m.solo ? 'Locked in.' : 'Locked. Watch the big screen.'}</p>` : ''}</div>`;
}
// ---- the reveal, and how the team did
function mysRevealPhoneHtml(m) {
  const c = m.c, won = m.won?.[P.pid] || {};
  const result = c.award ? `<div class="mysresult${won[c.award] ? ' yes' : ''}">${won[c.award] ? `✔ Your team had it: +${won[c.award]}` : '✘ Not this time'}${c.award === 'who' && won.hunch ? `<br>First hunch bonus: +${won.hunch}` : ''}</div>` : '';
  const show = c.portrait ? mysMedia({ video: c.video, image: c.image }, 'mysportrait') : c.out ? mysFacesHtml(m, false, '', c.out) : c.show ? mysExhibitHtml(c.show) : mysMedia({ video: c.video, image: c.image }, 'mysscenepic');
  return `<div class="mysp story">${result}${show}<h2>${mysEsc(c.title)}</h2>${c.text ? `<p class="myswords">${mysEsc(c.text)}</p>` : ''}</div>`;
}
/** The phone's last screen: where the team came and what for. */
function mysFinalHtml(s) {
  const m = s.mys, board = m.board || [], i = board.findIndex((x) => x.pid === P.pid), me = board[i], won = m.won?.[P.pid] || {};
  const what = { who: 'Named the killer', why: 'Worked out why', when: 'Got the time of death', how: 'Spotted how it was hidden', hunch: 'First hunch' };
  return `<div class="state" style="justify-content:flex-start"><div class="em">${i === 0 ? '🏆' : '🕯️'}</div><h2>${i === 0 ? 'Best detective team!' : i > 0 ? `You came ${ordinal(i + 1)}` : 'Case closed'}</h2>${me ? `<p class="muted">${me.score} points</p>` : ''}
    <div class="board">${Object.entries(what).map(([k, t]) => `<div class="brow"><div class="rank">${won[k] ? '✔' : '✘'}</div><div>${t}</div><div>${won[k] ? '+' + won[k] : 0}</div></div>`).join('')}</div>
    ${m.solo ? '<p class="muted">🎮 Just for you: nothing is saved.</p><button class="btn btn-primary btn-lg btn-block" data-mysrestart>Back to the start</button>' : ''}
    <div class="board">${board.slice(0, 10).map((t, n) => `<div class="brow ${t.pid === P.pid ? 'me' : ''}"><div class="rank">${n + 1}</div><div>${mysEsc(t.name)}</div><div>${t.score}</div></div>`).join('')}</div></div>`;
}

function mysQuestionsHtml(s) {
  const m = s.mys, mine = mysMine(m), left = Math.max(0, m.allow - (m.used?.[P.pid] || 0));
  const head = `<div class="mysqbar"><span>${'🔍'.repeat(left) || '—'} <b>${left}</b> question${left === 1 ? '' : 's'} left</span><b id="mysPClock">${LQ.clockText(m.remainingMs || 0)}</b></div>`;
  const notes = mine.length ? `<h3>What you’ve been told</h3>${mine.map((x, i) => mysNoteHtml(m, x, i)).reverse().join('')}` : '';
  if (MYSP.pending) return `<div class="mysp">${head}<div class="state"><span class="spinner"></span><p class="muted">Putting it to them…</p></div>${notes}</div>`;
  if (!left) return `<div class="mysp">${head}<p class="mysnote">No questions left this round. Any you don’t use later carry over. Talk it over.</p>${notes}</div>`;
  if (P.member) return `<div class="mysp">${head}<p class="mysnote">👥 Your captain asks the questions. Talk it over and tell them who to press.</p>${mysFacesHtml(m, false)}${notes}</div>`;
  if (!MYSP.pick) return `<div class="mysp">${head}<h3>Who do you want to question?</h3>${mysFacesHtml(m, true)}${notes}</div>`;
  const p = mysPerson(m, MYSP.pick), asked = (k, ex) => mine.some((x) => x.w === MYSP.pick && x.k === k && x.ex === ex);
  const list = MYSP.exMode
    ? m.file.map((e) => `<button class="mysopt" data-mysask="ex:${mysEsc(e.k)}" ${asked('', e.k) ? 'disabled' : ''}><b>Exhibit ${mysEsc(e.k)}</b> ${mysEsc(e.title)}</button>`).join('')
    : (m.menu || []).map((q) => `<button class="mysopt" data-mysask="${mysEsc(q.k)}" ${asked(q.k, '') ? 'disabled' : ''}>${mysEsc(q.label)}</button>`).join('') + (m.file.length ? '<button class="mysopt alt" data-mysex>📎 Show them an exhibit…</button>' : '');
  return `<div class="mysp">${head}<button class="btn btn-ghost" data-mysback>◀ Back</button><div class="myswho">${mysMedia({ image: p.img })}<div><h2>${mysEsc(p.name)}</h2><div class="mysrole">${mysEsc(p.role)}</div></div></div><h3>${MYSP.exMode ? 'Which exhibit?' : 'Ask one (uses 1 question)'}</h3>${list}</div>`;
}
function mysFacesHtml(m, tap, on = '', out = []) {
  const attr = P.state?.mys?.step === 'hunch' ? 'data-myshunch' : 'data-myswho';
  return `<div class="mysgrid">${(m.suspects || []).map((k) => { const p = mysPerson(m, k); return `<${tap ? 'button' : 'div'} class="mysface${on === k ? ' on' : ''}${out.includes(k) ? ' out' : ''}" ${tap ? `${attr}="${mysEsc(k)}"` : ''}>${mysMedia({ image: p.img })}<span>${mysEsc(p.name)}</span></${tap ? 'button' : 'div'}>`; }).join('')}</div>`;
}
function mysNoteHtml(m, x, i) {
  const p = mysPerson(m, x.w);
  return `<div class="mysans">${mysMedia({ image: p.img })}<div><b>${mysEsc(p.name)}</b><small>${mysEsc(x.label)}</small><p>“${mysEsc(x.t)}”</p><button class="btn btn-ghost" data-myshear="${i}">🔊 Hear it</button></div></div>`;
}
/** The answer, full screen: the suspect (moving), the words, and their voice. */
function mysShowAnswer(m, x) {
  const p = mysPerson(m, x.w);
  $('#mysOver')?.remove();
  document.body.insertAdjacentHTML('beforeend', `<div class="mysover" id="mysOver"><div class="mysoverin">${mysMedia({ video: p.video, image: p.img }, 'mysportrait')}<small>${mysEsc(x.label)}</small><h2>${mysEsc(p.name)}</h2><p class="myswords">“${mysEsc(x.t)}”</p><div class="mysrow"><button class="btn btn-ghost" id="mysAgain">🔊 Again</button><button class="btn btn-primary" id="mysClose">Noted</button></div></div></div>`);
  $('#mysClose').onclick = () => { mysPhoneAudio.pause(); $('#mysOver')?.remove(); };
  $('#mysAgain').onclick = () => mysSpeak(x.a);
  mysSpeak(x.a);
}

// ---- the case file: exhibits, suspects, what this team has been told
function mysSheet(m) {
  $('#mysSheet')?.remove();
  if (!MYSP.sheet) return;
  const tabs = [['ev', '📎 Evidence'], ['sus', '👤 Suspects'], ['ans', '📝 Told to us']];
  let body = '';
  if (MYSP.tab === 'ev') body = m.file.length ? m.file.map((e) => `<section><div class="mystag">Exhibit ${mysEsc(e.k)}</div><h3>${mysEsc(e.title)}</h3>${mysExhibitHtml(e)}</section>`).join('') : '<p class="muted">Nothing yet.</p>';
  else if (MYSP.tab === 'sus') body = m.met.length ? m.met.map((k) => { const p = mysPerson(m, k); return `<div class="mysans">${mysMedia({ image: p.img })}<div><b>${mysEsc(p.name)}</b><small>${p.age ? `${p.age} · ` : ''}${mysEsc(p.role)}</small>${p.statement ? `<p>“${mysEsc(p.statement)}”</p>` : ''}</div></div>`; }).join('') : '<p class="muted">You haven’t met them yet.</p>';
  else body = mysMine(m).length ? mysMine(m).map((x, i) => mysNoteHtml(m, x, i)).join('') : '<p class="muted">No questions asked yet.</p>';
  document.body.insertAdjacentHTML('beforeend', `<div class="mysover sheet" id="mysSheet" data-n="${m.file.length}:${m.met.length}:${mysMine(m).length}"><div class="mysoverin"><div class="mystabs">${tabs.map(([k, t]) => `<button class="${MYSP.tab === k ? 'on' : ''}" data-mystab="${k}">${t}</button>`).join('')}<button data-mysshut>✕</button></div><div class="mysbody">${body}</div></div></div>`);
  $$('#mysSheet [data-mystab]').forEach((b) => b.onclick = () => { MYSP.tab = b.dataset.mystab; mysSheet(P.state.mys); });
  $('#mysSheet [data-mysshut]').onclick = () => { MYSP.sheet = ''; $('#mysSheet')?.remove(); };
  $$('#mysSheet [data-myshear]').forEach((b) => b.onclick = () => { const x = mysMine(P.state.mys)[+b.dataset.myshear]; if (x) mysShowAnswer(P.state.mys, x); });
}
/** The open case file is redrawn only when there is something new in it. */
function mysSheetSync(m) { const el = $('#mysSheet'); if (el && el.dataset.n !== `${m.file.length}:${m.met.length}:${mysMine(m).length}`) mysSheet(m); }
document.addEventListener('click', (e) => { if (e.target.closest?.('[data-mysrestart]')) { try { window.parent.location.reload(); } catch { location.reload(); } } });
/** Leaving the mystery screens (the end, or another kind of question). */
function mysPhoneDrop() { MYSP.sig = ''; MYSP.pick = ''; MYSP.pending = null; MYSP.sent = {}; MYSP.confirm = false; MYSP.spoke = ''; MYSP.blocked = false; $('.myszoom')?.remove(); clearInterval(MYSP.clockT); $('#mysOver')?.remove(); $('#mysSheet')?.remove(); MYSP.sheet = ''; mysPhoneAudio.pause(); }

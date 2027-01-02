/* Let's Quiz: the murder mystery night, the phone's half. The screen follows the big screen; the case file (exhibits,
 * statements, what this team has been told) is always a tap away; in a questioning round the captain picks a suspect
 * and a question, and the answer comes to every phone in that team, with the suspect's face and voice. Any phone in a
 * team can work a lock; the captain gives the hunch and locks in the accusation.
 * The screen is drawn again only when something on it changes, so films and scrolling are left alone. */
const MYSP = { sig: '', pick: '', exMode: false, pending: null, seen: null, sheet: '', tab: 'ev', until: 0, clockT: null, sent: {}, confirm: false, lock: null, spoke: '', blocked: false };
const MYS_TIMED = ['questions', 'study', 'lock', 'hunch', 'accuse', 'interval'];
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

// ---- who this phone is playing as, and whether it may choose
const mysTeam = (m) => m.teams?.find((t) => t.members.some((x) => x.pid === P.pid)) || null;
const mysId = (m) => m.one || (m.teams ? mysTeam(m)?.id || '-' : P.pid);
const mysCan = (m) => (m.one ? false : m.teams ? mysTeam(m)?.leader === P.pid : !P.member);
const mysLeader = (m) => { const t = mysTeam(m); return t?.members.find((x) => x.pid === t.leader) || null; };
/** What a phone that cannot choose is told, depending on why. */
const mysWhy = (m, one, team, member) => (m.one ? one : m.teams ? team.replace('%', mysEsc(mysLeader(m)?.name || 'your leader')) : member);
const mysTellHost = (msg) => send('mystm', { pid: P.pid, ...msg });

const mysMine = (m) => m.asked?.[mysId(m)] || [];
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
  const id = mysId(m);
  const team = [m.mode || '', JSON.stringify(mysTeam(m) || (m.teams ? m.teams.map((t) => t.members.length) : '')), m.bonus?.[id] || 0, JSON.stringify(m.follow?.[id] || {}), m.lock?.open?.[id] || '', m.lock?.wrong?.[id] || 0, m.lock?.hint ? 'h' : '', m.hunch?.[id] || '', JSON.stringify(m.picks?.[id] || {}), m.lockedAt?.[id] ? 'L' : '', JSON.stringify(m.won?.[id] || {}), MYSP.confirm ? 'c' : ''];
  const sig = [m.item, m.step, m.card, s.paused ? 'p' : '', m.file.length, m.met.length, mysMine(m).length, m.allow, MYSP.pick, MYSP.exMode ? 'x' : '', MYSP.pending ? 'w' : '', P.member ? 'm' : '', ...team].join(':');
  if (sig !== MYSP.sig || !$('#mysroot')) { MYSP.sig = sig; mysDraw(s); }
  if (m.solo) mysNarrate(m);
  // an answer that has just arrived is shown and spoken
  const n = mysMine(m).length;
  if (MYSP.seen === null || n < MYSP.seen) MYSP.seen = n;
  else if (n > MYSP.seen) { MYSP.seen = n; if (!m.one) mysShowAnswer(m, mysMine(m)[n - 1]); // (one team: it is on the big screen, out loud)
    try { navigator.vibrate && navigator.vibrate(120); } catch {} }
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
  const mine = mysId(m), btn = (label, cls = 'btn-primary btn-lg') => `<button class="btn ${cls} btn-block" data-mysnext="${mysEsc(m.item)}:${m.card}">${label}</button>`;
  const voice = mysVoice(m) ? '<button class="btn btn-ghost btn-block" data-mysvoice>🔊 Hear it again</button>' : '';
  let next = '';
  if (!MYS_TIMED.includes(m.step)) next = btn(m.step === 'reveal' && m.card === (m.n || 0) - 1 ? 'See how you did ▶' : 'Next ▶');
  else if (m.step === 'questions') next = MYSP.pending ? '' : btn('Done questioning ▶', (m.used?.[mine] || 0) < mysAllowP(m) ? 'btn-ghost' : 'btn-primary btn-lg');
  else if (m.step === 'lock') next = m.lock?.open?.[mine] ? btn('Carry on ▶') : btn('Give up: open it for me', 'btn-ghost');
  else if (m.step === 'study') next = btn('Done reading ▶');
  else if (m.step === 'hunch') next = m.hunch?.[mine] ? btn('Carry on ▶') : '';
  else if (m.step === 'interval') next = btn('Carry on ▶');
  else if (m.step === 'accuse') next = m.lockedAt?.[mine] ? btn('To the reveal ▶') : '';
  return voice + next;
}

function mysDraw(s) {
  const m = s.mys;
  if (m.teams && !mysTeam(m)) return mysDrawPicker(s); // joined late: pick a team first
  let body = '';
  if (m.step === 'questions') body = mysQuestionsHtml(s);
  else if (m.step === 'lock') body = mysLockHtml(m);
  else if (m.step === 'study') body = mysStudyPhone(m);
  else if (m.step === 'hunch') body = mysHunchHtml(m);
  else if (m.step === 'interval') body = `<div class="mysp story"><h2>${mysEsc(m.head || 'Interval')}</h2>${m.solo ? '<p class="muted">Stretch your legs. Your case file is below: carry on when you are ready.</p>' : `<div class="mysbig" id="mysPClock">${LQ.clockText(m.remainingMs || 0)}</div><p class="muted">Your case file is below if you want to go back over it.</p>`}</div>`;
  else if (m.step === 'accuse') body = mysAccuseHtml(m);
  else if (m.step === 'reveal') body = mysRevealPhoneHtml(m);
  else if (m.step === 'statements') {
    const p = mysPerson(m, m.c.who);
    body = `<div class="mysp say">${mysMedia({ video: p.video, image: p.img }, 'mysportrait')}<h2>${mysEsc(p.name)}</h2><div class="mysrole">${mysEsc(p.role)}</div><p class="myswords">“${mysEsc(m.c.text)}”</p></div>`;
  } else if (m.step === 'evidence') {
    const e = m.file.find((x) => x.k === m.c.ex) || m.file[m.file.length - 1];
    body = `<div class="mysp"><div class="mystag">${mysEsc(mysExLabel(e))} · added to your case file</div><h2>${mysEsc(e?.title)}</h2>${mysExhibitHtml(e)}</div>`;
  } else {
    body = `<div class="mysp story">${m.c.plan ? mysPlanImg(m.c.image) : mysMedia({ video: m.c.video, image: m.c.image }, m.c.portrait ? 'mysportrait' : 'mysscenepic')}<h2>${mysEsc(m.c.title)}</h2>${m.c.text ? `<p class="myswords">${mysEsc(m.c.text)}</p>` : ''}${m.solo ? '' : '<p class="muted small">Listen to the big screen.</p>'}</div>`;
  }
  mysKeepClips(app, () => { app.innerHTML = `<div class="app-top"><span>${mysEsc(P.name)}</span><span>${mysEsc(m.title || '')}</span><span></span></div><div id="mysroot">${mysTeamBar(m)}${body}</div>
    <div class="mysfoot">${m.solo ? mysSoloBar(m) : ''}<button class="btn btn-ghost btn-block" data-mysfile>🗂 Case file${m.file.length ? ` · ${m.file.length} item${m.file.length === 1 ? '' : 's'}` : ''}</button></div>`; });
  $('[data-mysfile]').onclick = () => { MYSP.sheet = 'file'; mysSheet(m); };
  mysTeamBind();
  app.querySelector('.mysfoot').classList.toggle('solo', !!m.solo);
  $('#mysroot').classList.toggle('solo', !!m.solo);
  $('[data-mysvoice]')?.addEventListener('click', () => mysSpeak(mysVoice(P.state.mys)));
  $$('[data-mysnext]').forEach((b) => b.onclick = () => {
    const at = b.dataset.mysnext; b.disabled = true;
    mysDo('next', { next: at }, (x) => `${x.item}:${x.card}` !== at || (x.step === 'lock' && !!x.lock?.open?.[mysId(x)]));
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
  $$('[data-myshunch]').forEach((b) => b.onclick = () => { const k = b.dataset.myshunch; mysDo('hunch', { hunch: k }, (x) => x.hunch?.[mysId(x)] === k); });
  $$('[data-mysopt]').forEach((b) => b.onclick = () => { const [part, v] = b.dataset.mysopt.split('|'); MYSP.confirm = false; mysDo('pick:' + part, { part, v }, (x) => x.picks?.[mysId(x)]?.[part] === v); });
  $('[data-myslock]')?.addEventListener('click', () => {
    if (!MYSP.confirm) { MYSP.confirm = true; return mysAgain(); }
    MYSP.confirm = false; mysDo('lock', { lock: true }, (x) => !!x.lockedAt?.[mysId(x)]);
  });
  clearInterval(MYSP.clockT);
  if (MYS_TIMED.includes(m.step)) { const tick = () => { const el = $('#mysPClock'); if (!el) return clearInterval(MYSP.clockT); if (!P.state?.paused) el.textContent = LQ.clockText(Math.max(0, MYSP.until - Date.now())); }; tick(); MYSP.clockT = setInterval(tick, 500); }
}
function mysAgain() { MYSP.sig = ''; if (P.state?.mys) mysPhone(P.state); }
/** This team's questions: what the night has handed out, and one for each lock it cracked itself. */
const mysAllowP = (m) => (m.allow || 0) + (m.bonus?.[mysId(m)] || 0);
/** Sends a team's choice, and keeps sending it until the big screen shows it has it. */
function mysDo(key, a, done) {
  MYSP.sent[key] = { a, done, item: P.state.mys.item, at: Date.now(), last: Date.now() };
  send('answer', { pid: P.pid, qId: P.state.q.id, answer: a });
}
const mysHead = (m, sub = '') => `<div class="mysqbar"><span>${sub}</span><b id="mysPClock">${LQ.clockText(m.remainingMs || 0)}</b></div>`;

// ---- reading: the papers just found, in full
function mysStudyPhone(m) {
  const list = (m.study || []).map((k) => m.file.find((e) => e.k === k)).filter(Boolean);
  return `<div class="mysp">${m.solo ? `<div class="mysqbar"><span>Take your time</span><b></b></div>` : mysHead(m, '📖 Reading')}<h2>${mysEsc(m.head)}</h2><p class="mysnote">${mysEsc(m.line)}</p>${list.map(mysEntry).join('')}</div>`;
}
const mysEntry = (e) => `<section class="mysentry"><div class="mystag">${mysEsc(mysExLabel(e))}</div><h3>${mysEsc(e.title)}</h3>${mysExhibitHtml(e)}</section>`;
// ---- the locks
function mysLockHtml(m) {
  const L = m.lock || {}, title = `<h2>${mysEsc(m.head)}</h2>`, opened = L.open?.[mysId(m)];
  if (opened) return `<div class="mysp">${mysHead(m, '🔓 Open')}${title}${opened === 'auto' ? '' : `<p class="mysresult yes">Cracked it${m.one ? '' : ': an extra question for you'}.</p>`}${(L.ex || []).map(mysEntry).join('')}</div>`;
  const papers = m.file.filter((e) => (L.refs || []).includes(e.k)).map(mysEntry).join('');
  const help = m.one || (m.teams && !mysCan(m));
  return `<div class="mysp">${mysHead(m, '🔒 Locked')}${title}<p class="mysnote">${mysEsc(m.line)}</p>${L.hint ? `<p class="myshint">💡 ${mysEsc(L.hint)}</p>` : ''}${help ? `${L.image ? `<img class="mysscenepic" src="${mysEsc(L.image)}" alt="">` : ''}${mysPuzzleLook(L)}<p class="mysnote">${mysWhy(m, '🗣 Shout out your ideas: your host is working the lock.', '👑 % is working the lock. Help them crack it.', '')}</p>` : '<div id="myslock" class="mz"></div>'}${papers ? `<h3>Papers you may need</h3>${papers}` : ''}</div>`;
}
/** The working part of a lock is built once and carried across redraws, so a half-cracked code is not lost. */
function mysMountLock(m) {
  const el = $('#myslock'); if (!el) return;
  const L = m.lock, key = m.item + ':' + mysId(m);
  if (MYSP.lock?.key !== key) {
    const box = document.createElement('div');
    MYSP.lock = { key, box, wrong: L.wrong?.[mysId(m)] || 0, typed: '' };
    if (L.kind !== 'code') {
      const me = MYSP.lock;
      mysPuzzle(box, L, me, (guess) => {
        const had = P.state.mys.lock?.wrong?.[mysId(P.state.mys)] || 0;
        mysDo('open', { guess }, (x) => !!x.lock?.open?.[mysId(x)] || (x.lock?.wrong?.[mysId(x)] || 0) > had);
        setTimeout(() => { if (me.busy) me.no(''); }, 8000);
      });
    } else LQMaze.lock(box, { seed: [...key].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7), onProgress() {}, onDone() { mysDo('open', { solved: true }, (x) => !!x.lock?.open?.[mysId(x)]); } });
  }
  el.appendChild(MYSP.lock.box);
  const wrong = L.wrong?.[mysId(m)] || 0;
  if (L.kind !== 'code' && wrong > MYSP.lock.wrong) { MYSP.lock.wrong = wrong; MYSP.lock.no(mysMissed(L.near?.[mysId(m)])); try { navigator.vibrate?.(200); } catch {} }
}
// ---- the first hunch and the accusation
function mysHunchHtml(m) {
  const mine = m.hunch?.[mysId(m)] || '', can = mysCan(m);
  return `<div class="mysp">${mysHead(m, mine ? '✔ Hunch given' : 'Your first hunch')}<h2>${mysEsc(m.head)}</h2><p class="mysnote">${!can ? mysWhy(m, '🗣 Agree who you suspect: your host clicks it in.', '👑 % picks for your team. Tell them who you think.', '👥 Your captain picks. Tell them who you think.') : mine ? (m.solo ? 'You can change your mind before you carry on.' : 'You can change your mind until the vote closes.') : m.solo ? 'Tap the one you suspect.' : 'Tap one. Only your team knows.'}</p>${mysFacesHtml(m, can, mine)}</div>`;
}
function mysAccuseHtml(m) {
  const mine = m.picks?.[mysId(m)] || {}, locked = !!m.lockedAt?.[mysId(m)], can = !locked && mysCan(m), parts = m.parts || [];
  const full = parts.every((x) => mine[x.k]);
  return `<div class="mysp">${mysHead(m, locked ? '🔒 Locked in' : 'Your accusation')}<h2>${mysEsc(m.head)}</h2>${mysCan(m) ? '' : `<p class="mysnote">${mysWhy(m, '🗣 Argue it out: your host locks it in on the big screen.', '👑 % locks it in for your team. Argue it out with them.', '👥 Your captain locks it in. Argue it out with them.')}</p>`}${parts.map((x) => `<h3>${mysEsc(x.label)} ${m.one ? '' : ` <small>${x.points}</small>`}</h3>${x.options.map((o) => `<button class="mysopt${mine[x.k] === o.k ? ' on' : ''}" ${can ? `data-mysopt="${mysEsc(x.k)}|${mysEsc(o.k)}"` : 'disabled'}>${mysEsc(o.t)}</button>`).join('')}`).join('')}${can ? `<button class="btn btn-primary btn-lg btn-block mysgo" data-myslock ${full ? '' : 'disabled'}>${!full ? 'Answer every question first' : MYSP.confirm ? 'Tap again: no changing it' : '🔒 Lock it in'}</button>` : ''}${locked ? `<p class="mysnote">${m.solo ? 'Locked in.' : 'Locked. Watch the big screen.'}</p>` : ''}</div>`;
}
// ---- the reveal, and how the team did
function mysRevealPhoneHtml(m) {
  const c = m.c, won = m.won?.[mysId(m)] || {};
  const pts = (n) => (m.one ? '' : `: +${n}`);
  const result = c.award ? `<div class="mysresult${won[c.award] ? ' yes' : ''}">${won[c.award] ? `✔ Your team had it${pts(won[c.award])}` : '✘ Not this time'}${c.award === 'who' && won.hunch ? `<br>${m.one ? 'Your first hunch was right too' : `First hunch bonus: +${won.hunch}`}` : ''}</div>` : '';
  const show = c.portrait ? mysMedia({ video: c.video, image: c.image }, 'mysportrait') : c.out ? mysFacesHtml(m, false, '', c.out) : c.show ? mysExhibitHtml(c.show) : mysMedia({ video: c.video, image: c.image }, 'mysscenepic');
  return `<div class="mysp story">${result}${show}<h2>${mysEsc(c.title)}</h2>${c.text ? `<p class="myswords">${mysEsc(c.text)}</p>` : ''}</div>`;
}
/** The phone's last screen: where the team came and what for. */
function mysFinalHtml(s) {
  const m = s.mys;
  if (m.one && m.casebook) return `<div class="state" style="justify-content:flex-start"><div class="em">🕯️</div>${mysCasebookHtml(m.casebook)}</div>`;
  const board = m.board || [], mineId = mysId(m), i = board.findIndex((x) => x.pid === mineId), me = board[i], won = m.won?.[mineId] || {};
  const what = { who: 'Named the killer', why: 'Worked out why', when: 'Got the time of death', how: 'Spotted how it was hidden', proof: 'Found what breaks the alibi', hunch: 'First hunch' };
  return `<div class="state" style="justify-content:flex-start"><div class="em">${i === 0 ? '🏆' : '🕯️'}</div><h2>${i === 0 ? 'Best detective team!' : i > 0 ? `You came ${ordinal(i + 1)}` : 'Case closed'}</h2>${me ? `<p class="muted">${me.score} points</p>` : ''}
    <div class="board">${Object.entries(what).map(([k, t]) => `<div class="brow"><div class="rank">${won[k] ? '✔' : '✘'}</div><div>${t}</div><div>${won[k] ? '+' + won[k] : 0}</div></div>`).join('')}</div>
    ${m.solo ? '<p class="muted">🎮 Just for you: nothing is saved.</p><button class="btn btn-primary btn-lg btn-block" data-mysrestart>Back to the start</button>' : ''}
    <div class="board">${board.slice(0, 10).map((t, n) => `<div class="brow ${t.pid === mineId ? 'me' : ''}"><div class="rank">${n + 1}</div><div>${mysEsc(t.name)}</div><div>${t.score}</div></div>`).join('')}</div></div>`;
}

function mysQuestionsHtml(s) {
  const m = s.mys, mine = mysMine(m), left = Math.max(0, mysAllowP(m) - (m.used?.[mysId(m)] || 0));
  const head = `<div class="mysqbar"><span>${'🔍'.repeat(left) || '—'} <b>${left}</b> question${left === 1 ? '' : 's'} left</span><b id="mysPClock">${LQ.clockText(m.remainingMs || 0)}</b></div>`;
  const notes = mine.length ? `<h3>What you’ve been told</h3>${mine.map((x, i) => mysNoteHtml(m, x, i)).reverse().join('')}` : '';
  if (MYSP.pending) return `<div class="mysp">${head}<div class="state"><span class="spinner"></span><p class="muted">Putting it to them…</p></div>${notes}</div>`;
  if (!left) return `<div class="mysp">${head}<p class="mysnote">No questions left this round. Any you don’t use later carry over. Talk it over.</p>${notes}</div>`;
  if (!mysCan(m)) return `<div class="mysp">${head}<p class="mysnote">${mysWhy(m, '🗣 Agree who to question: your host asks on the big screen.', '👑 % asks for your team. Talk it over and tell them who to press.', '👥 Your captain asks the questions. Talk it over and tell them who to press.')}</p>${mysFacesHtml(m, false)}${notes}</div>`;
  if (!MYSP.pick) return `<div class="mysp">${head}<h3>Who do you want to question?</h3>${mysFacesHtml(m, true)}${notes}</div>`;
  const p = mysPerson(m, MYSP.pick), asked = (k, ex) => mine.some((x) => x.w === MYSP.pick && x.k === k && x.ex === ex);
  const more = (m.follow?.[mysId(m)]?.[MYSP.pick] || []).map(([k, label]) => `<button class="mysopt new" data-mysask="${mysEsc(k)}" ${asked(k, '') ? 'disabled' : ''}>${mysEsc(label)}</button>`).join('');
  const list = MYSP.exMode
    ? m.file.map((e) => `<button class="mysopt" data-mysask="ex:${mysEsc(e.k)}" ${asked('', e.k) ? 'disabled' : ''}><b>${mysEsc(mysExLabel(e))}</b> ${mysEsc(e.title)}</button>`).join('')
    : more + (m.menu || []).map((q) => `<button class="mysopt" data-mysask="${mysEsc(q.k)}" ${asked(q.k, '') ? 'disabled' : ''}>${mysEsc(q.label)}</button>`).join('') + (m.file.length ? '<button class="mysopt alt" data-mysex>📎 Show them an exhibit…</button>' : '');
  return `<div class="mysp">${head}<button class="btn btn-ghost" data-mysback>◀ Back</button><div class="myswho">${mysMedia({ image: p.img })}<div><h2>${mysEsc(p.name)}</h2><div class="mysrole">${mysEsc(p.role)}</div></div></div><h3>${MYSP.exMode ? 'Which exhibit?' : 'Ask one (uses 1 question)'}</h3>${list}</div>`;
}
function mysFacesHtml(m, tap, on = '', out = []) {
  const attr = P.state?.mys?.step === 'hunch' ? 'data-myshunch' : 'data-myswho';
  return `<div class="mysgrid">${(m.suspects || []).map((k) => { const p = mysPerson(m, k), fresh = m.step === 'questions' ? (m.follow?.[mysId(m)]?.[k] || []).filter(([f]) => !mysMine(m).some((x) => x.w === k && x.k === f)).length : 0; return `<${tap ? 'button' : 'div'} class="mysface${on === k ? ' on' : ''}${out.includes(k) ? ' out' : ''}" ${tap ? `${attr}="${mysEsc(k)}"` : ''}>${fresh ? `<em class="mysnew">${fresh} new</em>` : ''}${mysMedia({ image: p.img })}<span>${mysEsc(p.name)}</span></${tap ? 'button' : 'div'}>`; }).join('')}</div>`;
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
  if (MYSP.tab === 'ev') body = m.file.length ? m.file.slice().reverse().map(mysEntry).join('') : '<p class="muted">Nothing yet.</p>';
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
// ---- teams: choosing one, and who leads it
const mysRoster = (t) => t.members.map((x) => `<span class="${x.pid === t.leader ? 'lead' : ''}${x.on ? '' : ' off'}">${x.pid === t.leader ? '👑 ' : ''}${mysEsc(x.name)}${x.pid === P.pid ? ' (you)' : ''}</span>`).join('');
/** The strip at the top of a team phone: which team, who leads, and taking over from a leader who has dropped. */
function mysTeamBar(m) {
  const t = mysTeam(m); if (!t) return '';
  const lead = mysLeader(m), free = !lead || !lead.on;
  return `<div class="mysteambar"><b>${t.emoji} ${mysEsc(t.name)}</b><span>${lead ? (lead.pid === P.pid ? '👑 You choose for the team' : `👑 ${mysEsc(lead.name)} chooses${lead.on ? '' : ' (dropped out)'}`) : 'No leader'}</span>${free && lead?.pid !== P.pid ? '<button type="button" class="btn btn-primary" data-myslead>👑 Take the lead</button>' : ''}</div>`;
}
function mysTeamBind() {
  $$('[data-myslead]').forEach((b) => b.onclick = () => { b.disabled = true; mysTellHost({ op: 'lead' }); });
  $$('[data-mysjoin]').forEach((b) => b.onclick = () => { b.disabled = true; mysTellHost({ op: 'join', team: b.dataset.mysjoin }); });
  $$('[data-mysgive]').forEach((b) => b.onclick = () => { b.disabled = true; mysTellHost({ op: 'give', to: b.dataset.mysgive }); });
}
const mysTeamPicker = (m) => `<div class="mysgrid teams">${m.teams.map((t) => `<button class="mysteampick" data-mysjoin="${t.id}"><b>${t.emoji} ${mysEsc(t.name)}</b><small>${t.members.length ? t.members.map((x) => mysEsc(x.name)).join(', ') : 'Nobody yet'}</small></button>`).join('')}</div>`;
function mysDrawPicker(s) {
  const m = s.mys;
  app.innerHTML = `<div class="app-top"><span>${mysEsc(P.name)}</span><span>${mysEsc(m.title || '')}</span><span></span></div><div id="mysroot"><div class="mysp story"><h2>Which team are you in?</h2>${mysTeamPicker(m)}</div></div>`;
  mysTeamBind();
}
/** Waiting to start a hosted night: what kind of night it is, and (in teams) picking one and a leader. */
function mysPhoneLobby(s, top) {
  const m = s.mys, t = mysTeam(m);
  let body;
  if (!m.mode) body = `<div class="state"><div class="em">🕯️</div><h2>You're in, ${mysEsc(P.name)}!</h2><p class="muted">Your host is choosing how you'll play tonight.</p></div>`;
  else if (m.one) body = `<div class="state"><div class="em">🕵️</div><h2>One team tonight</h2><p class="muted">You all decide together and your host clicks it in. Your phone shows you the evidence, and keeps your case file.</p></div>`;
  else if (!t) body = `<div class="mysp story"><h2>Which team are you in?</h2><p class="mysnote">${m.pickBy === 'choose' ? 'Tap your team. Join the same one as the people you are sitting with.' : 'Your team is being picked…'}</p>${m.pickBy === 'choose' ? mysTeamPicker(m) : ''}</div>`;
  else {
    const lead = mysLeader(m), mine = lead?.pid === P.pid;
    body = `<div class="mysp story"><h2>${t.emoji} You're on the ${mysEsc(t.name)}</h2><div class="mysroster">${mysRoster(t)}</div>
      ${mine ? `<p class="mysnote">👑 You're the leader: your phone makes your team's choices.</p>${t.members.length > 1 ? `<p class="muted small">Hand over to:</p>${t.members.filter((x) => x.pid !== P.pid).map((x) => `<button class="btn btn-ghost" data-mysgive="${x.pid}">${mysEsc(x.name)}</button>`).join(' ')}` : ''}`
        : lead ? `<p class="mysnote">👑 ${mysEsc(lead.name)} is your leader and confirms what the team decides.</p>${lead.on ? '' : '<button class="btn btn-primary btn-lg btn-block" data-myslead>👑 Take the lead</button>'}`
          : '<p class="mysnote">Agree who leads. The leader\'s phone confirms what the team decides.</p><button class="btn btn-primary btn-lg btn-block" data-myslead>👑 I\'ll be our leader</button>'}
      ${m.pickBy === 'choose' ? `<h3>Wrong team?</h3>${mysTeamPicker({ teams: m.teams.filter((x) => x.id !== t.id) })}` : ''}</div>`;
  }
  app.innerHTML = top + `<div id="mysroot">${body}</div>`;
  mysTeamBind();
}
/** Leaving the mystery screens (the end, or another kind of question). */
function mysPhoneDrop() { MYSP.sig = ''; MYSP.pick = ''; MYSP.pending = null; MYSP.sent = {}; MYSP.confirm = false; MYSP.spoke = ''; MYSP.blocked = false; $('.myszoom')?.remove(); clearInterval(MYSP.clockT); $('#mysOver')?.remove(); $('#mysSheet')?.remove(); MYSP.sheet = ''; mysPhoneAudio.pause(); }

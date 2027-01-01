/* Let's Quiz: the murder mystery night, the phone's half. The screen follows the big screen; the case file (exhibits,
 * statements, what this team has been told) is always a tap away; in a questioning round the captain picks a suspect
 * and a question, and the answer comes to every phone in that team, with the suspect's face and voice.
 * The screen is drawn again only when something on it changes, so films and scrolling are left alone. */
const MYSP = { sig: '', pick: '', exMode: false, pending: null, seen: null, sheet: '', tab: 'ev', until: 0, clockT: null };
const mysPhoneAudio = new Audio();
// a phone only lets a sound start by itself once it has played one from a tap
let mysUnlocked = false;
document.addEventListener('pointerdown', () => {
  if (mysUnlocked || !P.state?.mys) return;
  mysUnlocked = true;
  if (!mysPhoneAudio.src) { mysPhoneAudio.src = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA='; mysPhoneAudio.play().catch(() => { mysUnlocked = false; }); }
}, true);
function mysSpeak(url) { if (!url) return; mysPhoneAudio.src = url; mysPhoneAudio.play().catch(() => {}); }

const mysMine = (m) => m.asked?.[P.pid] || [];
const mysPerson = (m, k) => m.people?.[k] || { name: k };

/** Called on every update while a mystery item is up. */
function mysPhone(s) {
  const m = s.mys;
  if (MYSP.pending && (mysMine(m).length > MYSP.pending.had || Date.now() - MYSP.pending.at > 6000)) MYSP.pending = null;
  else if (MYSP.pending && Date.now() - MYSP.pending.sent > 1800) { MYSP.pending.sent = Date.now(); send('answer', { pid: P.pid, qId: s.q.id, answer: MYSP.pending.a }); }
  if (m.step === 'questions') MYSP.until = Date.now() + (m.remainingMs || 0);
  const sig = [m.item, m.step, m.card, s.paused ? 'p' : '', m.file.length, m.met.length, mysMine(m).length, m.allow, MYSP.pick, MYSP.exMode ? 'x' : '', MYSP.pending ? 'w' : '', P.member ? 'm' : ''].join(':');
  if (sig !== MYSP.sig || !$('#mysroot')) { MYSP.sig = sig; mysDraw(s); }
  // an answer that has just arrived is shown and spoken
  const n = mysMine(m).length;
  if (MYSP.seen === null || n < MYSP.seen) MYSP.seen = n;
  else if (n > MYSP.seen) { MYSP.seen = n; mysShowAnswer(m, mysMine(m)[n - 1]); try { navigator.vibrate && navigator.vibrate(120); } catch {} }
  mysSheetSync(m);
}

function mysDraw(s) {
  const m = s.mys;
  let body = '';
  if (m.step === 'questions') body = mysQuestionsHtml(s);
  else if (m.step === 'statements') {
    const p = mysPerson(m, m.c.who);
    body = `<div class="mysp say">${mysMedia({ video: p.video, image: p.img }, 'mysportrait')}<h2>${mysEsc(p.name)}</h2><div class="mysrole">${mysEsc(p.role)}</div><p class="myswords">“${mysEsc(m.c.text)}”</p></div>`;
  } else if (m.step === 'evidence') {
    const e = m.file.find((x) => x.k === m.c.ex) || m.file[m.file.length - 1];
    body = `<div class="mysp"><div class="mystag">Exhibit ${mysEsc(e?.k)} · added to your case file</div><h2>${mysEsc(e?.title)}</h2>${mysExhibitHtml(e)}</div>`;
  } else {
    body = `<div class="mysp story">${m.c.plan ? mysPlanImg(m.c.image) : mysMedia({ video: m.c.video, image: m.c.image }, m.c.portrait ? 'mysportrait' : 'mysscenepic')}<h2>${mysEsc(m.c.title)}</h2>${m.c.text ? `<p class="myswords">${mysEsc(m.c.text)}</p>` : ''}<p class="muted small">Listen to the big screen.</p></div>`;
  }
  mysKeepClips(app, () => { app.innerHTML = `<div class="app-top"><span>${mysEsc(P.name)}</span><span>${mysEsc(m.title || '')}</span><span></span></div><div id="mysroot">${body}</div>
    <div class="mysfoot"><button class="btn btn-ghost btn-block" data-mysfile>🗂 Case file${m.file.length ? ` · ${m.file.length} exhibit${m.file.length === 1 ? '' : 's'}` : ''}</button></div>`; });
  $('[data-mysfile]').onclick = () => { MYSP.sheet = 'file'; mysSheet(m); };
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
  clearInterval(MYSP.clockT);
  if (m.step === 'questions') { const tick = () => { const el = $('#mysPClock'); if (!el) return clearInterval(MYSP.clockT); if (!P.state?.paused) el.textContent = LQ.clockText(Math.max(0, MYSP.until - Date.now())); }; tick(); MYSP.clockT = setInterval(tick, 500); }
}
function mysAgain() { MYSP.sig = ''; if (P.state?.mys) mysPhone(P.state); }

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
function mysFacesHtml(m, tap) {
  return `<div class="mysgrid">${(m.suspects || []).map((k) => { const p = mysPerson(m, k); return `<${tap ? 'button' : 'div'} class="mysface" ${tap ? `data-myswho="${mysEsc(k)}"` : ''}>${mysMedia({ image: p.img })}<span>${mysEsc(p.name)}</span></${tap ? 'button' : 'div'}>`; }).join('')}</div>`;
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
/** Leaving the mystery screens (the end, or another kind of question). */
function mysPhoneDrop() { MYSP.sig = ''; MYSP.pick = ''; MYSP.pending = null; clearInterval(MYSP.clockT); $('#mysOver')?.remove(); $('#mysSheet')?.remove(); MYSP.sheet = ''; mysPhoneAudio.pause(); }

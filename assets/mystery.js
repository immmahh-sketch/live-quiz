/* Let's Quiz: the murder mystery night, the big screen's half.
 * A mystery item is one part of the night: 'story' and 'statements' and 'evidence' are cards shown one at a time
 * (Next moves on; with auto on they move on when the voice finishes), and 'questions' is a timed round in which each
 * team's captain questions the suspects from their phone and only that team's phones see the answers.
 * Nothing is scored here. The words, pictures and recordings are all in the quiz record (assets/mystery-shared.js draws them). */

const mysQuiz = () => G?.quiz?.settings?.mystery || null;
/** Everything the night has built up, kept with the rest of the game. */
function mysData() { G.mys = G.mys || { met: [], said: {}, file: [], asked: {}, used: {}, allow: 0, opened: {} }; return G.mys; }

const mysAudio = new Audio();
let mysAutoT = null, mysBotTs = [], mysBlocked = false;
function mysStopAudio() { clearTimeout(mysAutoT); mysAudio.onended = null; mysAudio.pause(); }
function mysBotStop() { mysBotTs.forEach(clearTimeout); mysBotTs = []; }
/** Plays a card's recording; with auto on, the next card follows it (or follows after reading time if there is no sound). */
function mysPlay(url, words = '') {
  mysStopAudio(); mysBlocked = false;
  const key = `${G.qIndex}:${G.q?.mys?.card}`;
  const onwards = (ms) => { mysAutoT = setTimeout(() => { if (G.auto && !G.paused && G.q?.mys && G.q.mys.step !== 'questions' && `${G.qIndex}:${G.q.mys.card}` === key && !document.querySelector('.modal-bg')) primaryAction(); }, ms); };
  const reading = 3000 + String(words).split(/\s+/).length * 380;
  if (!url) return onwards(reading);
  mysAudio.src = url; mysAudio.onended = () => onwards(1600);
  // (pressing Next while a recording is still loading also rejects: only a real refusal to play counts as blocked)
  mysAudio.play().catch((e) => { if (e?.name !== 'NotAllowedError') return; mysBlocked = true; onwards(reading); mysRender(); });
}
/** Pause and resume from the game's own Pause button. */
function mysPause(want) { if (!G?.q?.mys) return; if (want) { clearTimeout(mysAutoT); mysAudio.pause(); } else if (mysAudio.src && !mysAudio.ended && G.q.mys.step !== 'questions') mysAudio.play().catch(() => {}); }

function mysStart() {
  const q = question(), m = mysData();
  if (typeof musicStop === 'function') musicStop();
  mysBotStop();
  G.q.mys = { step: q.step, card: 0, until: 0, total: 0 };
  if (q.step === 'questions') {
    if (!m.opened[q.id]) { m.opened[q.id] = 1; m.allow += +q.tokens || 2; } // tokens not used last time carry over
    const ms = (+q.time || 360) * 1000;
    G.q.mys.until = Date.now() + ms; G.q.mys.total = ms;
    mysBots();
    persist(); mysRender(); broadcastState();
    return;
  }
  mysEnter();
}
/** The card now on the screen goes into everyone's case file, and is read out. */
function mysEnter() {
  const q = question(), g = G.q.mys, m = mysData(), c = q.cards?.[g.card];
  if (!c) return mysOver();
  if (q.step === 'statements' && c.who) { m.said[c.who] = c.text; if (!m.met.includes(c.who)) m.met.push(c.who); }
  if (c.ex && !m.file.some((x) => x.k === c.ex.k)) m.file.push(c.ex);
  persist(); mysRender(); broadcastState(); mysPlay(c.audio, c.text);
}
/** Next: the next card, or on to the next part of the night. */
function mysNext() {
  const q = question(), g = G.q?.mys; if (!g) return;
  if (g.step !== 'questions' && g.card < (q.cards?.length || 0) - 1) { g.card++; return mysEnter(); }
  mysOver();
}
function mysOver() { mysStopAudio(); mysBotStop(); clearInterval(tickT); G.q = null; persist(); nextFrom(G.qIndex); }
/** The questioning clock has run out. */
function mysStepDone() { sound('gong'); mysOver(); }
function mysTick(now) {
  const g = G.q?.mys; if (!g || g.step !== 'questions') return;
  const el = $('#mysClock'); if (!el) return;
  const left = Math.max(0, Math.ceil((g.until - now) / 1000));
  el.textContent = LQ.clockText(left * 1000); el.classList.toggle('low', left <= 30);
}

/** A captain's question: { w: suspect, k: question } or { w, ex: exhibit }. */
function mysAnswer(pid, a) {
  const q = question(), Q = mysQuiz(); if (!Q || G.q?.mys?.step !== 'questions' || !a || typeof a !== 'object' || G.paused) return;
  const m = mysData(), w = String(a.w || ''); if (!Q.suspects.includes(w)) return;
  const list = m.asked[pid] || [];
  let k = '', ex = '', label = '', r = null;
  if (a.ex) {
    const e = m.file.find((x) => x.k === a.ex); if (!e) return;
    ex = e.k; label = `Shown Exhibit ${e.k}: ${e.title}`; r = q.reacts?.[w]?.[ex] || q.none?.[w];
  } else {
    const item = (q.menu || []).find((x) => x.k === a.k); if (!item) return;
    k = item.k; label = item.label; r = q.answers?.[w]?.[k];
  }
  // a question already asked costs nothing: the phone is simply told again
  if (!r || list.some((x) => x.w === w && x.k === k && x.ex === ex) || (m.used[pid] || 0) >= m.allow) return broadcastState();
  m.asked[pid] = [...list, { w, k, ex, label, t: r.t, a: r.a || '' }];
  m.used[pid] = (m.used[pid] || 0) + 1;
  persist(); mysRender(); broadcastState();
}
/** Test games: the bots ask a few questions of their own. */
function mysBots() {
  const q = question(), Q = mysQuiz(), m = mysData();
  for (const b of players().filter((p) => p.id.startsWith('p_bot'))) {
    const n = Math.max(0, m.allow - (m.used[b.id] || 0));
    for (let i = 0; i < n; i++) mysBotTs.push(setTimeout(() => mysAnswer(b.id, { w: shuffle(Q.suspects)[0], k: shuffle(q.menu)[0].k }), 3000 + Math.random() * 40000));
  }
}

// ------------------------------------------------------------------ the big screen
function mysFace(k) { return mysQuiz()?.people?.[k] || null; }
const mysButtons = (next) => hostBar(`<button class="btn btn-ghost" data-act="end">End game</button>${mysAudio.src && G.q?.mys?.step !== 'questions' ? '<button class="btn btn-ghost" data-mys="replay">🔊 Hear it again</button>' : ''}<button class="btn btn-primary btn-lg" data-act="primary">${next}</button>`);
function mysBind() {
  bind();
  const r = $('[data-mys="replay"]');
  if (r) r.onclick = () => { const c = question()?.cards?.[G.q?.mys?.card]; if (c) { mysBlocked = false; mysPlay(c.audio, c.text); mysRender(); } };
}
function mysRender() {
  const q = question(), g = G.q?.mys; if (!g) return;
  if (g.step === 'questions') return mysRenderQuestions(q, g);
  const c = q.cards?.[g.card]; if (!c) return;
  const key = `${q.id}:${g.card}:${mysBlocked ? 'b' : ''}`;
  const next = g.card < q.cards.length - 1 ? 'Next ▶' : G.qIndex + 1 < G.quiz.questions.length ? 'Carry on ▶' : 'Finish';
  const old = stage.querySelector(`[data-myskey="${key}"]`);
  if (old) { const bar = stage.querySelector('.stage-bottom'); if (bar) { bar.outerHTML = mysButtons(next); mysBind(); } return; } // the film keeps running
  let main = '';
  if (q.step === 'statements') {
    const p = mysFace(c.who) || {};
    main = `<div class="stage-main myssay">${mysMedia({ video: p.video, image: p.img }, 'mysportrait')}<div class="mysside"><div class="mystag">Statement ${g.card + 1} of ${q.cards.length}</div><h1>${mysEsc(p.name)}</h1><div class="mysrole">${p.age ? `${p.age} · ` : ''}${mysEsc(p.role)}</div><p class="myswords">“${mysEsc(c.text)}”</p></div></div>`;
  } else if (q.step === 'evidence') {
    const e = c.ex || {};
    main = `<div class="stage-main mysev"><div class="mysevshow">${mysExhibitHtml(e)}</div><div class="mysside"><div class="mystag">Exhibit ${mysEsc(e.k)}</div><h1>${mysEsc(e.title)}</h1><p class="mysnote">It is now in the case file on your phones.</p></div></div>`;
  } else if (c.plan) {
    main = `<div class="stage-main mysev"><div class="mysevshow">${mysPlanImg(c.image)}</div><div class="mysside"><div class="mystag">The Inspector</div><h1>${mysEsc(c.title)}</h1><p class="myswords">${mysEsc(c.text)}</p></div></div>`;
  } else if (c.portrait) {
    main = `<div class="stage-main myssay">${mysMedia(c, 'mysportrait')}<div class="mysside"><div class="mystag">On the line</div><h1>${mysEsc(c.title)}</h1><p class="myswords">“${mysEsc(c.text)}”</p></div></div>`;
  } else {
    main = `<div class="stage-main mysstory${c.text ? '' : ' title'}"><div class="myscap">${c.who ? '<div class="mystag">The Inspector</div>' : ''}<h1>${mysEsc(c.title)}</h1>${c.text ? `<p class="myswords">${mysEsc(c.text)}</p>` : ''}</div></div>`;
  }
  const bg = q.step === 'story' && !c.plan && !c.portrait ? `<div class="mysbg">${mysMedia(c)}</div>` : '<div class="mysbg dim"></div>';
  mysKeepClips(stage, () => { stage.innerHTML = `<div class="mysscene" data-myskey="${key}">${bg}</div>${mysBlocked ? '<div class="mysblocked">🔇 Click “Hear it again” to turn the sound on</div>' : ''}${main}${mysButtons(next)}`; });
  mysBind();
}
function mysRenderQuestions(q, g) {
  const Q = mysQuiz(), m = mysData();
  const teams = players().map((p) => {
    const used = m.used[p.id] || 0;
    return `<div class="mysteam${used >= m.allow ? ' done' : ''}"><span>${mysEsc(p.emoji || '🕵️')} ${mysEsc(p.name)}</span><b>${'●'.repeat(Math.min(used, m.allow))}${'○'.repeat(Math.max(0, m.allow - used))}</b></div>`;
  }).join('');
  const left = Math.max(0, Math.ceil((g.until - (G.paused ? G.pausedAt : Date.now())) / 1000));
  stage.innerHTML = `<div class="mysbg dim"></div><div class="stage-main mysq"><div class="mysqhead"><h1>${mysEsc(q.text)}</h1><div class="mysclock" id="mysClock">${LQ.clockText(left * 1000)}</div></div>
    <p class="mysnote">Pick a suspect on your phone and ask. Only your team hears the answer.${mysHasTeams() ? ' Talk it over on <b>Team talk</b>.' : ''}</p>
    <div class="mysfaces">${Q.suspects.map((k) => { const p = mysFace(k) || {}; return `<figure>${mysMedia({ image: p.img })}<figcaption>${mysEsc(p.name)}</figcaption></figure>`; }).join('')}</div>
    <div class="mysteams">${teams}</div></div>${mysButtons('End questions ▶')}`;
  mysBind();
}
function mysFinal() {
  const last = mysData();
  const Q = mysQuiz();
  mysKeepClips(stage, () => { stage.innerHTML = `<div class="mysbg">${mysMedia({ image: Q?.endImage, video: Q?.endVideo })}</div><div class="stage-main mysstory"><div class="myscap"><h1>To be continued…</h1><p class="myswords">${last.file.length} exhibits in the case file. Hold on to your notes.</p></div></div>
    ${hostBar(`<button class="btn btn-ghost" data-act="builder">${TV ? '🏠 Home' : PREVIEW ? 'Close preview' : 'Back to builder'}</button>`)}`; });
  bind();
}

// ------------------------------------------------------------------ private team rooms (assets/teamtalk.js)
/** Is anyone playing with teammates on other phones, and is the quiz call there to carry their talk? */
const mysHasTeams = () => onCall() && Object.values(G?.team || {}).some((t) => t.members?.length);
/** True while those teams are talking it over, which is when the main room should be quiet. */
function mysHuddle() { return !!(G?.quiz?.settings?.mystery && G.phase === 'question' && G.q?.mys && question()?.step === 'questions' && mysHasTeams()); }

// ------------------------------------------------------------------ what the phones are told
function mysState(s) {
  const Q = mysQuiz(); if (!Q) return;
  window.QuizCall?.syncNv?.(); // tells the call page when the teams go private, and when they come back
  const m = mysData(), on = G.phase === 'question' && G.q?.mys ? G.q.mys : null, q = on ? question() : null;
  const known = new Set([...m.met, 'inspector']);
  s.mys = { title: Q.title, met: m.met, people: Object.fromEntries([...known].filter((k) => Q.people[k]).map((k) => [k, { ...Q.people[k], statement: m.said[k] }])), file: m.file, asked: m.asked, used: m.used, allow: m.allow };
  if (!on) return;
  s.mys.step = q.step; s.mys.item = q.id; s.mys.card = on.card;
  if (q.step === 'questions') {
    s.mys.remainingMs = Math.max(0, on.until - (G.paused ? G.pausedAt : Date.now()));
    s.mys.menu = q.menu; s.mys.suspects = Q.suspects; s.mys.head = q.text;
  } else {
    const c = q.cards?.[on.card] || {};
    s.mys.n = q.cards?.length || 0;
    s.mys.c = { title: c.title || '', text: c.text || '', who: c.who || '', image: c.image || '', video: c.video || '', plan: !!c.plan, portrait: !!c.portrait, ex: c.ex?.k || '' };
  }
}

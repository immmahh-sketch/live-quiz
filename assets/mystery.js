/* Let's Quiz: the murder mystery night, the big screen's half.
 * A mystery item is one part of the night. 'story', 'statements', 'evidence' and 'reveal' are cards shown one at a time
 * (Next moves on; with auto on they move on when the voice finishes). The rest run against a clock: 'questions' (each
 * team's captain questions the suspects and only that team sees the answers), 'lock' (each team cracks it on its phone),
 * 'hunch', 'interval' and 'accuse'. Points are only for the accusation (and the first hunch) and land during the reveal.
 * The words, pictures, recordings and right answers are all in the quiz record (assets/mystery-shared.js draws them). */

const mysQuiz = () => G?.quiz?.settings?.mystery || null;
/** Everything the night has built up, kept with the rest of the game. */
function mysData() {
  const m = G.mys = G.mys || {};
  for (const k of ['met', 'file']) m[k] = m[k] || [];
  for (const k of ['said', 'asked', 'used', 'opened', 'locks', 'wrong', 'hunch', 'picks', 'lockedAt', 'awarded', 'won']) m[k] = m[k] || {};
  m.allow = m.allow || 0;
  return m;
}
const MYS_CARDS = ['story', 'statements', 'evidence', 'reveal'];
/** Play solo (and any warm-up): the big screen is a hidden frame, so the phone shows, speaks and moves everything on. */
const mysSolo = () => !!WARMUP && !TV && !TVQ;

const mysAudio = new Audio();
let mysAutoT = null, mysBotTs = [], mysBotJobs = [], mysBlocked = false;
function mysStopAudio() { clearTimeout(mysAutoT); mysAudio.onended = null; mysAudio.pause(); }
function mysBotStop() { mysBotTs.forEach(clearTimeout); mysBotTs = []; mysBotJobs = []; }
/** Plays a card's recording; with auto on, the next card follows it (or follows after reading time if there is no sound). */
function mysPlay(url, words = '') {
  mysStopAudio(); mysBlocked = false;
  if (mysSolo()) return; // the phone reads it out, and its Next button moves on
  const key = `${G.qIndex}:${G.q?.mys?.card}`;
  const onwards = (ms) => { mysAutoT = setTimeout(() => { if (G.auto && !G.paused && G.q?.mys && MYS_CARDS.includes(G.q.mys.step) && `${G.qIndex}:${G.q.mys.card}` === key && !document.querySelector('.modal-bg')) primaryAction(); }, ms); };
  const reading = 3000 + String(words).split(/\s+/).length * 380;
  if (!url) return onwards(reading);
  mysAudio.src = url; mysAudio.onended = () => onwards(1600);
  // (pressing Next while a recording is still loading also rejects: only a real refusal to play counts as blocked)
  mysAudio.play().catch((e) => { if (e?.name !== 'NotAllowedError') return; mysBlocked = true; onwards(reading); mysRender(); });
}
/** Pause and resume from the game's own Pause button. */
function mysPause(want) { if (!G?.q?.mys) return; if (want) { clearTimeout(mysAutoT); mysAudio.pause(); } else if (mysAudio.src && !mysAudio.ended && G.q.mys.step !== 'questions') mysAudio.play().catch(() => {}); }
/** The interval has the quiz's own background music, once the Inspector has finished speaking. */
function mysMusic() { if (!mysSolo() && musicOn()) loadYT().then((p) => { if (p && G.q?.mys?.step === 'interval' && !G.paused) playLoop(); }).catch(() => {}); }

function mysStart() {
  const q = question(), m = mysData();
  if (typeof musicStop === 'function') musicStop();
  mysBotStop(); mysStopAudio(); mysAudio.removeAttribute('src');
  G.q.mys = { step: q.step, card: 0, until: 0, total: 0 };
  if (MYS_CARDS.includes(q.step)) return mysEnter();
  if (q.step === 'questions' && !m.opened[q.id]) { m.opened[q.id] = 1; m.allow += +q.tokens || 2; } // tokens not used last time carry over
  const ms = (+q.time || 360) * 1000;
  if (!(mysSolo() && q.step === 'interval')) { G.q.mys.until = Date.now() + ms; G.q.mys.total = ms; } // alone, the interval has no clock
  mysBots();
  persist(); mysRender(); broadcastState();
  if (q.audio) mysPlay(q.audio, q.say || '');
  if (q.step === 'interval') { if (q.audio) mysAudio.onended = mysMusic; else mysMusic(); }
}
/** The card now on the screen goes into everyone's case file, and is read out. */
function mysEnter() {
  const q = question(), g = G.q.mys, m = mysData(), c = q.cards?.[g.card];
  if (!c) return mysOver();
  if (q.step === 'statements' && c.who) { m.said[c.who] = c.text; if (!m.met.includes(c.who)) m.met.push(c.who); }
  if (c.ex && !m.file.some((x) => x.k === c.ex.k)) m.file.push(c.ex);
  if (c.award) mysSettle(c.award);
  persist(); mysRender(); broadcastState(); mysPlay(c.audio, c.text);
}
/** Next: the next card, or on to the next part of the night. */
function mysNext() {
  const q = question(), g = G.q?.mys; if (!g) return;
  if (mysOneNext()) return;
  if (MYS_CARDS.includes(g.step) && g.card < (q.cards?.length || 0) - 1) { g.card++; return mysEnter(); }
  mysOver();
}
function mysOver() {
  if (G.q?.mys?.step === 'reveal') mysSettle(); // any points a skipped card would have given
  mysStopAudio(); mysBotStop(); mysHostClose(); MYSH.pick = ''; MYSH.confirm = false; clearInterval(tickT); if (typeof musicStop === 'function') musicStop();
  G.q = null; persist(); nextFrom(G.qIndex);
}
/** The clock has run out. A lock opens itself; the interval waits for the host unless the night is running itself. */
function mysStepDone() {
  const q = question(), g = G.q?.mys; if (!g) return;
  sound('gong');
  if (mysOne()) { persist(); mysRender(); broadcastState(); return; } // the clock only sets the pace: the host moves on
  if (g.step === 'lock') { const open = mysData().locks[q.id] || (mysData().locks[q.id] = {}); for (const u of mysUnits()) open[u.id] = open[u.id] || 'auto'; }
  if (g.step === 'interval' && !G.auto) { persist(); mysRender(); return; }
  if (g.step === 'lock' && mysSolo()) { persist(); mysRender(); broadcastState(); return; } // let the player read what was inside
  mysOver();
}
/** Every team has done its part: a few seconds to see it, then on. */
function mysAllDone() {
  const q = question(), g = G.q?.mys, m = mysData(), all = mysUnits(); if (!g || !all.length || mysSolo() || mysOne()) return; // alone, or as one team, someone moves it on
  const done = g.step === 'lock' ? all.every((p) => m.locks[q.id]?.[p.id]) : g.step === 'hunch' ? all.every((p) => m.hunch[p.id]) : g.step === 'accuse' ? all.every((p) => m.lockedAt[p.id]) : false;
  if (done && !g.allDone) { g.allDone = true; const id = q.id; mysAutoT = setTimeout(() => { if (G.phase === 'question' && !G.paused && G.q?.mys && question()?.id === id) mysOver(); else if (G.q?.mys) g.allDone = false; }, 5000); }
}
function mysTick(now) {
  const q = question(), g = G.q?.mys; if (!g || !g.until) return;
  const el = $('#mysClock'), left = Math.max(0, Math.ceil((g.until - now) / 1000));
  if (el) { el.textContent = LQ.clockText(left * 1000); el.classList.toggle('low', left <= 30); }
  // a lock offers its hint part way through
  if (g.step === 'lock' && !g.hinted && q.hint && g.total - (g.until - now) >= (+q.hintAt || 120) * 1000) { g.hinted = true; persist(); mysRender(); broadcastState(); }
}
/** The host gives the interval a minute more, or less. */
function mysBreak(minutes) { const g = G.q?.mys; if (!g || g.step !== 'interval') return; const now = G.paused ? G.pausedAt : Date.now(); g.until = Math.max(now + 5000, (g.until || now) + minutes * 60000); g.total = Math.max(g.total, g.until - now); startTick(); persist(); mysRender(); broadcastState(); }

// ------------------------------------------------------------------ points
/** Gives the points for one part of the accusation (or, with no name, every part not yet given). Each is given once. */
function mysSettle(which) {
  const Q = mysQuiz(), m = mysData();
  for (const part of Q?.marking || []) {
    if ((which && part.k !== which) || m.awarded[part.k]) continue;
    m.awarded[part.k] = 1;
    for (const p of mysUnits()) {
      const give = (k, n) => { mysGive(p.id, n); (m.won[p.id] = m.won[p.id] || {})[k] = n; };
      if (m.picks[p.id]?.[part.k] === part.right) give(part.k, part.points);
      if (part.hunch && m.hunch[p.id] === part.right) give('hunch', part.hunch);
    }
  }
}
/** Best first; a tie goes to the team that locked its accusation in first. */
const mysStandings = () => mysUnits().slice().sort((a, b) => b.score - a.score || (mysData().lockedAt[a.id] || Infinity) - (mysData().lockedAt[b.id] || Infinity) || a.joinedAt - b.joinedAt);

/** Anything a phone sends: it counts for whoever that phone chooses for. */
function mysAnswer(pid, a) {
  if (!a || typeof a !== 'object') return;
  if (a.next && mysSolo()) return mysSoloNext(pid, String(a.next));
  const unit = mysUnitFor(pid);
  if (unit) mysApply(unit, a); else broadcastState();
}
/** A choice made by a team (or a player alone, or the host for the whole room). */
function mysApply(pid, a) {
  const q = question(), Q = mysQuiz(), g = G.q?.mys; if (!Q || !g || G.paused) return;
  if (g.step === 'questions') return mysAsk(pid, a);
  const m = mysData();
  if (g.step === 'lock') {
    const open = m.locks[q.id] || (m.locks[q.id] = {});
    if (open[pid]) return broadcastState();
    if (q.kind === 'pin') {
      if (!a.guess) return;
      if (String(a.guess) === String(q.code)) open[pid] = Date.now();
      else { const w = m.wrong[q.id] || (m.wrong[q.id] = {}); w[pid] = (w[pid] || 0) + 1; }
    } else { if (!a.solved) return; open[pid] = Date.now(); }
  } else if (g.step === 'hunch') {
    if (!Q.suspects.includes(a.hunch)) return;
    m.hunch[pid] = a.hunch;
  } else if (g.step === 'accuse') {
    if (m.lockedAt[pid]) return broadcastState();
    const mine = m.picks[pid] || (m.picks[pid] = {});
    if (a.lock) { if (!(q.parts || []).every((x) => mine[x.k])) return broadcastState(); m.lockedAt[pid] = Date.now(); }
    else { const part = (q.parts || []).find((x) => x.k === a.part); if (!part?.options.some((o) => o.k === a.v)) return; mine[part.k] = a.v; }
  } else return;
  persist(); mysRender(); broadcastState(); mysAllDone();
}
/** Play solo: the player's phone moves the night on, a card or a part at a time. `at` names the one they were
 *  looking at, so a second tap skips nothing. */
function mysSoloNext(pid, at) {
  const q = question(), g = G.q.mys, m = mysData();
  if (pid.startsWith('p_bot') || at !== `${q.id}:${g.card}`) return broadcastState();
  if (MYS_CARDS.includes(g.step)) return mysNext();
  if (g.step === 'lock' && !m.locks[q.id]?.[pid]) { (m.locks[q.id] = m.locks[q.id] || {})[pid] = 'auto'; persist(); return broadcastState(); } // gave up: show what was inside
  mysBotJobs.forEach((job) => job()); // the other teams finish what they were doing
  mysOver();
}
/** A captain's question: { w: suspect, k: question } or { w, ex: exhibit }. */
function mysAsk(pid, a) {
  const q = question(), Q = mysQuiz();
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
/** Test games: the bots take their turn at whatever the teams are doing. */
function mysBots() {
  const q = question(), Q = mysQuiz(), m = mysData(), id = q.id;
  const later = (ms, fn) => { let done = false; const job = () => { if (done) return; done = true; if (question()?.id === id) fn(); }; mysBotJobs.push(job); mysBotTs.push(setTimeout(job, ms)); };
  const botUnits = mysOne() ? [] : mysMode() === 'teams' ? mysTeams().filter((t) => mysBot(t.leader)).map((t) => ({ id: t.id })) : players().filter((p) => mysBot(p.id));
  for (const b of botUnits) {
    if (q.step === 'questions') {
      const n = Math.max(0, m.allow - (m.used[b.id] || 0));
      for (let i = 0; i < n; i++) later(3000 + Math.random() * 40000, () => mysApply(b.id, { w: shuffle(Q.suspects)[0], k: shuffle(q.menu)[0].k }));
    } else if (q.step === 'lock') later(5000 + Math.random() * 30000, () => mysApply(b.id, q.kind === 'pin' ? { guess: q.code } : { solved: true }));
    else if (q.step === 'hunch') later(3000 + Math.random() * 12000, () => mysApply(b.id, { hunch: shuffle(Q.suspects)[0] }));
    else if (q.step === 'accuse') later(5000 + Math.random() * 20000, () => { for (const x of q.parts) mysApply(b.id, { part: x.k, v: shuffle(x.options)[0].k }); mysApply(b.id, { lock: true }); });
  }
}

// ------------------------------------------------------------------ the big screen
function mysFace(k) { return mysQuiz()?.people?.[k] || null; }
const mysButtons = (next, extra = '') => hostBar(`<button class="btn btn-ghost" data-act="end">End game</button>${extra}${mysAudio.src && G.q?.mys?.step !== 'questions' ? '<button class="btn btn-ghost" data-mys="replay">🔊 Hear it again</button>' : ''}<button class="btn btn-primary btn-lg" data-act="primary">${next}</button>`);
function mysBind() {
  bind();
  const r = $('[data-mys="replay"]');
  if (r) r.onclick = () => { const q = question(), c = q?.cards ? q.cards[G.q?.mys?.card] : q; if (c) { mysBlocked = false; mysPlay(c.audio, c.text); mysRender(); } };
  $$('[data-mysbreak]').forEach((b) => b.onclick = () => mysBreak(+b.dataset.mysbreak));
}
function mysRender() {
  const q = question(), g = G.q?.mys; if (!g) return;
  if (mysSolo()) { if (!stage.querySelector('.mysolo')) stage.innerHTML = '<div class="stage-main mysolo"></div>'; return; } // hidden: nothing to load
  if (g.step === 'questions') return mysOne() ? mysHostQuestions(q, g) : mysRenderQuestions(q, g);
  if (!MYS_CARDS.includes(g.step)) return mysOne() && g.step !== 'interval' ? mysHostStep(q, g) : mysRenderStep(q, g);
  const c = q.cards?.[g.card]; if (!c) return;
  const key = `${q.id}:${g.card}:${mysBlocked ? 'b' : ''}`;
  const next = g.card < q.cards.length - 1 ? 'Next ▶' : G.qIndex + 1 < G.quiz.questions.length ? 'Carry on ▶' : 'Finish';
  const old = stage.querySelector(`[data-myskey="${key}"]`);
  if (old) { const bar = stage.querySelector('.stage-bottom'); if (bar) { bar.outerHTML = mysButtons(next); mysBind(); } return; } // the film keeps running
  let main = '';
  if (q.step === 'reveal') main = mysRevealHtml(c);
  else if (q.step === 'statements') {
    const p = mysFace(c.who) || {};
    main = `<div class="stage-main myssay">${mysMedia({ video: p.video, image: p.img }, 'mysportrait')}<div class="mysside"><div class="mystag">Statement ${g.card + 1} of ${q.cards.length}</div><h1>${mysEsc(p.name)}</h1><div class="mysrole">${p.age ? `${p.age} · ` : ''}${mysEsc(p.role)}</div><p class="myswords">“${mysEsc(c.text)}”</p></div></div>`;
  } else if (q.step === 'evidence') {
    const e = c.ex || {};
    main = `<div class="stage-main mysev"><div class="mysevshow">${mysExhibitHtml(e)}</div><div class="mysside"><div class="mystag">Exhibit ${mysEsc(e.k)}</div><h1>${mysEsc(e.title)}</h1><p class="mysnote">${mysEsc(c.note || 'It is now in the case file on your phones.')}</p></div></div>`;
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
  const teams = mysUnits().map((p) => {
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
const mysClockHtml = (g) => `<div class="mysclock" id="mysClock">${LQ.clockText(Math.max(0, Math.ceil((g.until - (G.paused ? G.pausedAt : Date.now())) / 1000)) * 1000)}</div>`;
/** A chip for every team: its padlock, open or shut. */
const mysChips = (done, on, off) => `<div class="mysteams">${mysUnits().map((p) => `<div class="mysteam${done(p.id) ? ' ready' : ''}"><span>${mysEsc(p.emoji || '🕵️')} ${mysEsc(p.name)}</span><b>${done(p.id) ? on : off}</b></div>`).join('')}</div>`;
const mysFaceRow = (out = [], struck = []) => `<div class="mysfaces">${mysQuiz().suspects.map((k) => { const p = mysFace(k) || {}; return `<figure class="${out.includes(k) ? 'out' : ''}${struck.includes(k) ? ' now' : ''}">${mysMedia({ image: p.img })}<figcaption>${mysEsc(p.name)}</figcaption></figure>`; }).join('')}</div>`;
/** Lock, hunch, interval and accusation: a heading, the clock, and what the teams have done so far. */
function mysRenderStep(q, g) {
  const m = mysData(), n = mysUnits().length;
  const head = `<div class="mysqhead"><h1>${mysEsc(q.title || q.text)}</h1>${mysClockHtml(g)}</div>${q.line ? `<p class="mysnote">${mysEsc(mysSay(q.line))}</p>` : ''}`;
  let body = '', next = 'Carry on ▶', extra = '', cls = '';
  if (g.step === 'lock') {
    const open = m.locks[q.id] || {}, have = mysUnits().filter((p) => open[p.id]).length;
    body = `${q.image ? `<img class="mysobject" src="${mysEsc(q.image)}" alt="">` : ''}${g.hinted ? `<p class="myshint">💡 ${mysEsc(q.hint)}</p>` : ''}<p class="mysnote">${have} of ${n} team${n === 1 ? '' : 's'} in</p>${mysChips((id) => open[id], '🔓', '🔒')}`;
    next = 'Open it and move on ▶';
  } else if (g.step === 'hunch') {
    const have = mysUnits().filter((p) => m.hunch[p.id]).length;
    body = `${mysFaceRow()}<p class="mysnote">${have} of ${n} team${n === 1 ? ' has' : 's have'} given a hunch</p>${mysChips((id) => m.hunch[id], '✔', '…')}`;
    next = 'Close the vote ▶';
  } else if (g.step === 'interval') {
    // how the room is split, without saying who it suspects
    const tally = Object.values(Object.values(m.hunch).reduce((t, k) => { t[k] = (t[k] || 0) + 1; return t; }, {})).sort((a, b) => b - a), top = tally[0] || 1;
    body = tally.length ? `<p class="mysnote">First hunches. No names yet.</p><div class="mystally">${tally.map((v) => `<div><span>❔</span><i style="width:${Math.round((v / top) * 100)}%"></i><b>${v}</b></div>`).join('')}</div>` : '';
    extra = '<button class="btn btn-ghost" data-mysbreak="-1">➖ 1 min</button><button class="btn btn-ghost" data-mysbreak="1">➕ 1 min</button>';
    next = 'Start the next act ▶';
  } else if (g.step === 'accuse') {
    body = `<div class="mysparts">${(q.parts || []).map((x) => `<div><h3>${mysEsc(x.label)}</h3><ul>${x.options.map((o) => `<li>${mysEsc(o.t)}</li>`).join('')}</ul></div>`).join('')}</div>${mysChips((id) => m.lockedAt[id], '🔒 locked in', '…')}`;
    next = 'To the reveal ▶'; cls = ' tight';
  }
  stage.innerHTML = `<div class="mysbg dim"></div><div class="stage-main mysq${cls}">${head}${body}</div>${mysButtons(next, extra)}`;
  mysBind();
}
/** One beat of the reveal: what proves it on the left, the Inspector on the right, and who gets the points. */
function mysRevealHtml(c) {
  const Q = mysQuiz();
  if (c.portrait) return `<div class="stage-main myssay">${mysMedia(c, 'mysportrait')}<div class="mysside"><div class="mystag">${mysEsc(mysFace(c.who)?.role || '')}</div><h1>${mysEsc(c.title)}</h1><p class="myswords">“${mysEsc(c.text)}”</p>${mysAwardHtml(c)}</div></div>`;
  const words = `<div class="mystag">The Inspector</div><h1>${mysEsc(c.title)}</h1><p class="myswords">${mysEsc(c.text)}</p>${mysAwardHtml(c)}`;
  if (c.out) return `<div class="stage-main mysq mysstrike"><div class="mysside">${words}</div>${mysFaceRow(c.out, c.struck)}</div>`;
  if (c.ex) return `<div class="stage-main mysev"><div class="mysevshow">${mysExhibitHtml(c.ex)}</div><div class="mysside">${words}</div></div>`;
  return `<div class="stage-main mysstory"><div class="myscap">${words}</div></div>`;
}
function mysAwardHtml(c) {
  const part = c.award && (mysQuiz().marking || []).find((x) => x.k === c.award); if (!part) return '';
  const m = mysData(), names = (k) => mysUnits().filter((p) => m.won[p.id]?.[k]).map((p) => p.name).join(', ');
  if (mysOne()) { const ok = !!m.won[MYS_ONE]?.[part.k]; return `<div class="mysaward"><b>${mysEsc(part.answer)}</b><p>${ok ? '✔ You had it!' : '✘ Not this time.'}</p>${part.hunch && m.won[MYS_ONE]?.hunch ? '<p>✔ And your first hunch was right.</p>' : ''}</div>`; }
  const who = names(part.k), hunch = part.hunch ? names('hunch') : '';
  return `<div class="mysaward"><b>${mysEsc(part.answer)}</b><p>${who ? `+${part.points} to ${mysEsc(who)}` : 'No team had that one.'}</p>${part.hunch ? `<p>${hunch ? `+${part.hunch} first hunch: ${mysEsc(hunch)}` : 'Nobody named them on a first hunch.'}</p>` : ''}<ol>${mysStandings().slice(0, 5).map((p) => `<li><span>${mysEsc(p.name)}</span><b>${p.score}</b></li>`).join('')}</ol></div>`;
}
function mysFinal() {
  const last = mysData(), Q = mysQuiz(), judged = Object.keys(last.picks).length > 0 && (Q?.marking || []).length > 0;
  if (judged) mysSettle();
  const rk = judged ? mysStandings() : [];
  const words = judged && mysOne() ? mysCasebookHtml(mysCasebook()) : judged
    ? `<div class="mystag">Best detective team</div><h1>🕵️ ${mysEsc(rk[0]?.name || '')}</h1><ol class="mysboard">${rk.slice(0, 8).map((p) => `<li><span>${mysEsc(p.emoji || '')} ${mysEsc(p.name)}</span><b>${p.score}</b></li>`).join('')}</ol>`
    : `<h1>To be continued…</h1><p class="myswords">${last.file.length} exhibits in the case file. Hold on to your notes.</p>`;
  mysStopAudio(); if (typeof musicStop === 'function') musicStop();
  mysKeepClips(stage, () => { stage.innerHTML = `<div class="mysbg">${mysMedia({ image: Q?.endImage, video: Q?.endVideo })}</div><div class="stage-main mysstory${judged ? ' title' : ''}"><div class="myscap${judged ? ' mysfinalcap' : ''}">${words}</div></div>
    ${hostBar(`<button class="btn btn-ghost" data-act="builder">${TV ? '🏠 Home' : PREVIEW ? 'Close preview' : 'Back to builder'}</button>`)}`; });
  bind();
}

// ------------------------------------------------------------------ private team rooms (assets/teamtalk.js)
/** Is anyone playing with teammates on other phones, and is the quiz call there to carry their talk? */
const mysHasTeams = () => onCall() && mysMode() === 'teams' && mysTeams().some((t) => mysMembers(t.id).filter((p) => !mysBot(p.id)).length > 1);
/** True while those teams are talking it over, which is when the main room should be quiet. */
function mysHuddle() { return !!(G?.quiz?.settings?.mystery && G.phase === 'question' && G.q?.mys && ['questions', 'lock', 'hunch', 'accuse'].includes(question()?.step) && mysHasTeams()); }

// ------------------------------------------------------------------ what the phones are told
function mysState(s) {
  const Q = mysQuiz(); if (!Q) return;
  window.QuizCall?.syncNv?.(); // tells the call page when the teams go private, and when they come back
  const m = mysData(), on = G.phase === 'question' && G.q?.mys ? G.q.mys : null, q = on ? question() : null;
  const known = new Set([...m.met, 'inspector', ...(on && ['hunch', 'accuse', 'reveal'].includes(question()?.step) ? Q.suspects : [])]);
  s.mys = { title: Q.title, met: m.met, people: Object.fromEntries([...known].filter((k) => Q.people[k]).map((k) => [k, { ...Q.people[k], statement: m.said[k] }])), file: m.file, asked: m.asked, used: m.used, allow: m.allow, suspects: Q.suspects };
  if (mysSolo()) s.mys.solo = true;
  mysModeState(s);
  if (G.phase === 'final' && Object.keys(m.picks).length) { s.mys.board = mysStandings().map((p) => ({ pid: p.id, name: p.name, score: p.score })); s.mys.won = m.won; s.mys.people = Q.people; }
  if (!on) return;
  s.mys.step = q.step; s.mys.item = q.id; s.mys.card = on.card;
  if (!MYS_CARDS.includes(q.step)) {
    s.mys.remainingMs = on.until ? Math.max(0, on.until - (G.paused ? G.pausedAt : Date.now())) : 0;
    s.mys.head = q.title || q.text; s.mys.line = mysSay(q.line);
    if (on && s.mys.solo) s.mys.audio = q.audio || '';
    if (q.step === 'questions') s.mys.menu = q.menu;
    else if (q.step === 'lock') s.mys.lock = { kind: q.kind, image: q.image || '', hint: on.hinted ? q.hint : '', open: m.locks[q.id] || {}, wrong: m.wrong[q.id] || {}, ex: q.exhibits || [] }; // the code itself stays here
    else if (q.step === 'hunch') s.mys.hunch = m.hunch;
    else if (q.step === 'accuse') Object.assign(s.mys, { parts: q.parts, picks: m.picks, lockedAt: m.lockedAt });
  } else {
    const c = q.cards?.[on.card] || {};
    s.mys.n = q.cards?.length || 0;
    s.mys.c = { title: c.title || '', text: c.text || '', who: c.who || '', image: c.image || '', video: c.video || '', plan: !!c.plan, portrait: !!c.portrait, ex: c.ex?.k || '' };
    if (s.mys.solo) Object.assign(s.mys.c, { audio: c.audio || '', note: c.note || '' });
    if (q.step === 'reveal') { Object.assign(s.mys.c, { show: c.ex || null, out: c.out || null, struck: c.struck || [], award: c.award || '' }); s.mys.won = m.won; }
  }
}

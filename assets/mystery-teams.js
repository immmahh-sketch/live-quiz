/* Let's Quiz: the murder mystery night, the two ways of playing it live (chosen in the lobby, on the night).
 * ONE TEAM: everyone decides together and the host clicks it in on the big screen; phones only show the content; no
 *   points, a casebook at the end of what the room got right.
 * TEAMS: 2 to 8 teams, picked by the players or dealt at random; each has a leader (the only phone that chooses), a
 *   private talk room (assets/teamtalk.js) and points.
 * Play solo has neither: each player there is a detective team of their own. */

const MYS_ONE = 'p_theteam'; // the whole room, when it plays as one
const MYS_COLOURS = [['Red', '🔴'], ['Blue', '🔵'], ['Green', '🟢'], ['Yellow', '🟡'], ['Purple', '🟣'], ['Orange', '🟠'], ['Brown', '🟤'], ['White', '⚪']];
const mysHosted = () => !!G?.quiz?.settings?.mystery && !WARMUP;
const mysMode = () => (mysHosted() ? mysData().mode || '' : '');
const mysOne = () => mysMode() === 'one';
const mysTeams = () => mysData().teams || [];
const mysBot = (pid) => String(pid).startsWith('p_bot');
const mysMembers = (tid) => players().filter((p) => mysData().seat?.[p.id] === tid).sort((a, b) => a.joinedAt - b.joinedAt);
const mysTeamOf = (pid) => mysTeams().find((t) => t.id === mysData().seat?.[pid]) || null;

/** Whoever chooses and is marked: the room, a team, or (solo) a player. */
function mysUnits() {
  if (mysOne()) return [{ id: MYS_ONE, name: 'Your team', emoji: '🕵️', score: 0, joinedAt: 0 }];
  if (mysMode() === 'teams') return mysTeams().map((t, n) => ({ id: t.id, name: t.name, emoji: t.emoji, score: t.score, joinedAt: n })).filter((u) => mysMembers(u.id).length);
  return players();
}
/** The unit a phone chooses for, or none: nobody's when the host drives, and only a leader's in teams. */
function mysUnitFor(pid) {
  if (mysOne()) return '';
  if (mysMode() === 'teams') { const t = mysTeamOf(pid); return t && t.leader === pid ? t.id : ''; }
  return pid;
}
function mysGive(id, n) {
  if (mysOne()) return;
  if (mysMode() !== 'teams') { if (G.players[id]) G.players[id].score += n; return; }
  const t = mysTeams().find((x) => x.id === id); if (!t) return;
  t.score += n;
  for (const p of mysMembers(id)) p.score = t.score; // what gets saved with the game is the team's score
}

/** A line written for a phone each, said the way tonight is being played. */
const mysSay = (text) => {
  const t = String(text || ''), mode = mysMode();
  if (mode === 'one') return t.replace(/ on your phones?\b/i, ' together').replace(/your captain picks one/i, 'Agree on one');
  return mode === 'teams' ? t.replace(/\bcaptain\b/gi, 'leader') : t;
};

// ------------------------------------------------------------------ seats
/** The team with fewest people in it (real people first, so test bots do not crowd them out). */
function mysSmallest() {
  const size = (t) => { const m = mysMembers(t.id); return m.filter((p) => !mysBot(p.id)).length * 100 + m.length; };
  return mysTeams().slice().sort((a, b) => size(a) - size(b))[0];
}
/** Anyone who needs a seat gets one (everyone when dealing at random; only bots when people pick), and a leader who has
 *  left their team stops being its leader. */
function mysSeatAll(all = false) {
  if (mysMode() !== 'teams') return;
  const m = mysData(); let moved = false;
  for (const p of players().sort((a, b) => mysBot(a.id) - mysBot(b.id) || a.joinedAt - b.joinedAt)) {
    if (mysTeamOf(p.id) || !(all || m.pickBy === 'random' || mysBot(p.id))) continue;
    m.seat[p.id] = mysSmallest().id; moved = true;
  }
  for (const t of mysTeams()) if (t.leader && (m.seat[t.leader] !== t.id || !G.players[t.leader])) { t.leader = ''; moved = true; }
  if (moved) persist();
}
function mysDealAtRandom() {
  const m = mysData(); m.seat = {}; mysTeams().forEach((t) => { t.leader = ''; });
  for (const p of shuffle(players().filter((p) => !mysBot(p.id)))) m.seat[p.id] = mysSmallest().id;
  mysSeatAll(true);
}
function mysMakeTeams(n) {
  const m = mysData(), had = m.teams || [];
  m.teams = MYS_COLOURS.slice(0, n).map(([c, e], i) => had[i] || { id: 't' + (i + 1), name: c + ' team', emoji: e, leader: '', score: 0 });
  m.seat = m.seat || {};
  for (const [pid, tid] of Object.entries(m.seat)) if (!m.teams.some((t) => t.id === tid)) delete m.seat[pid];
}
function mysChoose(what, value) {
  const m = mysData();
  if (what === 'mode') {
    m.mode = value;
    if (value === 'one') G.auto = false; // the host drives
    if (value === 'teams') { m.pickBy = m.pickBy || 'choose'; mysMakeTeams(m.teams?.length || 2); }
  }
  if (what === 'count') { mysMakeTeams(Math.max(2, Math.min(MYS_COLOURS.length, mysTeams().length + value))); if (m.pickBy === 'random') mysDealAtRandom(); }
  if (what === 'by') { m.pickBy = value; if (value === 'random') mysDealAtRandom(); else { m.seat = {}; mysTeams().forEach((t) => { t.leader = ''; }); } }
  if (what === 'shuffle') mysDealAtRandom();
  mysSeatAll(); persist(); broadcastState();
  renderLobby();
}
/** Start: everyone has a seat and every team a leader (the first person in it, if they have not chosen one). */
function mysBegin() {
  if (!mysHosted()) return true;
  if (!mysMode()) { toast('Choose how you are playing first: one team, or teams.', true); return false; }
  if (mysMode() !== 'teams') return true;
  if (!players().length) { toast('Waiting for at least one player.'); return false; }
  mysSeatAll(true);
  for (const t of mysTeams()) { const m = mysMembers(t.id); if (!t.leader && m.length) t.leader = (m.find((p) => !mysBot(p.id) && present.has(p.id)) || m[0]).id; t.score = 0; }
  persist(); return true;
}
/** From a phone: join a team, take the lead, or hand it on. */
function mysTeamMsg({ pid, op, team, to }) {
  if (!mysHosted() || mysMode() !== 'teams' || !G.players[pid]) return;
  const m = mysData(), mine = mysTeamOf(pid);
  if (op === 'join' && mysTeams().some((t) => t.id === team) && (G.phase === 'lobby' ? m.pickBy === 'choose' : !mine)) {
    if (mine && mine.leader === pid) mine.leader = '';
    m.seat[pid] = team;
  } else if (op === 'lead' && mine && (!mine.leader || !present.has(mine.leader) || mysBot(mine.leader))) mine.leader = pid;
  else if (op === 'give' && mine?.leader === pid && m.seat[to] === mine.id) mine.leader = to;
  else return broadcastState();
  mysSeatAll(); persist(); broadcastState();
  if (G.phase === 'lobby') mysLobbyPaint(); else mysRender();
}
/** What the phones are told about the way tonight is being played. */
function mysModeState(s) {
  if (!mysHosted()) return;
  const m = mysData();
  s.mys.hosted = true; s.mys.mode = mysMode();
  if (mysOne()) {
    s.mys.one = MYS_ONE;
    if (G.phase === 'final' && Object.keys(m.picks).length) s.mys.casebook = mysCasebook();
  }
  if (mysMode() === 'teams') {
    mysSeatAll();
    s.mys.pickBy = m.pickBy;
    s.mys.teams = mysTeams().map((t) => ({ id: t.id, name: t.name, emoji: t.emoji, leader: t.leader, score: t.score, members: mysMembers(t.id).map((p) => ({ pid: p.id, name: p.name, on: present.has(p.id) })) }));
  }
}

// ------------------------------------------------------------------ the lobby
function mysLobbyPaint() {
  const el = $('#mysLobby'); if (!el) return;
  mysSeatAll();
  const m = mysData(), mode = mysMode(), all = players().sort((a, b) => a.joinedAt - b.joinedAt);
  const pill = (p, extra = '') => `<span class="pill" style="${present.has(p.id) ? '' : 'opacity:.45'}" ${extra}>${p.emoji ? p.emoji + ' ' : ''}${esc(p.name)}</span>`;
  const card = (k, icon, title, words) => `<button class="mysmode${mode === k ? ' on' : ''}" data-mysc="mode" data-v="${k}"><span>${icon}</span><b>${title}</b><small>${words}</small></button>`;
  let below = '';
  if (mode === 'one') below = `<p class="mysnote">Everyone decides together and you click it in on this screen. Phones are for looking at the evidence, and are optional.</p><div class="mysnames">${all.length ? all.map((p) => pill(p, `data-kick="${p.id}"`)).join('') : '<span class="muted">No phones in yet</span>'}</div>`;
  if (mode === 'teams') {
    const loose = all.filter((p) => !mysTeamOf(p.id));
    below = `<div class="myspick"><span>Teams</span><button class="btn btn-ghost" data-mysc="count" data-v="-1" aria-label="One team fewer">−</button><b>${mysTeams().length}</b><button class="btn btn-ghost" data-mysc="count" data-v="1" aria-label="One team more">+</button>
      <button class="btn btn-ghost${m.pickBy === 'choose' ? ' on' : ''}" data-mysc="by" data-v="choose">Players pick</button><button class="btn btn-ghost${m.pickBy === 'random' ? ' on' : ''}" data-mysc="by" data-v="random">At random</button>${m.pickBy === 'random' ? '<button class="btn btn-ghost" data-mysc="shuffle">🔀 Shuffle</button>' : ''}</div>
      <div class="mysrooms">${mysTeams().map((t) => { const who = mysMembers(t.id); return `<div class="mysroom"><h3>${t.emoji} ${esc(t.name)}</h3>${who.length ? who.map((p) => `<button class="${t.leader === p.id ? 'lead' : ''}" data-mysc="lead" data-v="${p.id}" style="${present.has(p.id) ? '' : 'opacity:.45'}">${t.leader === p.id ? '👑 ' : ''}${esc(p.name)}</button>`).join('') : '<span class="muted small">Nobody yet</span>'}</div>`; }).join('')}</div>
      ${loose.length ? `<p class="mysnote">Still choosing: ${loose.map((p) => esc(p.name)).join(', ')}</p>` : ''}
      <p class="muted small">Each team picks its leader on their phones (or tap a name here). ${onCall() ? 'Private team rooms are on.' : 'For private team rooms, press <b>Launch the quiz call</b>.'}</p>`;
  }
  el.innerHTML = `<h2>How are you playing tonight?</h2><div class="mysmodes">${card('one', '🕵️', 'One team', 'You drive. No points, just what you crack.')}${card('teams', '👥', 'Teams', 'Leaders choose. Private rooms and points.')}</div>${below}`;
  const b = $('#startBtn'); if (b) b.disabled = !mode || (mode === 'teams' && !all.length);
  $$('[data-mysc]', el).forEach((x) => x.onclick = () => {
    const what = x.dataset.mysc;
    if (what === 'lead') { const t = mysTeamOf(x.dataset.v); if (t) { t.leader = x.dataset.v; persist(); broadcastState(); mysLobbyPaint(); } return; }
    mysChoose(what, what === 'count' ? +x.dataset.v : x.dataset.v);
  });
  $$('[data-kick]', el).forEach((x) => { x.style.cursor = 'pointer'; x.title = 'Click to remove this player'; x.onclick = () => kickPlayer(x.dataset.kick); });
}

// ------------------------------------------------------------------ one team: the host clicks in what the room decides
const MYSH = { pick: '', confirm: false, lock: null };
function mysHostClose() { $('#mysHostAns')?.remove(); }
/** A suspect's answer, big, for the whole room. */
function mysHostAnswer(x) {
  const p = mysFace(x.w) || {};
  mysHostClose();
  document.body.insertAdjacentHTML('beforeend', `<div class="mysover host" id="mysHostAns"><div class="mysoverin">${mysMedia({ video: p.video, image: p.img }, 'mysportrait')}<div><small>${mysEsc(x.label)}</small><h2>${mysEsc(p.name)}</h2><p class="myswords">“${mysEsc(x.t)}”</p><div class="mysrow"><button class="btn btn-ghost" data-again>🔊 Again</button><button class="btn btn-primary btn-lg" data-shut>Noted</button></div></div></div></div>`);
  $('#mysHostAns [data-shut]').onclick = () => { mysAudio.pause(); mysHostClose(); };
  $('#mysHostAns [data-again]').onclick = () => mysPlay(x.a);
  mysPlay(x.a);
}
function mysHostQuestions(q, g) {
  const Q = mysQuiz(), m = mysData(), told = m.asked[MYS_ONE] || [], used = m.used[MYS_ONE] || 0, left = Math.max(0, mysAllow(MYS_ONE) - used);
  if (!left) MYSH.pick = '';
  const p = MYSH.pick ? mysFace(MYSH.pick) || {} : null, asked = (k, ex) => told.some((x) => x.w === MYSH.pick && x.k === k && x.ex === ex);
  const list = p ? `<div class="mysaskbox"><div class="mysaskwho">${mysMedia({ image: p.img })}<b>${mysEsc(p.name)}</b><small>${mysEsc(p.role)}</small><button class="btn btn-ghost" data-mysh="back">◀ Someone else</button></div>
      <div class="mysasklist">${mysFollow(q, MYS_ONE, MYSH.pick).map((x) => `<button class="mysopt new" data-mysh="ask" data-v="${mysEsc(x.k)}" ${asked(x.k, '') ? 'disabled' : ''}>${mysEsc(x.label)}</button>`).join('')}${(q.menu || []).map((x) => `<button class="mysopt" data-mysh="ask" data-v="${mysEsc(x.k)}" ${asked(x.k, '') ? 'disabled' : ''}>${mysEsc(x.label)}</button>`).join('')}</div>
      <div class="mysasklist">${m.file.map((e) => `<button class="mysopt alt" data-mysh="show" data-v="${mysEsc(e.k)}" ${asked('', e.k) ? 'disabled' : ''}>📎 <b>${mysEsc(e.k)}</b> ${mysEsc(e.title)}</button>`).join('')}</div></div>`
    : `<div class="mysfaces tap">${Q.suspects.map((k) => { const s = mysFace(k) || {}, fresh = mysFollow(q, MYS_ONE, k).filter((x) => !told.some((t) => t.w === k && t.k === x.k)).length; return `<figure data-mysh="who" data-v="${mysEsc(k)}" class="${left ? '' : 'off'}">${fresh ? `<em class="mysnew">${fresh} new</em>` : ''}${mysMedia({ image: s.img })}<figcaption>${mysEsc(s.name)}</figcaption></figure>`; }).join('')}</div>`;
  const notes = told.length ? `<div class="mystold">${told.map((x, i) => `<button data-mysh="hear" data-v="${i}">🔊 ${mysEsc((mysFace(x.w)?.name || '').split(' ')[0])} · ${mysEsc(x.label)}</button>`).join('')}</div>` : '';
  stage.innerHTML = `<div class="mysbg dim"></div><div class="stage-main mysq mysone"><div class="mysqhead"><h1>${mysEsc(q.text)}</h1>${mysClockHtml(g)}</div>
    <p class="mysnote">${left ? `Agree who to question, and what to ask. <b>${'●'.repeat(left)}</b> ${left} question${left === 1 ? '' : 's'} left` : 'No questions left this round. Talk it over.'}</p>${list}${notes}</div>${mysButtons('End questions ▶')}`;
  mysBind();
}
/** The working lock, built once and carried across redraws. */
function mysHostLockMount(q) {
  const el = $('#mysHostLock'); if (!el) return;
  if (MYSH.lock?.id !== q.id) {
    const box = document.createElement('div'); box.className = 'mz';
    const me = MYSH.lock = { id: q.id, box, typed: '' };
    if (q.kind !== 'code') mysPuzzle(box, mysPuzzleOf(q), me, (guess) => {
      mysApply(MYS_ONE, { guess });
      if (!mysData().locks[q.id]?.[MYS_ONE]) me.no(mysMissed(mysData().near[q.id]?.[MYS_ONE]));
    });
    else LQMaze.lock(box, { seed: [...(G.code + q.id)].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7), onProgress() {}, onDone() { mysApply(MYS_ONE, { solved: true }); } });
  }
  el.appendChild(MYSH.lock.box);
}
/** The lock, the first hunch and the accusation, clicked in by the host. */
function mysHostStep(q, g) {
  const Q = mysQuiz(), m = mysData();
  const head = `<div class="mysqhead"><h1>${mysEsc(q.title || q.text)}</h1>${mysClockHtml(g)}</div>`;
  let body = '', next = 'Carry on ▶', cls = '';
  if (g.step === 'lock') {
    const open = m.locks[q.id]?.[MYS_ONE];
    body = open ? `${open === 'auto' ? '' : '<p class="mysnote">🔓 Cracked it. That is an extra question.</p>'}<div class="mysopened">${(q.exhibits || []).map((e) => `<div><div class="mystag">${mysEsc(mysExLabel(e))}</div><h3>${mysEsc(e.title)}</h3>${mysExhibitHtml(e)}</div>`).join('')}</div>`
      : `<p class="mysnote">${mysEsc(mysSay(q.line))}</p>${g.hinted ? `<p class="myshint">💡 ${mysEsc(q.hint)}</p>` : ''}<div class="mysworking">${q.image ? `<img class="mysobject" src="${mysEsc(q.image)}" alt="">` : ''}<div id="mysHostLock"></div></div>${mysRefsHtml(q)}`;
    cls = ' tight';
    next = open ? 'Carry on ▶' : 'Open it for us 🔓';
  } else if (g.step === 'hunch') {
    const mine = m.hunch[MYS_ONE] || '';
    body = `<p class="mysnote">${mine ? 'Your first hunch is in. You can still change it.' : 'Who do you suspect? Agree on one.'}</p><div class="mysfaces tap">${Q.suspects.map((k) => { const p = mysFace(k) || {}; return `<figure data-mysh="hunch" data-v="${mysEsc(k)}" class="${mine === k ? 'now' : ''}">${mysMedia({ image: p.img })}<figcaption>${mysEsc(p.name)}</figcaption></figure>`; }).join('')}</div>`;
  } else if (g.step === 'study') {
    body = mysStudyHtml(q); next = 'Done reading ▶'; cls = ' tight';
  } else {
    const mine = m.picks[MYS_ONE] || {}, locked = !!m.lockedAt[MYS_ONE], parts = q.parts || [], full = parts.every((x) => mine[x.k]);
    body = `<div class="mysparts">${parts.map((x) => `<div><h3>${mysEsc(x.label)}</h3>${x.options.map((o) => `<button class="mysopt${mine[x.k] === o.k ? ' on' : ''}" ${locked ? 'disabled' : `data-mysh="opt" data-v="${mysEsc(x.k)}|${mysEsc(o.k)}"`}>${mysEsc(o.t)}</button>`).join('')}</div>`).join('')}</div>
      ${locked ? '<p class="mysnote">🔒 Locked in. No changing it now.</p>' : `<button class="btn btn-primary btn-lg mysgo" data-mysh="lockin" ${full ? '' : 'disabled'}>${!full ? 'Answer every question first' : MYSH.confirm ? 'Click again: no changing it' : '🔒 Lock it in'}</button>`}`;
    next = 'To the reveal ▶'; cls = ' tight';
  }
  stage.innerHTML = `<div class="mysbg dim"></div><div class="stage-main mysq mysone${cls}">${head}${body}</div>${mysButtons(next)}`;
  mysHostLockMount(q);
  mysBind();
}
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('[data-mysh]'); if (!b || !G?.q?.mys || !mysOne() || b.disabled || b.classList.contains('off')) return;
  const what = b.dataset.mysh, v = b.dataset.v;
  if (what === 'who') { MYSH.pick = v; return mysRender(); }
  if (what === 'back') { MYSH.pick = ''; return mysRender(); }
  if (what === 'hear') { const x = (mysData().asked[MYS_ONE] || [])[+v]; if (x) mysHostAnswer(x); return; }
  if (what === 'ask' || what === 'show') {
    const had = (mysData().asked[MYS_ONE] || []).length, w = MYSH.pick;
    MYSH.pick = '';
    mysApply(MYS_ONE, what === 'ask' ? { w, k: v } : { w, ex: v });
    const told = mysData().asked[MYS_ONE] || [];
    if (told.length > had) mysHostAnswer(told[told.length - 1]); else mysRender();
    return;
  }
  if (what === 'hunch') return mysApply(MYS_ONE, { hunch: v });
  if (what === 'opt') { const [part, k] = v.split('|'); MYSH.confirm = false; return mysApply(MYS_ONE, { part, v: k }); }
  if (what === 'lockin') { if (!MYSH.confirm) { MYSH.confirm = true; return mysRender(); } MYSH.confirm = false; return mysApply(MYS_ONE, { lock: true }); }
});
/** Next, when the host drives: closes an answer, opens a lock nobody cracked, and checks before skipping the accusation.
 *  True when that was all this press did. */
function mysOneNext() {
  const q = question(), g = G.q?.mys, m = mysData();
  if (!g || !mysOne()) return false;
  if ($('#mysHostAns')) { mysAudio.pause(); mysHostClose(); return true; }
  if (g.step === 'lock' && !m.locks[q.id]?.[MYS_ONE]) { (m.locks[q.id] = m.locks[q.id] || {})[MYS_ONE] = 'auto'; persist(); mysRender(); broadcastState(); return true; }
  if (g.step === 'accuse' && !m.lockedAt[MYS_ONE]) {
    const id = q.id;
    ask('Nothing locked in yet', 'Whatever is chosen so far will be marked.', 'Go to the reveal', 'Go back').then((ok) => { if (ok && question()?.id === id) mysOver(); });
    return true;
  }
  return false;
}

// ------------------------------------------------------------------ what the room achieved (one team, no points)
function mysCasebook() {
  const Q = mysQuiz(), m = mysData(), won = m.won[MYS_ONE] || {};
  const label = { who: 'Named the killer', why: 'Worked out why', when: 'Got the time of death', how: 'Spotted how it was hidden', proof: 'Found what breaks the alibi', hunch: 'First hunch was right' };
  const marks = (Q?.marking || []).map((x) => ({ t: label[x.k] || x.k, ok: !!won[x.k] }));
  if ((Q?.marking || []).some((x) => x.hunch)) marks.push({ t: label.hunch, ok: !!won.hunch });
  const locks = G.quiz.questions.filter((q) => q.type === 'mystery' && q.step === 'lock');
  const cracked = locks.filter((q) => { const at = m.locks[q.id]?.[MYS_ONE]; return at && at !== 'auto'; }).length;
  const main = (Q?.marking || []).length, got = (Q?.marking || []).filter((x) => won[x.k]).length;
  return { title: won.who ? 'Case solved!' : 'The killer walked free', score: `${got} of ${main} right`, marks,
    extra: [['Locks cracked without help', `${cracked} of ${locks.length}`], ['Questions asked', String((m.asked[MYS_ONE] || []).length)], ['Exhibits and papers gathered', String(m.file.length)]] };
}

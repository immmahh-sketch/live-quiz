/* Let's Quiz phones: TEAM TALK, a private voice room for one team, on top of the quiz call.
 *
 * A team's phones (the captain's and the ones let in with its team code) each join a room of their own, named from the
 * game and that team code. It is the same Cloudflare SFU pattern as the quiz call (assets/phonecam.js sends,
 * assets/phonewatch.js receives), sound only: one connection sending this phone's mic, one pulling the teammates',
 * and a presence entry on call-<room> to find each other. The pass is the quiz call's own (s.call).
 * The mic is hold to talk, or tap to leave it on. Offered during a murder mystery's questioning rounds: the quiz
 * screen then asks the call page to mute its callers in the main room (gather assets/call.js, `huddle`). */
window.TeamTalk = (() => {
  'use strict';
  const RTC = LQ.SUPABASE_URL + '/functions/v1/gather-rtc';
  const STUN = [{ urls: 'stun:stun.cloudflare.com:3478' }, { urls: ['stun:stun.l.google.com:19302'] }];
  const S = { state: 'off', error: '', room: '', pass: '', name: '', key: '', supa: null, channel: null, track: null, ice: null,
    push: null, pushId: '', pull: null, pullId: '', pulls: new Map(), people: new Map(), talking: false, latched: false,
    blocked: false, run: 0, queue: Promise.resolve(), retry: null, failures: 0 };
  let onChange = () => {};
  const emit = () => { try { onChange(); } catch (e) { console.warn('team talk', e); } };

  async function api(path, method = 'GET', body) {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 12000);
    let r;
    try { r = await fetch(RTC + path, { method, signal: ctl.signal, body: body ? JSON.stringify(body) : undefined, headers: { 'content-type': 'application/json', apikey: LQ.SUPABASE_KEY, Authorization: 'Bearer ' + LQ.SUPABASE_KEY, 'x-gather-key': S.pass } }); }
    catch (e) { throw new Error(e.name === 'AbortError' ? 'The team room took too long to answer' : 'Could not reach the team room'); }
    finally { clearTimeout(timer); }
    let data = null; try { data = await r.json(); } catch {}
    if (!r.ok || !data || data.errorCode) throw new Error((data && data.errorDescription) || 'Team room error ' + r.status);
    return data;
  }
  const newPc = () => new RTCPeerConnection({ iceServers: STUN.concat(S.ice || []), bundlePolicy: 'max-bundle' });

  // ---------- sending this phone's mic ----------
  async function publish(run) {
    const pc = newPc();
    const id = (await api('/sessions/new', 'POST')).sessionId;
    const tr = pc.addTransceiver(S.track, { direction: 'sendonly' });
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    const res = await api('/sessions/' + id + '/tracks/new', 'POST', { sessionDescription: { type: 'offer', sdp: offer.sdp }, tracks: [{ location: 'local', mid: tr.mid, trackName: 'mic' }] });
    if (run !== S.run) { pc.close(); return; }
    await pc.setRemoteDescription(res.sessionDescription);
    S.push = pc; S.pushId = id;
    pc.onconnectionstatechange = () => { if (pc === S.push && pc.connectionState === 'failed') rejoin(); };
  }

  // ---------- hearing the others ----------
  function silence(p) { if (p?.audio) { p.audio.pause(); p.audio.srcObject = null; p.audio = null; } }
  function play(el) { el.play().then(() => {}, (e) => { if (e?.name === 'NotAllowedError') { S.blocked = true; emit(); } }); }
  function closePull() {
    const pc = S.pull;
    if (pc) { pc.ontrack = null; pc.onconnectionstatechange = null; try { pc.close(); } catch {} }
    S.pull = null; S.pullId = ''; S.pulls.clear();
    for (const p of S.people.values()) silence(p);
  }
  async function ensurePull() {
    if (S.pull) return;
    const pc = newPc();
    pc.ontrack = (e) => {
      const pl = [...S.pulls.values()].find((x) => x.mid === e.transceiver.mid), p = pl && S.people.get(pl.who);
      if (!p) return;
      silence(p);
      const el = new Audio(); el.autoplay = true; el.srcObject = new MediaStream([e.track]); p.audio = el; play(el);
    };
    pc.onconnectionstatechange = () => { if (pc === S.pull && pc.connectionState === 'failed') repull(); };
    S.pullId = (await api('/sessions/new', 'POST')).sessionId;
    S.pull = pc;
  }
  function repull() {
    closePull();
    clearTimeout(S.retry);
    S.retry = setTimeout(sync, Math.min(15000, 500 * 2 ** S.failures++));
  }
  function sync() {
    const run = S.run;
    S.queue = S.queue.then(async () => {
      if (run !== S.run || S.state !== 'on') return;
      const want = new Map([...S.people.values()].filter((p) => p.sessionId).map((p) => [p.sessionId, p]));
      // teammates who have gone: stop Cloudflare sending them
      const gone = [...S.pulls.entries()].filter(([sid]) => !want.has(sid));
      for (const [sid] of gone) S.pulls.delete(sid);
      if (gone.length && S.pullId) await api('/sessions/' + S.pullId + '/tracks/close', 'PUT', { tracks: gone.map(([, pl]) => ({ mid: pl.mid })), force: true }).catch(() => {});
      const missing = [...want.keys()].filter((sid) => !S.pulls.has(sid));
      if (!missing.length) return;
      await ensurePull();
      const res = await api('/sessions/' + S.pullId + '/tracks/new', 'POST', { tracks: missing.map((sid) => ({ location: 'remote', sessionId: sid, trackName: 'mic' })) });
      (res.tracks || []).forEach((t, i) => {
        const sid = t.sessionId || missing[i];
        if (!t.errorCode && t.mid && want.has(sid)) S.pulls.set(sid, { mid: t.mid, who: want.get(sid).id });
      });
      if (res.requiresImmediateRenegotiation && res.sessionDescription) {
        await S.pull.setRemoteDescription(res.sessionDescription);
        const answer = await S.pull.createAnswer();
        await S.pull.setLocalDescription(answer);
        await api('/sessions/' + S.pullId + '/renegotiate', 'PUT', { sessionDescription: { type: 'answer', sdp: answer.sdp } });
      }
      S.failures = 0;
    }).catch((e) => { console.warn('team talk', e?.message); repull(); });
  }

  // ---------- who is in the room ----------
  const announce = () => { if (S.channel) S.channel.track({ name: S.name, sessionId: S.pushId }).catch(() => {}); };
  function onPresence() {
    if (!S.channel) return;
    const seen = new Set();
    for (const [id, metas] of Object.entries(S.channel.presenceState())) {
      if (id === S.key) continue;
      const meta = metas[metas.length - 1] || {};
      seen.add(id);
      let p = S.people.get(id);
      if (!p) { p = { id, name: '', sessionId: '', audio: null }; S.people.set(id, p); }
      const session = typeof meta.sessionId === 'string' ? meta.sessionId : '';
      if (p.sessionId && p.sessionId !== session) silence(p);
      p.name = String(meta.name || 'Teammate').slice(0, 30); p.sessionId = session;
    }
    for (const [id, p] of S.people) if (!seen.has(id)) { silence(p); S.people.delete(id); }
    emit(); sync();
  }
  function join() {
    const ch = S.channel = S.supa.channel('call-' + S.room, { config: { presence: { key: S.key } } });
    ch.on('presence', { event: 'sync' }, onPresence).subscribe((status) => { if (ch === S.channel && status === 'SUBSCRIBED') announce(); });
  }

  function talk(on, latched = false) {
    S.talking = !!on && S.state === 'on'; S.latched = S.talking && latched;
    if (S.track) S.track.enabled = S.talking;
    emit();
  }
  async function rejoin() {
    if (S.state !== 'on') return;
    const o = { room: S.room, pass: S.pass, name: S.name, key: S.key, client: S.supa, mic: S.track?.clone() };
    stop(); start(o);
  }
  /** { room, pass, name, key, client, mic } — mic is a track to copy if this phone already has one (a second request
   *  for the microphone can shut the first one on an iPhone). */
  async function start({ room, pass, name, key, client, mic }) {
    if (S.state === 'joining' || S.state === 'on') return;
    const run = ++S.run;
    Object.assign(S, { room, pass, name: String(name || 'Player').slice(0, 30), key, supa: client || S.supa || LQ.client(), state: 'joining', error: '', failures: 0, blocked: false });
    emit();
    try {
      let track = mic;
      if (!track) track = (await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })).getAudioTracks()[0];
      if (run !== S.run) { track.stop(); return; }
      track.enabled = false; S.track = track;
      try { S.ice = (await api('/ice')).iceServers || []; } catch { S.ice = []; }
      await publish(run);
      if (run !== S.run) return;
      S.state = 'on'; join(); emit();
    } catch (e) {
      if (run !== S.run) return;
      stop();
      S.state = 'error'; S.error = e.name === 'NotAllowedError' ? 'Allow the microphone for letsquiz.uk, then try again.' : e.message; emit();
    }
  }
  function stop() {
    S.run++;
    clearTimeout(S.retry);
    closePull();
    if (S.push) { S.push.onconnectionstatechange = null; try { S.push.close(); } catch {} }
    S.push = null; S.pushId = '';
    if (S.track) S.track.stop();
    S.track = null; S.talking = false; S.latched = false;
    const ch = S.channel; S.channel = null;
    if (ch) { try { ch.untrack(); S.supa.removeChannel(ch); } catch {} }
    S.people.clear();
    S.state = 'off';
    emit();
  }
  function unblock() { S.blocked = false; for (const p of S.people.values()) if (p.audio) play(p.audio); emit(); }

  return {
    start, stop, talk, unblock,
    onChange(fn) { onChange = fn; },
    get state() { return S.state; }, get error() { return S.error; }, get talking() { return S.talking; }, get latched() { return S.latched; }, get blocked() { return S.blocked; },
    get names() { return [...S.people.values()].map((p) => p.name); },
    supported: () => !!(navigator.mediaDevices?.getUserMedia && window.RTCPeerConnection),
  };
})();

// ---------- the panel on the phone ----------
// Drawn outside the game's own area, so a redraw of the screen never takes the button from under a finger.
const TT = { wanted: false, pointer: null, downAt: 0, wasLatched: false, asked: 0 };
/** The team whose room this phone belongs in: its murder mystery team, or (solo-style games) its team code. */
const teamTalkTag = (s) => (s?.mys?.teams ? mysTeam(s.mys)?.id || '' : TM.tag);
function teamTalkStart() {
  const s = P.state; if (!s?.call) return;
  const tag = teamTalkTag(s); if (!tag) return;
  TT.tag = tag;
  if (window.PhoneCam) PhoneCam.setMic(false);
  const own = window.PhoneCam?.stream?.getAudioTracks()[0];
  TeamTalk.start({ room: `lqt-${P.code}-${tag}`.toLowerCase(), pass: s.call.pass, name: teamMe(), key: P.pid + '-' + DEVID.slice(-5), client: sb, mic: own && own.readyState === 'live' ? own.clone() : null });
}
/** Called with every update: offers the team room in a questioning round, to anyone with a teammate on another phone. */
function teamTalkSync(s) {
  if (!window.TeamTalk) return;
  const teams = !!s?.mys?.teams; // a hosted night in teams: also while picking a leader
  const round = !!(s?.mys && (s.phase === 'question' ? ['questions', 'lock', 'hunch', 'accuse'].includes(s.mys.step) : teams && s.phase === 'lobby') && s.call && !P.view && TeamTalk.supported());
  // a phone that reloaded part way through asks for its team again
  if (round && !s.mys.hosted && !TM.tag && Date.now() - TT.asked > 3000) { TT.asked = Date.now(); teamAsk(); }
  const offer = round && (teams ? (mysTeam(s.mys)?.members.length || 0) > 1 : !s.mys.hosted && !!TM.tag && (P.member || TM.members.length > 0));
  if (TeamTalk.state !== 'off' && offer && TT.tag !== teamTalkTag(s)) TeamTalk.stop(); // moved to another team
  if (!offer) { if (TeamTalk.state !== 'off') TeamTalk.stop(); } // `wanted` is kept: the next round joins by itself
  else if (TT.wanted && TeamTalk.state === 'off') teamTalkStart();
  teamTalkDraw(offer);
}
function teamTalkDraw(offer) {
  let el = document.getElementById('teamTalk');
  if (!offer) { el?.remove(); document.body.classList.remove('teamtalk', 'teamtalk-on'); return; }
  if (!el) { el = document.createElement('div'); el.id = 'teamTalk'; el.className = 'ttalk'; document.body.appendChild(el); }
  const st = TeamTalk.state, names = TeamTalk.names;
  document.body.classList.add('teamtalk');
  document.body.classList.toggle('teamtalk-on', st === 'on');
  const key = [st, names.join(), TeamTalk.blocked, TeamTalk.error].join('|');
  if (el.dataset.k !== key) {
    el.dataset.k = key;
    el.innerHTML = st === 'on'
      ? `<div class="tthead"><span>🔒 <b>Team talk</b> · ${names.length ? esc(names.join(', ')) : 'waiting for your team to join'}</span><button type="button" data-tt="leave">Leave</button></div>
         ${TeamTalk.blocked ? '<button type="button" class="ttbtn" data-tt="hear">🔈 Tap to hear your team</button>' : '<button type="button" class="ttbtn" data-ttalk></button>'}`
      : st === 'joining' ? '<div class="tthead"><span>Joining your team…</span></div>'
        : `${st === 'error' ? `<div class="tthead"><span>⚠️ ${esc(TeamTalk.error)}</span></div>` : ''}<button type="button" class="ttbtn join" data-tt="join">👥 Join team talk <small>only your team hears it${P.state?.mys?.teams ? ' · in the same room? one of you is enough' : ''}</small></button>`;
  }
  const b = el.querySelector('[data-ttalk]');
  if (b) { b.classList.toggle('on', TeamTalk.talking); b.textContent = TeamTalk.latched ? '🎙️ Mic on · tap to stop' : TeamTalk.talking ? '🎙️ Talking to your team…' : '🎤 Hold or tap to talk'; }
}
if (window.TeamTalk) {
  TeamTalk.onChange(() => { if (document.getElementById('teamTalk')) teamTalkDraw(true); });
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-tt]'); if (!b) return;
    if (b.dataset.tt === 'join') { TT.wanted = true; teamTalkStart(); }
    if (b.dataset.tt === 'leave') { TT.wanted = false; TeamTalk.stop(); }
    if (b.dataset.tt === 'hear') TeamTalk.unblock();
  });
  // one press opens the mic; letting go shuts it, unless it was a quick tap, which leaves it on until the next one
  const up = (e) => {
    if (e.pointerId !== TT.pointer) return;
    TT.pointer = null;
    if (TT.wasLatched) return;
    if (e.type === 'pointerup' && Date.now() - TT.downAt < 300) TeamTalk.talk(true, true); else TeamTalk.talk(false);
  };
  document.addEventListener('pointerdown', (e) => {
    const b = e.target.closest('[data-ttalk]'); if (!b) return;
    e.preventDefault(); TT.pointer = e.pointerId; TT.downAt = Date.now(); TT.wasLatched = TeamTalk.latched;
    try { b.setPointerCapture(e.pointerId); } catch {}
    TeamTalk.talk(!TT.wasLatched);
  });
  document.addEventListener('pointerup', up);
  document.addEventListener('pointercancel', up);
  document.addEventListener('contextmenu', (e) => { if (e.target.closest('[data-ttalk]')) e.preventDefault(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && TeamTalk.talking) TeamTalk.talk(false); });
}

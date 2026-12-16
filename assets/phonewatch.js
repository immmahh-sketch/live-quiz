// Let's Quiz, one-screen mode: hearing and seeing the room from a phone with no shared screen of its own.
//
// It listens on the same Gather call room this phone's own camera (assets/phonecam.js) already publishes into:
// pulls and plays every other caller's microphone (so a one-screen player actually hears what's said, not just a
// badge saying someone is talking), and pulls and shows video for whoever the host screen says is currently
// speaking (s.speaking, set by its own camera corner, assets/quizcam.js) in a small tile of its own — the same
// "camera in the corner" idea, just the one phone-sized tile. Receive-only: this never sends anything.
//
// The pull itself is the same Cloudflare SFU pattern as quizcam.js and tvcams.js (one receive-only connection,
// tracks asked for by sessionId + trackName, closed with force:true rather than renegotiated away). Simplified
// here because there is no audio level metering to do — the host has already decided who is "speaking".
window.PhoneWatch = (() => {
  'use strict';
  const RTC = LQ.SUPABASE_URL + '/functions/v1/gather-rtc';
  const S = { on: false, test: false, room: '', pass: '', selfKey: '', supa: null, channel: null, people: new Map(), speaking: null, micOpen: false,
    pc: null, sessionId: null, pulls: new Map(), byMid: new Map(), ice: null, retryTimer: null, failures: 0, queue: Promise.resolve() };
  let tile = null, video = null, nameEl = null;

  async function api(path, method = 'GET', body) {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 12000);
    let r;
    try { r = await fetch(RTC + path, { method, signal: ctl.signal, body: body ? JSON.stringify(body) : undefined, headers: { 'content-type': 'application/json', apikey: LQ.SUPABASE_KEY, Authorization: 'Bearer ' + LQ.SUPABASE_KEY, 'x-gather-key': S.pass } }); }
    catch (e) { throw new Error(e.name === 'AbortError' ? 'The call took too long to answer' : 'Could not reach the call'); }
    finally { clearTimeout(timer); }
    let data = null; try { data = await r.json(); } catch {}
    if (!r.ok || !data || data.errorCode) throw new Error((data && data.errorDescription) || 'Call error ' + r.status);
    return data;
  }

  // ---------- the one video tile ----------
  function buildTile() {
    if (tile) return;
    tile = document.createElement('div'); tile.id = 'pwatch'; tile.className = 'pwatch'; tile.setAttribute('aria-hidden', 'true');
    tile.innerHTML = '<video autoplay playsinline muted></video><div class="pwname"></div>';
    video = tile.querySelector('video'); nameEl = tile.querySelector('.pwname');
    document.body.appendChild(tile);
  }
  function removeTile() { tile?.remove(); tile = null; video = null; nameEl = null; }
  function syncTile() { if (typeof window.syncTopBars === 'function') syncTopBars(); }

  // ---------- who to pull: every mic (to actually hear the room), and video only for whoever is speaking ----------
  function wanted() {
    const out = new Map();
    for (const p of S.people.values()) {
      if (!p.sessionId) continue;
      if (p.tracks.includes('mic')) out.set(p.sessionId + '/mic', { key: p.sessionId + '/mic', personId: p.id, sessionId: p.sessionId, trackName: 'mic', media: 'audio' });
      if (p.id === S.speaking && p.tracks.includes('cam')) out.set(p.sessionId + '/cam', { key: p.sessionId + '/cam', personId: p.id, sessionId: p.sessionId, trackName: 'cam', media: 'video' });
    }
    return out;
  }

  async function ensurePc() {
    if (S.pc) return;
    const pc = new RTCPeerConnection({ iceServers: S.ice || [], bundlePolicy: 'max-bundle' });
    pc.ontrack = (e) => { const pl = S.byMid.get(e.transceiver.mid); if (pl) { pl.track = e.track; attach(pl); } };
    pc.onconnectionstatechange = () => { if (pc === S.pc && pc.connectionState === 'failed') rebuild(); };
    S.sessionId = (await api('/sessions/new', 'POST')).sessionId;
    S.pc = pc;
  }
  function resetPc() {
    const pc = S.pc;
    if (pc) { pc.ontrack = null; pc.onconnectionstatechange = null; try { pc.close(); } catch {} }
    S.pc = null; S.sessionId = null; S.pulls.clear(); S.byMid.clear();
    for (const p of S.people.values()) { if (p.audio) { p.audio.pause(); p.audio.srcObject = null; p.audio = null; } }
    if (video) { video.srcObject = null; video.removeAttribute('data-who'); }
    tile?.classList.remove('show');
  }
  function rebuild() {
    if (!S.on) return;
    console.warn('phone watch: rebuilding');
    resetPc();
    const delay = Math.min(15000, 500 * Math.pow(2, S.failures++));
    clearTimeout(S.retryTimer); S.retryTimer = setTimeout(sync, delay);
  }

  function sync() {
    if (!S.on) return;
    S.queue = S.queue.then(async () => {
      if (!S.on) return;
      const want = wanted();
      const gone = [...S.pulls.values()].filter((pl) => !want.has(pl.key));
      if (gone.length) await release(gone);
      const missing = [...want.values()].filter((w) => !S.pulls.has(w.key));
      if (!missing.length) return;
      await ensurePc();
      const res = await api('/sessions/' + S.sessionId + '/tracks/new', 'POST', { tracks: missing.map((w) => ({ location: 'remote', sessionId: w.sessionId, trackName: w.trackName })) });
      (res.tracks || []).forEach((t, i) => {
        const w = missing.find((x) => x.trackName === t.trackName && (!t.sessionId || x.sessionId === t.sessionId)) || missing[i];
        if (!w || t.errorCode || !t.mid) return;
        const pl = Object.assign({}, w, { mid: t.mid, track: null });
        S.pulls.set(w.key, pl); S.byMid.set(t.mid, pl);
      });
      if (res.requiresImmediateRenegotiation && res.sessionDescription) await answerOffer(res.sessionDescription);
      S.failures = 0;
    }).catch((e) => { console.warn('phone watch', e && e.message); rebuild(); });
  }
  async function answerOffer(offer) {
    await S.pc.setRemoteDescription(offer);
    const answer = await S.pc.createAnswer();
    await S.pc.setLocalDescription(answer);
    await api('/sessions/' + S.sessionId + '/renegotiate', 'PUT', { sessionDescription: { type: 'answer', sdp: answer.sdp } });
  }
  // Gone tracks: stop Cloudflare sending them (closing a slot by renegotiation breaks Chrome; see the Gather notes).
  async function release(list) {
    for (const pl of list) {
      S.pulls.delete(pl.key); S.byMid.delete(pl.mid);
      const p = S.people.get(pl.personId);
      if (pl.media === 'audio') { if (p?.audio) { p.audio.pause(); p.audio.srcObject = null; p.audio = null; } }
      else if (video && video.dataset.who === pl.personId) { video.srcObject = null; video.removeAttribute('data-who'); tile?.classList.remove('show'); syncTile(); }
    }
    if (S.sessionId && list.length) await api('/sessions/' + S.sessionId + '/tracks/close', 'PUT', { tracks: list.map((pl) => ({ mid: pl.mid })), force: true }).catch(() => {});
  }
  function attach(pl) {
    const p = S.people.get(pl.personId); if (!p || !pl.track) return;
    if (pl.media === 'audio') {
      if (p.audio) { p.audio.pause(); p.audio.srcObject = null; }
      const el = new Audio(); el.autoplay = true; el.muted = S.micOpen; el.srcObject = new MediaStream([pl.track]); el.play().catch(() => {});
      p.audio = el;
    } else {
      buildTile();
      video.srcObject = new MediaStream([pl.track]); video.dataset.who = pl.personId; video.play().catch(() => {});
      nameEl.textContent = p.name; tile.classList.add('show'); syncTile();
    }
  }

  // ---------- who's on the call ----------
  function onPresence() {
    if (!S.channel) return;
    const st = S.channel.presenceState(); const seen = new Set();
    for (const [id, metas] of Object.entries(st)) {
      const meta = metas[metas.length - 1] || {};
      if (meta.tv === true || id === S.selfKey) continue; // the quiz screen itself, and this phone's own camera
      seen.add(id);
      let p = S.people.get(id);
      if (!p) { p = { id, name: '', sessionId: null, tracks: [], audio: null }; S.people.set(id, p); }
      const session = typeof meta.sessionId === 'string' ? meta.sessionId : null;
      if (p.sessionId && p.sessionId !== session) { if (p.audio) { p.audio.pause(); p.audio.srcObject = null; p.audio = null; } if (video?.dataset.who === id) { video.srcObject = null; video.removeAttribute('data-who'); tile?.classList.remove('show'); syncTile(); } }
      Object.assign(p, { name: String(meta.name || 'Guest').slice(0, 30), sessionId: session, tracks: Array.isArray(meta.tracks) ? meta.tracks.filter((t) => t === 'mic' || t === 'cam') : [] });
    }
    for (const [id, p] of S.people) if (!seen.has(id)) { if (p.audio) { p.audio.pause(); p.audio.srcObject = null; } S.people.delete(id); }
    sync();
  }

  /** The host's camera corner has featured someone new (or nobody): called on every state update. */
  function setSpeaking(id) {
    if (S.test) return; // the test caller below decides its own tile, not the host's real camera corner
    id = id || null;
    if (id === S.speaking) return;
    S.speaking = id;
    sync();
  }

  // ---------- the self-host "🧪 Test one screen" button: no real call to pull from (the bots never join one), so
  // a short beeping chime stands in for "someone else is talking", on the same tile and the same mute switch as a
  // real caller would use — enough to check the audio actually plays, and that holding push-to-talk cuts it off.
  let testTimer = null, testCtx = null, testGain = null;
  function testBeep() {
    if (!testCtx) return;
    const o = testCtx.createOscillator(), g = testCtx.createGain();
    o.type = 'sine'; o.frequency.value = 500 + Math.random() * 200;
    g.gain.value = 0; o.connect(g).connect(testGain);
    const t = testCtx.currentTime;
    g.gain.linearRampToValueAtTime(0.5, t + 0.04); g.gain.setValueAtTime(0.5, t + 0.16); g.gain.linearRampToValueAtTime(0, t + 0.26);
    o.start(t); o.stop(t + 0.3);
  }
  function testCycle() {
    if (!S.on || !S.test) return;
    const talking = !tile.classList.contains('show');
    if (talking) {
      nameEl.textContent = '🔊 Test caller'; tile.classList.add('show'); syncTile();
      const beeps = 2 + Math.floor(Math.random() * 3), every = 1000 + Math.random() * 500;
      for (let i = 0; i < beeps; i++) setTimeout(testBeep, i * every);
      testTimer = setTimeout(testCycle, beeps * every + 600);
    } else {
      tile.classList.remove('show'); syncTile();
      testTimer = setTimeout(testCycle, 3000 + Math.random() * 4000);
    }
  }
  function startTest() {
    buildTile();
    try { testCtx = new (window.AudioContext || window.webkitAudioContext)(); testGain = testCtx.createGain(); testGain.gain.value = S.micOpen ? 0 : 1; testGain.connect(testCtx.destination); }
    catch { testCtx = null; testGain = null; }
    testTimer = setTimeout(testCycle, 1200);
  }
  function stopTest() {
    clearTimeout(testTimer); testTimer = null;
    if (testCtx) try { testCtx.close(); } catch {}
    testCtx = null; testGain = null;
    removeTile();
  }

  async function start({ room, pass, selfKey, test }) {
    if (S.on) return;
    Object.assign(S, { room, pass, selfKey: selfKey || '', failures: 0, test: !!test });
    S.on = true;
    if (S.test) return startTest();
    try { S.ice = (await api('/ice')).iceServers || []; } catch { S.ice = []; }
    if (!S.on) return;
    S.supa = LQ.client();
    S.channel = S.supa.channel('call-' + room);
    S.channel.on('presence', { event: 'sync' }, onPresence).subscribe();
  }
  function stop() {
    if (!S.on) return;
    S.on = false;
    if (S.test) { stopTest(); S.test = false; return; }
    clearTimeout(S.retryTimer);
    resetPc();
    for (const p of S.people.values()) if (p.audio) { p.audio.pause(); p.audio.srcObject = null; }
    S.people.clear(); S.speaking = null;
    if (S.channel) { try { S.supa.removeChannel(S.channel); } catch {} }
    S.channel = null;
    removeTile();
  }
  /** While this phone's own mic is open (push to talk held), everyone else's audio is muted here — so this phone's
   *  mic never picks its own speaker output back up and sends it on to the room as an echo. Call this the instant
   *  the mic opens or closes (not just on the next state update), or the mute would lag behind the press. */
  function setMicOpen(open) {
    open = !!open; if (open === S.micOpen) return;
    S.micOpen = open;
    if (S.test) { if (testGain) testGain.gain.value = open ? 0 : 1; return; }
    for (const p of S.people.values()) if (p.audio) p.audio.muted = open;
  }
  return { start, stop, setSpeaking, setMicOpen, get on() { return S.on; }, get tileShowing() { return !!tile?.classList.contains('show'); },
    get testMuted() { return testGain ? testGain.gain.value === 0 : null; } };
})();

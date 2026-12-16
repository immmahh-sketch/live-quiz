/* Host controls for the Traitors panel (the phone pop-up in the builder, and the host panel window): the buttons that used to sit along the
 * bottom of the host screen once a game is running. Each press is a sealed message to the host screen ({op:'ctl', name}), which does it as if
 * its own button had been pressed. The host screen sends back what the buttons should say (d.bar). The host screen hides its own copies of
 * these buttons while a panel is talking to it (and shows them again if no panel has been heard from for 20 seconds).
 *   LQHostCtl.render(box, d, ask, confirmIt)  - draws the card into box from the host screen's latest report d */
const LQHostCtl = (() => {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function css() {
    if (document.getElementById('hcStyle')) return;
    const s = document.createElement('style'); s.id = 'hcStyle';
    s.textContent = `
      .hc { background: #1d2a2e; color: #f4e9d0; border-radius: 14px; padding: 10px; margin: 0 0 10px; }
      .hc-next { width: 100%; font: 900 1.25rem system-ui, sans-serif; padding: 16px 10px; border-radius: 12px; border: 0; background: #ffd60a; color: #1b1640; cursor: pointer; }
      .hc-next small { display: block; font: 700 .75rem system-ui, sans-serif; opacity: .6; margin-top: 3px; }
      .hc-main { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 8px; }
      .hc-main .hc-btn { font-size: 1.05rem; padding: 15px 8px; }
      .hc-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 8px; }
      .hc-grid .hc-btn { font-size: .85rem; padding: 10px 6px; opacity: .85; }
      .hc-btn { font: 800 .95rem system-ui, sans-serif; padding: 12px 8px; border-radius: 11px; border: 1px solid rgba(244,233,208,.25); background: rgba(244,233,208,.1); color: #f4e9d0; cursor: pointer; }
      .hc-btn.on { background: #8a1c26; border-color: #e8c46a; }
      .hc-btn.end { color: #ff9a9a; } .hc-btn.warn { background: #7a4a00; border-color: #ffd60a; }
      .hc-btn:disabled { opacity: .4; cursor: default; }
      .hc-jump { display: flex; gap: 6px; margin-top: 8px; }
      .hc-jump input { width: 90px; font: inherit; font-size: .95rem; padding: 10px; border-radius: 10px; border: 1px solid rgba(244,233,208,.3); background: rgba(244,233,208,.08); color: #f4e9d0; }
      .hc-jump .hc-btn { flex: 1; }
      .hc-torch-cap { margin: 10px 0 4px; font-size: .78rem; opacity: .7; }
      .hc-torch { position: relative; aspect-ratio: 16 / 9; border-radius: 12px; border: 1px solid rgba(244,233,208,.3); background: repeating-linear-gradient(45deg, rgba(244,233,208,.05) 0 10px, rgba(244,233,208,.1) 10px 20px); cursor: crosshair; touch-action: none; overflow: hidden; }
      .hc-torch-dot { position: absolute; left: 50%; top: 50%; width: 32px; height: 32px; border-radius: 50%; transform: translate(-50%, -50%); background: radial-gradient(circle, rgba(255,230,160,.9), rgba(255,190,80,0) 70%); opacity: .5; pointer-events: none; transition: opacity .15s; }
      .hc-torch-dot.live { opacity: 1; }
      .hc-msg { margin-top: 8px; font-size: .85rem; color: #ffd60a; min-height: 1.1em; }`;
    document.head.appendChild(s);
  }
  let msgT = null, shown = '';
  function render(box, d, ask, confirmIt) {
    if (!box || !d) return; css();
    const b = d.bar || {};
    if (!b.game) { box.innerHTML = ''; box._hc = ''; return; } // the lobby: the host screen keeps its own buttons
    const callOn = b.callState === 'live' || b.callState === 'reconnecting';
    const ui = Array.isArray(b.ui) ? b.ui : ['skip', 'end', 'back', 'music', 'call', 'fs', 'audiofix']; // the buttons this quiz wants (Settings > Host panel)
    const def = {
      skip: { t: '⏭ Skip this question', dis: b.canSkip === false, big: true }, end: { t: '⏹ End the quiz', cls: 'end', big: true },
      back: { t: '◀ Back', dis: !b.canBack }, music: { t: b.music ? '🎵 Music: on' : '🔇 Music: off', on: b.music },
      call: { t: callOn ? '🔴 On the quiz call' : b.callState === 'starting' ? '📞 Joining…' : '📞 Launch the quiz call', on: callOn, dis: b.callOk === false },
      fs: { t: b.fs ? '⛶ Leave full screen' : '⛶ Full screen' }, audiofix: { t: '🎧 Reconnect audio' },
      pause: { t: b.paused ? '▶ Resume' : '⏸ Pause', on: b.paused }, cam: { t: b.cam ? '🎥 Camera: on' : '🎥 Camera: off', on: b.cam, dis: b.camOk === false },
      hurry: { t: '🤖 Hurry the bots up', dis: !b.bots }, addbots: { t: b.botsN ? `🤖 Add 5 more bots (${b.botsN} in)` : '🤖 Add 5 test bots', dis: b.botsMax }, brkplus: { t: '➕ Break: +1 min', dis: !b.brk }, brkminus: { t: '➖ Break: −1 min', dis: !b.brk },
    };
    // A question asked again after Back: while there is still time, let the host switch whether this repeat scores.
    const scoreHtml = (b.canScoreReplay || b.scoreReplayOn) ? `<div class="hc-main"><button class="hc-btn ${b.scoreReplayOn ? 'on' : ''}" type="button" data-c="scorereplay" ${b.canScoreReplay ? '' : 'disabled'}>${b.scoreReplayOn ? '✅ Scoring this repeat' : '🧪 Score this repeat'}</button></div>` : '';
    // Jump straight to a question by number (Question N of Total, same as the big screen), instead of Back/Skip one at a time.
    const jumpHtml = b.canJump ? `<div class="hc-jump"><input type="number" min="1" max="${b.total || 999}" inputmode="numeric" id="hcJumpN" placeholder="Q# of ${b.total || '?'}"><button class="hc-btn sm" type="button" data-jumpgo>⏩ Jump</button></div>` : '';
    // The torch, while it's out: click and drag around this pad to steer it on the big screen yourself.
    const torchHtml = b.canTorch ? `<div class="hc-torch-cap">🔦 Drag to steer the torch</div><div class="hc-torch" id="hcTorch"><div class="hc-torch-dot"></div></div>` : '';
    const btn = (id) => { const d2 = def[id]; return d2 ? `<button class="hc-btn ${d2.on ? 'on' : ''} ${d2.cls || ''}" type="button" data-c="${id}" ${d2.dis ? 'disabled' : ''}>${d2.t}</button>` : ''; };
    // Before the game and after it (only when the quiz has no buttons on the host screen) some buttons make no sense.
    const lobby = b.phase === 'lobby', over = b.phase === 'final', idle = lobby || over;
    const noIdle = ['skip', 'end', 'back', 'pause', 'hurry', 'brkplus', 'brkminus'];
    const shownUi = idle ? ui.filter((id) => !noIdle.includes(id)) : ui;
    const big = shownUi.filter((id) => def[id]?.big).map(btn).join(''), rest = shownUi.filter((id) => def[id] && !def[id].big).map(btn).join('');
    const nextBtn = over ? `<div class="hc-msg" style="font-size:1rem">The quiz is over. The final scores are on the big screen.</div>`
      : lobby ? `<button class="hc-next" type="button" data-c="next" ${b.players ? '' : 'disabled'}>▶ Start the quiz<small>${b.players ? b.players + ' player' + (b.players === 1 ? '' : 's') + ' in the lobby' : 'Waiting for the first player to join'}</small></button>`
      : `<button class="hc-next" type="button" data-c="next">Next ▶${b.primary && !/^next/i.test(b.primary) ? `<small>${esc(b.primary)}</small>` : ''}</button>`;
    // Christmas Day (and any quiz that has its own buttons): extra buttons from the host screen, shown above the usual ones
    const xmb = Array.isArray(b.xm) ? b.xm : [], xbtn = (x) => `<button class="hc-btn ${x.on ? 'on' : ''} ${x.cls || ''}" type="button" data-c="${esc(x.id)}" ${x.dis ? 'disabled' : ''}>${esc(x.t)}</button>`;
    const xmHtml = xmb.length ? `<div class="hc-main">${xmb.filter((x) => x.big).map(xbtn).join('')}</div><div class="hc-grid">${xmb.filter((x) => !x.big).map(xbtn).join('')}</div>` : '';
    const html = `<div class="hc">
      ${nextBtn}
      ${xmHtml}
      ${scoreHtml}
      ${big ? `<div class="hc-main">${big}</div>` : ''}
      ${rest ? `<div class="hc-grid">${rest}</div>` : ''}
      ${jumpHtml}${torchHtml}<div class="hc-msg"></div></div>`;
    const say = (t) => { shown = t; const m = box.querySelector('.hc-msg'); if (m) m.textContent = t; clearTimeout(msgT); msgT = setTimeout(() => { shown = ''; const m2 = box.querySelector('.hc-msg'); if (m2) m2.textContent = ''; }, 6000); };
    if (box._hc === html) { if (d.ctlNote) say(d.ctlNote); return; } // unchanged: leave the buttons alone (a redraw between a touch's down and up would lose the tap)
    const keepJump = box.querySelector('#hcJumpN')?.value || '', jumpHad = document.activeElement?.id === 'hcJumpN';
    box._hc = html; box.innerHTML = html; if (shown) box.querySelector('.hc-msg').textContent = shown;
    const jn = box.querySelector('#hcJumpN'); if (jn) { jn.value = keepJump; if (jumpHad) jn.focus(); }
    if (d.ctlNote) say(d.ctlNote);
    box.querySelectorAll('[data-c]').forEach((el) => el.onclick = async () => {
      const n = el.dataset.c;
      if (n === 'end') { if (!(await confirmIt('End the quiz now?', 'The scores so far will be shown as the final result.', 'End the quiz'))) return; ask({ op: 'ctl', name: 'end' }); say('Ending the quiz…'); return; }
      if (n === 'skip') { if (!(await confirmIt('Skip this question?', 'Nobody scores for it, and the quiz carries straight on to what comes next.', 'Skip it'))) return; ask({ op: 'ctl', name: 'skip' }); return; }
      ask({ op: 'ctl', name: n });
      if (n === 'audiofix') say('Asked the call window to reset the microphone and speakers…');
    });
    const jumpGo = box.querySelector('[data-jumpgo]');
    if (jumpGo) {
      const doJump = async () => {
        const inp = box.querySelector('#hcJumpN'), n = +inp?.value;
        if (!n || n < 1) { say('Type a question number first.'); return; }
        if (!(await confirmIt(`Jump to question ${n}?`, 'Anything in between is left out: nobody scores for it. The one you land on starts fresh.', 'Jump'))) return;
        ask({ op: 'ctl', name: 'jump:' + n });
      };
      jumpGo.onclick = doJump;
      box.querySelector('#hcJumpN').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); doJump(); } };
    }
    const torch = box.querySelector('#hcTorch');
    if (torch) {
      const dot = torch.querySelector('.hc-torch-dot');
      let lastSend = 0;
      const sendAt = (cx, cy) => {
        const r = torch.getBoundingClientRect(), x = Math.max(0, Math.min(1, (cx - r.left) / r.width)), y = Math.max(0, Math.min(1, (cy - r.top) / r.height));
        dot.style.left = (x * 100) + '%'; dot.style.top = (y * 100) + '%'; dot.classList.add('live');
        const now = performance.now(); if (now - lastSend < 60) return; // a position every ~60ms is plenty smooth, and keeps the call quiet
        lastSend = now; ask({ op: 'ctl', name: 'torch:' + x.toFixed(3) + ',' + y.toFixed(3) });
      };
      let dragging = false;
      torch.onpointerdown = (e) => { dragging = true; torch.setPointerCapture(e.pointerId); sendAt(e.clientX, e.clientY); };
      torch.onpointermove = (e) => { if (dragging) sendAt(e.clientX, e.clientY); };
      const stop = () => { dragging = false; dot.classList.remove('live'); }; // letting go hands steering back to the autopilot within a moment
      torch.onpointerup = stop; torch.onpointercancel = stop;
    }
  }
  return { render };
})();

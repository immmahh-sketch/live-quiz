/* Let's Quiz: the murder mystery night, the pieces the big screen and the phones both draw.
 * No story is in this file or in this repository: every word, picture and recording comes from the quiz record. */
const mysEsc = (s) => LQ.esc(String(s == null ? '' : s));

/** A moving picture if there is one (silent, played once), otherwise the still. */
function mysMedia(m, cls = '') {
  if (m?.video) return `<video class="${cls}" src="${mysEsc(m.video)}" ${m.image ? `poster="${mysEsc(m.image)}"` : ''} autoplay muted playsinline></video>`;
  return m?.image ? `<img class="${cls}" src="${mysEsc(m.image)}" alt="">` : '';
}

// A film is seen once. One whose address ends #hold=<seconds> finishes with a seamless stretch from that second on:
// the camera still, the snow or the fire still going. Only that stretch comes round again, until the screen moves on.
document.addEventListener('ended', (e) => {
  const v = e.target, m = v.tagName === 'VIDEO' && /#hold=([\d.]+)/.exec(v.getAttribute('src') || '');
  if (m) { v.currentTime = +m[1]; v.play().catch(() => {}); }
}, true);

/** Draws a screen again without starting its films over: one already showing is carried into the new drawing. */
function mysKeepClips(root, draw) {
  const had = new Map([...root.querySelectorAll('video')].map((v) => [v.getAttribute('src'), v]));
  draw();
  for (const fresh of root.querySelectorAll('video')) {
    const old = had.get(fresh.getAttribute('src'));
    if (!old) continue;
    old.className = fresh.className;
    fresh.replaceWith(old);
    if (!old.ended) old.play().catch(() => {});
  }
}

/** A four-number keypad. `me` keeps what is typed across redraws and gets a clear(words); `tryIt(guess)` takes a
 *  full code. */
function mysPinPad(box, me, tryIt) {
  box.innerHTML = `<div class="mzdials">${'<b></b>'.repeat(4)}</div><p class="mysnote" data-say></p><div class="mzpad" style="grid-template-columns:repeat(3,1fr)">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button class="mzkey" data-n="${n}">${n}</button>`).join('')}<button class="mzkey" data-n="del">⌫</button><button class="mzkey" data-n="0">0</button></div>`;
  const dials = [...box.querySelectorAll('.mzdials b')], say = box.querySelector('[data-say]');
  const show = () => dials.forEach((d, i) => { d.textContent = me.typed[i] ?? ''; });
  me.clear = (words) => { me.typed = ''; me.busy = false; say.textContent = words; show(); };
  box.querySelectorAll('.mzkey').forEach((k) => k.onclick = () => {
    if (me.busy) return;
    if (k.dataset.n === 'del') me.typed = me.typed.slice(0, -1); else { me.typed += k.dataset.n; say.textContent = ''; }
    show();
    if (me.typed.length === 4) { me.busy = true; say.textContent = 'Trying it…'; tryIt(me.typed); }
  });
}
/** What a room playing as one team achieved, on the big screen and the phones. */
function mysCasebookHtml(c) {
  return `<div class="myscase"><h2>${mysEsc(c.title)}</h2><p class="mysscore">${mysEsc(c.score)}</p><ul>${c.marks.map((x) => `<li class="${x.ok ? 'yes' : ''}"><span>${x.ok ? '✔' : '✘'}</span>${mysEsc(x.t)}</li>`).join('')}${c.extra.map(([t, v]) => `<li class="stat"><span>•</span>${mysEsc(t)}<b>${mysEsc(v)}</b></li>`).join('')}</ul></div>`;
}

/** The plan of the house: a picture that comes with the quiz. */
function mysPlanImg(src) { return src ? `<img class="mysplan" src="${mysEsc(src)}" alt="Plan">` : ''; }

/** A heart-rate trace: readings as [["time", beats a minute]], the last one 0 when it stops, drawn on to `end`. */
function mysTraceSvg(points, end) {
  const min = (t) => { const [h, m] = String(t).split('.').map(Number); return h * 60 + (m || 0); };
  const t0 = min(points[0][0]), t1 = Math.max(min(end || points[points.length - 1][0]), t0 + 1);
  const x = (t) => 40 + ((min(t) - t0) / (t1 - t0)) * 520, y = (v) => 190 - (Math.min(v, 100) / 100) * 160;
  // two times close together are pushed apart: the earlier one ends at its point, the later one starts at it
  const near = (i, j) => !!points[j] && Math.abs(x(points[j][0]) - x(points[i][0])) < 70;
  const label = (i, t) => { const [anchor, dx] = near(i, i + 1) ? ['end', 10] : near(i, i - 1) ? ['start', -10] : ['middle', 0]; return `<text class="t" x="${(x(t) + dx).toFixed(1)}" y="214" text-anchor="${anchor}">${mysEsc(t)}</text>`; };
  const line = points.map(([t, v]) => `${x(t).toFixed(1)},${y(v).toFixed(1)}`).join(' ') + ` 560,${y(points[points.length - 1][1]).toFixed(1)}`;
  return `<svg class="mystrace" viewBox="0 0 600 220" role="img" aria-label="Heart rate trace"><path d="M40 30V190H560" fill="none" stroke="#3b465c" stroke-width="2"/><polyline points="${line}" fill="none" stroke="#ff6a5c" stroke-width="4" stroke-linejoin="round"/>${points.map(([t, v], i) => `<circle cx="${x(t).toFixed(1)}" cy="${y(v).toFixed(1)}" r="6" fill="#ff6a5c"/><text x="${x(t).toFixed(1)}" y="${(y(v) - 13).toFixed(1)}" text-anchor="middle">${v ? mysEsc(v) : 'stops'}</text>${label(i, t)}`).join('')}</svg>`;
}

/** A piece of evidence is a lettered exhibit unless it names itself (a numbered paper). */
const mysExLabel = (ex) => ex?.label || `Exhibit ${ex?.k ?? ''}`;

/** A paper to read. d: { style: 'letter'|'card'|'note'|'news'|'list'|'ledger'|'form'|'ticket'|'email'|'diary' (plus ' hand'),
 *  head, meta [[name, value]], body [paragraph], rows [[cell]], mails [{from, at, text}], sign } */
function mysPaperHtml(d) {
  if (!d) return '';
  const head = d.head ? `<header>${mysEsc(d.head)}</header>` : '';
  const meta = d.meta ? `<dl>${d.meta.map(([a, b]) => `<dt>${mysEsc(a)}</dt><dd>${mysEsc(b)}</dd>`).join('')}</dl>` : '';
  const body = (d.body || []).map((p) => `<p>${mysEsc(p)}</p>`).join('');
  const rows = d.rows ? `<table>${d.rows.map((r) => `<tr>${r.map((c) => `<td>${mysEsc(c)}</td>`).join('')}</tr>`).join('')}</table>` : '';
  const mails = (d.mails || []).map((m) => `<section><b>${mysEsc(m.from)}</b><small>${mysEsc(m.at)}</small><p>${mysEsc(m.text)}</p></section>`).join('');
  const sign = d.sign ? `<footer>${mysEsc(d.sign)}</footer>` : '';
  return `<article class="myspaper ${mysEsc(d.style || 'letter')}">${head}${meta}${body}${rows}${mails}${sign}</article>`;
}

/** A puzzle, built once and carried across redraws so work in hand is not lost. P: { kind, len, items [{k, t}] (already
 *  shuffled), right [{k, t}], n }. tryIt(guess) gets a finished answer; me.no(words) says it was not right. */
function mysPuzzle(box, P, me, tryIt) {
  if (P.kind === 'pin') { mysPinPad(box, me, tryIt); me.no = (words) => me.clear(words); return; }
  const send = (guess) => { me.busy = true; say.textContent = 'Trying it…'; tryIt(guess); };
  let say;
  me.no = (words) => { me.busy = false; say.textContent = words; };
  if (P.kind === 'word') {
    let typed = '';
    box.innerHTML = `<div class="mysword" data-word></div><p class="mysnote" data-say></p><div class="mysqwerty">${['QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM'].map((r) => `<div>${[...r].map((c) => `<button type="button" data-c="${c}">${c}</button>`).join('')}</div>`).join('')}<div><button type="button" class="wide" data-c="del">⌫ Rub out</button><button type="button" class="wide go" data-c="go">Enter</button></div></div>`;
    say = box.querySelector('[data-say]');
    const word = box.querySelector('[data-word]'), show = () => { word.textContent = typed || '…'; };
    me.no = (words) => { me.busy = false; typed = ''; show(); say.textContent = words; }; // start the next try clean
    box.querySelectorAll('[data-c]').forEach((k) => k.onclick = () => {
      if (me.busy) return;
      const c = k.dataset.c;
      if (c === 'go') { if (typed) send(typed); return; }
      if (c === 'del') typed = typed.slice(0, -1); else if (typed.length < 20) typed += c;
      say.textContent = ''; show();
    });
    return show();
  }
  if (P.kind === 'order') {
    const list = P.items.slice();
    box.innerHTML = '<ol class="mysorder" data-list></ol><p class="mysnote" data-say></p><button type="button" class="btn btn-primary btn-lg btn-block" data-go>Check the order</button>';
    say = box.querySelector('[data-say]');
    const ol = box.querySelector('[data-list]');
    const show = () => { ol.innerHTML = list.map((x, i) => `<li><span>${mysEsc(x.t)}</span><button type="button" data-move="${i},-1" aria-label="Move up" ${i ? '' : 'disabled'}>▲</button><button type="button" data-move="${i},1" aria-label="Move down" ${i < list.length - 1 ? '' : 'disabled'}>▼</button></li>`).join(''); };
    ol.onclick = (e) => {
      const b = e.target.closest('[data-move]'); if (!b || me.busy) return;
      const [i, d] = b.dataset.move.split(',').map(Number); [list[i], list[i + d]] = [list[i + d], list[i]];
      say.textContent = ''; show();
    };
    box.querySelector('[data-go]').onclick = () => { if (!me.busy) send(list.map((x) => x.k)); };
    return show();
  }
  if (P.kind === 'pick') {
    const on = new Set();
    box.innerHTML = `<div class="myspicks">${P.items.map((x) => `<button type="button" class="mysopt" data-p="${mysEsc(x.k)}">${mysEsc(x.t)}</button>`).join('')}</div><p class="mysnote" data-say></p><button type="button" class="btn btn-primary btn-lg btn-block" data-go></button>`;
    say = box.querySelector('[data-say]');
    const go = box.querySelector('[data-go]'), show = () => { go.disabled = on.size !== P.n; go.textContent = on.size === P.n ? 'Check these' : `Choose ${P.n} (${on.size} so far)`; };
    box.querySelectorAll('[data-p]').forEach((b) => b.onclick = () => {
      if (me.busy) return;
      if (on.has(b.dataset.p)) on.delete(b.dataset.p); else if (on.size < P.n) on.add(b.dataset.p);
      b.classList.toggle('on', on.has(b.dataset.p)); say.textContent = ''; show();
    });
    go.onclick = () => { if (!me.busy && on.size === P.n) send([...on]); };
    return show();
  }
  if (P.kind === 'match') {
    box.innerHTML = `<div class="mysmatch">${P.items.map((x) => `<label><span>${mysEsc(x.t)}</span><select data-m="${mysEsc(x.k)}"><option value="">Whose?</option>${P.right.map((r) => `<option value="${mysEsc(r.k)}">${mysEsc(r.t)}</option>`).join('')}</select></label>`).join('')}</div><p class="mysnote" data-say></p><button type="button" class="btn btn-primary btn-lg btn-block" data-go>Check the matches</button>`;
    say = box.querySelector('[data-say]');
    const sels = [...box.querySelectorAll('[data-m]')], go = box.querySelector('[data-go]'), show = () => { go.disabled = sels.some((s) => !s.value); };
    sels.forEach((s) => s.onchange = () => { say.textContent = ''; show(); });
    go.onclick = () => { if (!me.busy) send(Object.fromEntries(sels.map((s) => [s.dataset.m, s.value]))); };
    show();
  }
}
/** The same puzzle to look at, for people helping whoever works it. */
function mysPuzzleLook(P) {
  if (P.kind === 'order' || P.kind === 'pick') return `<ul class="myslook">${P.items.map((x) => `<li>${mysEsc(x.t)}</li>`).join('')}</ul>`;
  if (P.kind === 'match') return `<ul class="myslook">${P.items.map((x) => `<li>${mysEsc(x.t)}</li>`).join('')}</ul><p class="mysnote">${P.right.map((r) => mysEsc(r.t)).join(' · ')}</p>`;
  return '';
}
/** What to say after a wrong try. */
const mysMissed = (near) => (near ? `Not yet: ${near[0]} of ${near[1]} in the right place.` : 'Not that one. Try again.');

/** One exhibit, drawn in full. `ex` is { k, title, kind, text } and, by kind: image; chat, chatName, members; doc (a
 *  paper); or for a 'set' any of video, pics [{src, cap}], trace (with traceEnd) and rows [[left, right]]. */
function mysExhibitHtml(ex) {
  if (!ex) return '';
  if (ex.kind === 'doc') return mysPaperHtml(ex.doc);
  if (ex.kind === 'set') {
    const film = ex.video ? `<div class="mysfilm">${mysMedia({ video: ex.video })}<button class="btn btn-ghost" data-mysagain>▶ Watch it again</button></div>` : '';
    const pics = (ex.pics || []).map((x) => `<figure><img src="${mysEsc(x.src)}" alt="">${x.cap ? `<figcaption>${mysEsc(x.cap)}</figcaption>` : ''}</figure>`).join('');
    const media = film || pics ? `<div class="mypics n${(ex.pics || []).length + (ex.video ? 1 : 0)}">${film}${pics}</div>` : '';
    const trace = ex.trace ? mysTraceSvg(ex.trace, ex.traceEnd) : '';
    const rows = ex.rows ? `<table class="mysrows">${ex.rows.map(([a, b]) => `<tr><th>${mysEsc(a)}</th><td>${mysEsc(b)}</td></tr>`).join('')}</table>` : '';
    return `<div class="mysdoc mysset${ex.trace || ex.rows ? ' busy' : ''}">${media}${trace}${rows}<p>${mysEsc(ex.text)}</p></div>`;
  }
  if (ex.kind === 'chat') {
    return `<div class="myschat"><div class="myschathead">🕯 ${mysEsc(ex.chatName || 'Group chat')} <span>${mysEsc(ex.members || '')}</span></div>${(ex.chat || []).map((m) => `<div class="mysmsg"><b>${mysEsc(m.who)}</b>${m.voice ? `<div class="mysvoice">▶ <i></i><span>${mysEsc(m.voice)}</span></div><div class="mysquote">“${mysEsc(m.quote)}”</div>` : `<div>${mysEsc(m.text)}</div>`}<small>${mysEsc(m.at)}</small></div>`).join('')}</div>`;
  }
  if (ex.kind === 'plan') return `<div class="mysdoc">${mysPlanImg(ex.image)}</div>`;
  if (ex.kind === 'note') return `<div class="mysdoc note">${ex.image ? `<img src="${mysEsc(ex.image)}" alt="">` : ''}<p>${mysEsc(ex.text)}</p></div>`;
  return `<div class="mysdoc">${mysMedia(ex)}<p>${mysEsc(ex.text)}</p></div>`;
}

// tap a picture in the evidence to look closely; tap again to put it down
document.addEventListener('click', (e) => {
  const again = e.target.closest?.('[data-mysagain]');
  if (again) { const v = again.parentElement.querySelector('video'); if (v) { v.currentTime = 0; v.play().catch(() => {}); } return; }
  const zoom = e.target.closest?.('.myszoom');
  if (zoom) return zoom.remove();
  const pic = e.target.closest?.('.mysdoc img, img.mysplan');
  if (pic) document.body.insertAdjacentHTML('beforeend', `<div class="myszoom"><img src="${mysEsc(pic.getAttribute('src'))}" alt=""><span>Tap to close</span></div>`);
});

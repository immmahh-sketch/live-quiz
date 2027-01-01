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

/** The plan of the house: a picture that comes with the quiz. */
function mysPlanImg(src) { return src ? `<img class="mysplan" src="${mysEsc(src)}" alt="Plan">` : ''; }

/** One exhibit, drawn in full. `ex` is { k, title, kind, image, text, chat, chatName, members }. */
function mysExhibitHtml(ex) {
  if (!ex) return '';
  if (ex.kind === 'chat') {
    return `<div class="myschat"><div class="myschathead">🕯 ${mysEsc(ex.chatName || 'Group chat')} <span>${mysEsc(ex.members || '')}</span></div>${(ex.chat || []).map((m) => `<div class="mysmsg"><b>${mysEsc(m.who)}</b>${m.voice ? `<div class="mysvoice">▶ <i></i><span>${mysEsc(m.voice)}</span></div><div class="mysquote">“${mysEsc(m.quote)}”</div>` : `<div>${mysEsc(m.text)}</div>`}<small>${mysEsc(m.at)}</small></div>`).join('')}</div>`;
  }
  if (ex.kind === 'plan') return `<div class="mysdoc">${mysPlanImg(ex.image)}</div>`;
  if (ex.kind === 'note') return `<div class="mysdoc note">${ex.image ? `<img src="${mysEsc(ex.image)}" alt="">` : ''}<p>${mysEsc(ex.text)}</p></div>`;
  return `<div class="mysdoc">${mysMedia(ex)}<p>${mysEsc(ex.text)}</p></div>`;
}

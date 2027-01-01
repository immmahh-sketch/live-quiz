/* Let's Quiz: the murder mystery night, the pieces the big screen and the phones both draw.
 * No story is in this file or in this repository: every word, picture and recording comes from the quiz record. */
const mysEsc = (s) => LQ.esc(String(s == null ? '' : s));

/** A moving picture if there is one (silent, looping), otherwise the still. */
function mysMedia(m, cls = '') {
  if (m?.video) return `<video class="${cls}" src="${mysEsc(m.video)}" ${m.image ? `poster="${mysEsc(m.image)}"` : ''} autoplay muted loop playsinline></video>`;
  return m?.image ? `<img class="${cls}" src="${mysEsc(m.image)}" alt="">` : '';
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

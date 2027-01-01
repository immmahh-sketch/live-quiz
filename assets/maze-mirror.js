/* Let's Quiz: a live copy of a Crystal Maze game, so a team can watch the player in the cell (big screen and their
 * phones). The player's phone packs what is on screen into a small tree (canvases as small pictures); the watcher
 * rebuilds it from a fixed list of tags, classes and styles, so nothing a phone sends can run on the host screen. */
const MZM = (() => {
  const TAGS = new Set(['div', 'span', 'b', 'i', 'p', 'button', 'small', 'svg', 'path']);
  const SIZED = /\b(mzboard|mztube|mzpipewrap|mzpipes|mzgrid|mzgauge|mzpad|mzlog|mzbig|mzsimon|mzbridge)\b/; // keep the player's sizes
  const PROPS = /^\s*(width|height|left|top|bottom|right|transform|grid-template-columns|opacity)\s*:\s*[-\w.%(), ]+$/i;
  const small = document.createElement('canvas'); small.width = 210; small.height = 280;

  function pack(n) {
    if (n.nodeType === 3) return n.nodeValue.slice(0, 300);
    if (n.nodeType !== 1) return null;
    const tag = n.tagName.toLowerCase(), cls = n.getAttribute('class') || '';
    let style = n.getAttribute('style') || '';
    if (SIZED.test(cls)) style += `;width:${n.offsetWidth}px;height:${n.offsetHeight}px`;
    if (tag === 'canvas') {
      try { small.getContext('2d').drawImage(n, 0, 0, 210, 280); } catch { return null; }
      return { t: 'img', c: cls, s: style, src: small.toDataURL('image/jpeg', 0.45) };
    }
    if (!TAGS.has(tag)) return null;
    const o = { t: tag, k: [...n.childNodes].map(pack).filter((x) => x !== null && x !== '') };
    if (cls) o.c = cls;
    if (style) o.s = style;
    if (tag === 'svg') o.v = n.getAttribute('viewBox');
    if (tag === 'path') o.d = n.getAttribute('d');
    if (n.disabled) o.x = 1;
    return o;
  }

  const safeStyle = (s) => String(s || '').split(';').filter((d) => PROPS.test(d) && !/url|expression/i.test(d)).join(';');
  function build(o, left, inSvg) {
    if (--left.n < 0) return null;
    if (typeof o === 'string') return document.createTextNode(o.slice(0, 300));
    if (!o || typeof o !== 'object') return null;
    if (o.t === 'img') {
      if (!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(o.src || '')) return null;
      const img = new Image(); img.src = o.src; img.alt = '';
      if (/^[\w\s-]*$/.test(o.c || '')) img.className = o.c || '';
      img.style.cssText = safeStyle(o.s);
      return img;
    }
    if (!TAGS.has(o.t)) return null;
    const svg = inSvg || o.t === 'svg';
    const el = svg ? document.createElementNS('http://www.w3.org/2000/svg', o.t) : document.createElement(o.t);
    if (o.c && /^[\w\s-]*$/.test(o.c)) el.setAttribute('class', o.c);
    if (o.s) el.style.cssText = safeStyle(o.s);
    if (o.t === 'svg' && /^[\d .-]+$/.test(o.v || '')) el.setAttribute('viewBox', o.v);
    if (o.t === 'path' && /^[MmQqHhVvLlCcZz\d .,-]+$/.test(o.d || '')) el.setAttribute('d', o.d);
    if (o.x && !svg) el.setAttribute('disabled', '');
    for (const k of Array.isArray(o.k) ? o.k : []) { const c = build(k, left, svg); if (c) el.appendChild(c); }
    return el;
  }

  /** What the player's game looks like right now. */
  const shot = (node) => ({ w: node.clientWidth, k: [...node.childNodes].map(pack).filter((x) => x !== null && x !== '') });

  /** A window onto someone else's game, scaled to fit. box keeps its size from CSS. */
  function screen(box) {
    box.classList.add('mzmbox');
    const game = document.createElement('div'); game.className = 'mzgame mzmirror';
    const pings = document.createElement('div'); pings.className = 'mzpings';
    box.replaceChildren(game, pings);
    const fit = () => {
      const w = game.offsetWidth, h = game.offsetHeight, bw = box.clientWidth, bh = box.clientHeight;
      if (!w || !h || !bw || !bh) return;
      const s = Math.min(bw / w, bh / h), x = (bw - w * s) / 2;
      for (const el of [game, pings]) { el.style.width = w + 'px'; el.style.transform = `translateX(${x}px) scale(${s})`; }
      pings.style.height = h + 'px';
    };
    return {
      box, game, fit,
      show(frame) {
        if (!frame || !Array.isArray(frame.k)) return;
        const left = { n: 900 }, frag = document.createDocumentFragment();
        for (const o of frame.k) { const c = build(o, left, false); if (c) frag.appendChild(c); }
        game.style.width = Math.max(200, Math.min(520, +frame.w || 360)) + 'px';
        game.replaceChildren(frag); fit();
      },
    };
  }

  /** A finger pointing at a spot: x and y are fractions of the game's box. */
  function ping(layer, x, y, colour) {
    if (!layer) return;
    const d = document.createElement('i'); d.className = 'mzping';
    d.style.left = Math.max(0, Math.min(1, +x || 0)) * 100 + '%'; d.style.top = Math.max(0, Math.min(1, +y || 0)) * 100 + '%';
    if (/^#[0-9a-f]{6}$/i.test(colour || '')) d.style.borderColor = colour;
    layer.appendChild(d); setTimeout(() => d.remove(), 1200);
  }
  return { shot, screen, ping };
})();

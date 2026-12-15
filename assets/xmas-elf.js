/* Let's Quiz: CHRISTMAS DAY, the elf, shared by the host screen and the phones (December 2026).
 * He is an "elf on the shelf": red felt jacket, white collar and cuffs, black belt, a floppy red hat with a bobble, rosy cheeks, big eyes. He is drawn in SVG so he can move
 * (legs running, arms waving) and change his face: xmElfHtml('run' | 'wave' | 'peek' | 'cheeky' | 'sad' | 'shock'). Each pose has its own expression.
 * XMELF.poses can still hold drawn pictures (assets/xmas-elf/<pose><n>.png) which then take over from the SVG. */
// The elf as pictures (made with Gemini, 15 Dec 2026): each pose is one or two frames that take turns; the SVG below is the fallback for a pose with none.
const XMELF = { ver: '1', poses: { run: ['assets/xmas-elf/run1.png', 'assets/xmas-elf/run2.png'], wave: ['assets/xmas-elf/wave1.png', 'assets/xmas-elf/wave2.png'], peek: ['assets/xmas-elf/peek.png'], cheeky: ['assets/xmas-elf/cheeky.png'], sad: ['assets/xmas-elf/sad.png'], shock: ['assets/xmas-elf/shock.png'] } };
(function () {
  const RED = '#d6282f', RED2 = '#a51b22', WH = '#fffaf0', SKIN = '#ffd9b8', SKIN2 = '#f1b88e', BLK = '#2b2425', GOLD = '#f2c14e', CHEEK = '#ff8f8f';
  // arms and legs are drawn pointing straight down from their joint; the angle swings them. brows: up | flat | sad | cheeky. mouth: smile | grin | open | frown | smirk | oh.
  const POSES = {
    run: { mouth: 'open', brows: 'up', look: 4, lean: 7, armL: 40, armR: -40, legL: -32, legR: 32, anim: 'run' },
    wave: { mouth: 'grin', brows: 'up', look: 0, lean: 0, armL: 8, armR: -150, legL: 3, legR: -3, anim: 'wave' },
    peek: { mouth: 'smirk', brows: 'cheeky', look: -3, lean: 0, armL: 160, armR: -160, legL: 0, legR: 0, anim: 'peek' },
    cheeky: { mouth: 'smirk', brows: 'cheeky', look: 3, lean: -4, armL: 8, armR: -128, legL: 3, legR: -3, wink: true, anim: 'cheeky', shush: true },
    sad: { mouth: 'frown', brows: 'sad', look: 0, lean: 5, armL: 10, armR: -10, legL: 2, legR: -2, tear: true, anim: 'sad' },
    shock: { mouth: 'oh', brows: 'up', look: 0, lean: 0, armL: 120, armR: -120, legL: 6, legR: -6, anim: 'shock' },
  };
  const mouth = (m) => ({
    smile: `<path d="M86 120 Q100 134 114 120" fill="none" stroke="${BLK}" stroke-width="3.2" stroke-linecap="round"/>`,
    grin: `<path d="M84 117 Q100 140 116 117 Z" fill="#7b1f24" stroke="${BLK}" stroke-width="2.6" stroke-linejoin="round"/><path d="M90 126 Q100 133 110 126 Q100 130 90 126Z" fill="#ff7d86"/><path d="M88 118.5 H112" stroke="${WH}" stroke-width="4" stroke-linecap="round"/>`,
    open: `<ellipse cx="100" cy="124" rx="10" ry="9" fill="#7b1f24" stroke="${BLK}" stroke-width="2.6"/><ellipse cx="100" cy="129" rx="6" ry="3.6" fill="#ff7d86"/>`,
    frown: `<path d="M87 129 Q100 116 113 129" fill="none" stroke="${BLK}" stroke-width="3.2" stroke-linecap="round"/>`,
    smirk: `<path d="M88 124 Q103 133 116 117" fill="none" stroke="${BLK}" stroke-width="3.2" stroke-linecap="round"/>`,
    oh: `<ellipse cx="100" cy="126" rx="6.5" ry="8.5" fill="#7b1f24" stroke="${BLK}" stroke-width="2.6"/>`,
  }[m] || '');
  const brows = (b) => ({
    up: `<path d="M74 72 Q84 64 94 71" fill="none" stroke="#7a4a2a" stroke-width="3.6" stroke-linecap="round"/><path d="M106 71 Q116 64 126 72" fill="none" stroke="#7a4a2a" stroke-width="3.6" stroke-linecap="round"/>`,
    sad: `<path d="M74 78 L94 70" stroke="#7a4a2a" stroke-width="3.6" stroke-linecap="round"/><path d="M106 70 L126 78" stroke="#7a4a2a" stroke-width="3.6" stroke-linecap="round"/>`,
    cheeky: `<path d="M74 77 Q84 74 94 77" fill="none" stroke="#7a4a2a" stroke-width="3.6" stroke-linecap="round"/><path d="M106 66 Q116 58 127 66" fill="none" stroke="#7a4a2a" stroke-width="3.6" stroke-linecap="round"/>`,
  }[b] || '');
  const eye = (cx, look, wink) => wink ? `<path d="M${cx - 9} 92 Q${cx} 100 ${cx + 9} 92" fill="none" stroke="${BLK}" stroke-width="3.4" stroke-linecap="round"/>`
    : `<g class="elf-eye"><ellipse cx="${cx}" cy="92" rx="10" ry="12" fill="#fff" stroke="${BLK}" stroke-width="2"/><circle cx="${cx + look}" cy="94" r="6" fill="#3a2a22"/><circle cx="${cx + look + 2}" cy="91" r="2.2" fill="#fff"/></g>`;
  const arm = (side, ang) => {
    const x = side === 'l' ? 72 : 128;
    return `<g class="elf-arm ${side}" style="transform-origin:${x}px 156px;transform:rotate(${ang}deg)"><rect x="${x - 8}" y="150" width="16" height="36" rx="8" fill="${RED}" stroke="${RED2}" stroke-width="2"/><rect x="${x - 9}" y="178" width="18" height="10" rx="5" fill="${WH}" stroke="#e5dcc8" stroke-width="1.5"/><circle cx="${x}" cy="196" r="8.5" fill="${SKIN}" stroke="${SKIN2}" stroke-width="2"/></g>`;
  };
  const leg = (side, ang) => {
    const x = side === 'l' ? 88 : 112;
    return `<g class="elf-leg ${side}" style="transform-origin:${x}px 206px;transform:rotate(${ang}deg)"><rect x="${x - 10}" y="204" width="20" height="36" rx="7" fill="${RED}" stroke="${RED2}" stroke-width="2"/><rect x="${x - 11}" y="232" width="22" height="9" rx="4" fill="${WH}" stroke="#e5dcc8" stroke-width="1.5"/><path d="M${x - 12} 241 H${x + 10} Q${x + 24} 241 ${x + 22} 252 Q${x + 6} 250 ${x - 12} 252Z" fill="${BLK}"/></g>`;
  };
  XMELF.svg = (name) => {
    const P = POSES[name] || POSES.wave;
    return `<svg class="xmelfsvg a-${P.anim}" viewBox="0 0 200 262" aria-hidden="true" overflow="visible">
      <ellipse cx="100" cy="256" rx="46" ry="6" fill="rgba(0,0,0,.28)"/>
      <g class="elf-all" style="transform-origin:100px 250px;transform:rotate(${P.lean}deg)">
        <g class="elf-legs">${leg('l', P.legL)}${leg('r', P.legR)}</g>
        ${arm('l', P.armL)}
        <g class="elf-torso"><path d="M68 150 Q100 140 132 150 L138 206 Q100 214 62 206Z" fill="${RED}" stroke="${RED2}" stroke-width="2.4" stroke-linejoin="round"/>
          <path d="M62 206 Q100 216 138 206 L137 198 Q100 207 63 198Z" fill="${WH}" stroke="#e5dcc8" stroke-width="1.5"/>
          <rect x="63" y="172" width="74" height="10" fill="${BLK}"/><rect x="92" y="170" width="16" height="14" rx="2.5" fill="${GOLD}" stroke="#b78d1e" stroke-width="2"/><rect x="96" y="174" width="8" height="6" rx="1.5" fill="${BLK}"/>
          <path d="M100 148 V170" stroke="${WH}" stroke-width="5" stroke-linecap="round"/><circle cx="100" cy="158" r="2.8" fill="${GOLD}"/><circle cx="100" cy="164" r="2.8" fill="${GOLD}"/>
          <g fill="${WH}" stroke="#e5dcc8" stroke-width="1.4"><circle cx="76" cy="146" r="9"/><circle cx="90" cy="150" r="9"/><circle cx="104" cy="152" r="9"/><circle cx="118" cy="150" r="9"/><circle cx="130" cy="146" r="9"/></g></g>
        ${arm('r', P.armR)}
        <g class="elf-head" style="transform-origin:100px 130px">
          <path d="M60 92 L34 70 Q30 96 54 112Z" fill="${SKIN}" stroke="${SKIN2}" stroke-width="2.4" stroke-linejoin="round"/><path d="M56 96 L44 82 Q44 96 54 104Z" fill="#ffb6a8"/>
          <path d="M140 92 L166 70 Q170 96 146 112Z" fill="${SKIN}" stroke="${SKIN2}" stroke-width="2.4" stroke-linejoin="round"/><path d="M144 96 L156 82 Q156 96 146 104Z" fill="#ffb6a8"/>
          <circle cx="100" cy="96" r="44" fill="${SKIN}" stroke="${SKIN2}" stroke-width="2.6"/>
          <circle cx="70" cy="110" r="9" fill="${CHEEK}" opacity=".62"/><circle cx="130" cy="110" r="9" fill="${CHEEK}" opacity=".62"/>
          ${eye(84, P.look, false)}${eye(116, P.look, !!P.wink)}${brows(P.brows)}
          <ellipse cx="100" cy="106" rx="5.2" ry="4.4" fill="#f27b6b"/><ellipse cx="98.6" cy="104.6" rx="1.8" ry="1.3" fill="#ffd0c4"/>
          ${mouth(P.mouth)}
          ${P.shush ? `<rect x="108" y="108" width="7" height="20" rx="3.5" fill="${SKIN}" stroke="${SKIN2}" stroke-width="1.6" transform="rotate(8 111 118)"/>` : ''}
          ${P.tear ? `<path class="elf-tear" d="M76 102 Q72 114 76 118 Q80 114 76 102Z" fill="#8fd3ff" stroke="#4aa8e0" stroke-width="1.4"/>` : ''}
          <g class="elf-hat"><path d="M54 66 Q100 28 146 66 L150 74 Q100 54 50 74Z" fill="${RED}" stroke="${RED2}" stroke-width="2.4" stroke-linejoin="round"/>
            <path d="M62 56 Q96 -8 162 6 Q172 22 158 24 Q122 20 112 40 Q96 36 62 56Z" fill="${RED}" stroke="${RED2}" stroke-width="2.4" stroke-linejoin="round"/>
            <path d="M44 74 Q100 52 156 74 Q158 86 150 88 Q100 68 50 88 Q42 86 44 74Z" fill="${WH}" stroke="#e5dcc8" stroke-width="1.8"/>
            <circle class="elf-pom" cx="164" cy="14" r="13" fill="${WH}" stroke="#e5dcc8" stroke-width="2"/></g>
        </g>
      </g></svg>`;
  };
})();
function xmElfHtml(pose) {
  const p = XMELF.poses[pose];
  if (p) return `<span class="xmelfpic pose-${pose} ${p.length === 1 ? 'one' : ''}">${p.map((src, i) => `<img src="${src}?v=${XMELF.ver}" alt="" class="f${i}" draggable="false">`).join('')}</span>`;
  return `<span class="xmelfpic svg pose-${pose}">${XMELF.svg(pose)}</span>`;
}

# Christmas Day (built 12 Nov 2026, reworked 15 Dec 2026)

The Christmas night played as one Christmas Day, 7am to midnight. Everyone builds a Christmas dinner while the elf, a family of characters and a few surprises get in the way.
Works for individuals and for teams (a team is one player with several phones, so it has one plate, one character). Players' version of these rules: `christmas-rules.html` (letsquiz.uk/christmas-rules, PDF in Desktop\Forecasts\letsquiz-posts\christmas-rules). It does not mention the power cut, which is a surprise.

## The rules (as the host set them; 15 Dec 2026 version)

- **The plate:** nine items, each tied to a question category, plus the tomato ketchup. A right answer puts the item on your plate. Item / category: 🦃 Turkey / Christmas · 🥔 Roast potatoes / Christmas films · 🌭 Pigs in blankets / Christmas music · 🍞 Stuffing / History · 🥕 Carrots & parsnips / Geography · 🥦 Brussels sprouts / Food & Drink · 🥣 Gravy / Christmas TV · 🍒 Cranberry sauce / Sport · 🥧 Yorkshire pudding / Science.
- **Rarity** (`LQ.XMAS.RARITY.quota`): common = the fastest 4 right answers who lack it collect it, uncommon = the fastest 2, rare = only the fastest 1.
- **The ketchup:** only a player with all nine other items can win it; on every ketchup (1% Club style) question everyone with a full plate who gets it right wins it (not just the fastest). A screen before each ketchup question (`xmOpen kind 'ketchup'`) names who has a full plate and is in the running. `settings.xmas.ketchupFull = false` would let anyone win it. The ketchup can never be stolen, swapped, destroyed or blown up.
- **The end:** each missing item (ketchup counts, 10 in all) costs 2,000 (Mum 1,500); a full plate pays 5,000.
- **Taking things:** a PINCH every 5th item question (quickest right answer); the ELF after questions 12, 23, 45, 52, 69, 74, 82 (the first to tap him gets a pinch-style pick); an item the taker already has is SMASHED on the other plate instead. Three wrong answers in a row drop a random item (`CFG.WRONG_RUN`). Uncle Keith (twice), the board-game row, the doorbell (double points, twice) stay.
- **Plate scoreboards** after questions 20, 40, 60, 80 (`CFG.TABLE_AT`).
- **Group games:** Hot Potato (bomb holder loses a random item), The Race (winner picks an item from anyone's plate), Wipeout (anyone not wiped out wins the question's item), King of the Hill (fastest fingers to get on; the head-to-head winner takes or smashes an item off the loser and kicks them off; nobody answers = both off and fastest fingers again; three head-to-heads decided ends the round; `q.h2hWins`, `q.maxRounds`), Blockbusters (the first winning-team player to tap names an item every losing-team player loses), The Chase (the leader is the Chaser: loses a random item if the team gets home, or picks a player to lose a random item if they catch the team). Plain-question types (tune, reveal, wheel, highlow, rhyme, pin...) all carry items.
- **The power cut (a surprise):** the 4 questions flagged `q.xcut` play in the dark; the 3 plain questions before them flicker black twice each (`xmFlickerPlan`). Before the first, the host screen goes black and the cameras get a night-vision look; the host says its lines and presses **Turn the phones off** then **Get the torch** on the host panel; a torch beam finds the letters of the question and answers on the black screen (about 90% in 10 s, `assets/xmas-cut.js`); phones show four dark grey answer boxes and a flashing "Power cut: keep your phones on!" badge. 60 s each, double points, no items, no powers. After the 4th the lights flicker back.
- **The family:** everyone picks a character in the lobby, **first to tap gets it** (no turns); the host starts a 3 minute countdown on the host panel (the screen shows it); at nought anyone without one is dealt one. Once taken a character is gone, but there are always three on offer: when one is taken, a random taken character comes back (`xmAvail`, `x.bonus`). Quirk (always on) and power (once, between questions, never during the power cut):
  👵 Nan: first theft or swap against her fails / Handbag Surprise: any missing **uncommon** item · 👴 Grandad: +300 per rare item / Wake Up: next item question double + guaranteed item · 🧒 Teenager: elf-proof / Hide in Your Room: untouchable for six item questions · 🐕 Dog: thefts anonymous / Snatch the Sausage: take any item now · 🧠 Know-It-All Cousin: +100 for a wrong answer on an item question for an item they still need / Insurance · 🥂 Auntie Maureen: sees the first elf 3 s early / Spill the Gravy · 🧔 Uncle Keith: steals ignore shields and Nan / Dodgy Deal · 👩 Mum: a missing item costs 1,500 / Swap Seats.
- **Power banner:** when someone plays a power it stays on the big screen until the host presses **Clear** on the host panel.
- **Coming next:** a small chip on the host screen (bottom left) and on the phones shows the item in the next question.

## Making and hosting a night

- **Build:** `LQ_PASSWORD=... node tools/build-xmas2.mjs [--title ...] [--save | --fake]`. It fills every round from the bank (no AI) in the types set in `DISH`, lays the 89 questions out on fixed question numbers (`SPECIAL`, `ROUNDS`) so the elf, plates, flicker and power cut line up, sets `settings.brand = 'xmas'`, `hostPanel`, `screenClean` and `scoreEvery: 'round'`, and writes tools/xmas2-last.json. `--fake` uses placeholder questions (no password) for the headless tests. (The portal's "Make a Christmas Day night" button still uses the old layout.)
- **Host panel:** `settings.screenClean` hides every button on the big screen (B brings them back); the host panel (hostpanel.html) carries Start, Next, Skip, Back and the Christmas buttons: start/stop the character countdown, allocate now, clear the power banner, phones off, torch, lights back, elf off, choose for them (`assets/traitors.js` hostBarState/hostCtl, ids `xm:*`, drawn by `assets/hostctl.js`).
- **Look:** brand `xmas` (`common.js`) + `assets/xmas-theme.js` (twinkling lights, trees, snow with flurries) + `html[data-brand="xmas"]` in `assets/xmas.css`. Phones switch to it when the state carries `xm`.
- **Elf:** drawn in SVG (`assets/xmas-elf.js`: run, wave, peek, cheeky, sad, shock; animated in xmas.css). `XMELF.poses` can hold Gemini pictures later.

## Code

- `assets/xmas-data.js` items, rarity quotas, family, clock scenes, ketchup puzzles, `CFG`.
- `assets/xmas.js` host engine (`G.xm`); hooks in `party.js` (`partyGameStart / StartQuestion / AfterGrade / State`) and `host.html` (`nextFrom`, `primaryAction`, `renderPhase`, `scheduleAuto`, `goBack`, `skipItem`, `finish`, `render`, `kothJudge` / `kothAfterPick`, the `xm` channel event).
- `assets/xmas-cut.js` the power cut layers, torch, night vision. `assets/xmas-elf.js`, `assets/xmas-theme.js`, `assets/xmas-phone.js`, `assets/xmas.css`.
- No server change, nothing to deploy beyond pushing the repo.

## Tests (C:\Users\GM\Documents\lqsql\review\trtest)

`node tools/build-xmas2.mjs --fake`, then `xm2_test.mjs` (host, 48 checks: pick and countdown, quotas, ketchup, three wrong, steals and smashing, group-game hooks, elf, plates, KOTH, power cut including the 90% torch coverage), `xm2_phone.mjs` (phone screens), `xm2_look.mjs` (host screenshots). The older `xm_*.mjs` tests are for the 12 Nov rules and no longer apply. **Not done:** real phones, a real night, the build from the real bank.

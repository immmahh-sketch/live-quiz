// Saves tools/boxes-warmup-last.json (the reviewed warm-up) over an existing quiz, then shows what the player page will serve.
//   LQ_PASSWORD=<host password> node tools/save-warmup-last.mjs <quiz id>
import fs from 'node:fs'; import path from 'node:path'; import url from 'node:url';
const { api } = await import('./lq.mjs');
const here = path.dirname(url.fileURLToPath(import.meta.url)), id = process.argv[2];
const quiz = JSON.parse(fs.readFileSync(path.join(here, 'boxes-warmup-last.json'), 'utf8')); if (id) quiz.id = id; // no id: saved as a new quiz
const r = await api('save', { quiz }); console.log('saved', r.id || r.quiz?.id || JSON.stringify(r).slice(0, 200));
const code = quiz.settings.warmup.code, o = await api('warmup_open', { code });
console.log(code, '->', o.closed ? 'closed' : 'open', o.nextOpens || '', o.title || (o.quiz && o.quiz.title) || '');

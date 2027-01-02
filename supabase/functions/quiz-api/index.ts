// Supabase Edge Function: quiz-api
//
// Everything the Live Quiz host portal needs from the server, behind one
// password (QUIZ_HOST_PASSWORD). The live game itself does not come
// through here — it runs over Realtime between the host screen and the
// phones — so this is the quiet part: storing quizzes, keeping pictures,
// judging typed answers with AI at the end of a question, and writing
// whole quizzes with AI when asked.
//
// Actions (all POST, JSON body {action, password, ...}):
//   login       — checks the password
//   list        — the host's quizzes
//   get         — one quiz, with its questions
//   save        — create or update a quiz
//   delete      — remove a quiz
//   upload      — store a picture (base64 in, public URL out)
//   check_text  — judge players' typed answers against the accepted ones
//   generate    — write questions on a topic, with pictures, using web search
//   verify      — fact-check questions with web search; verdict and note per question
//   more_wipeout — extra right answers for a Wipeout board, so it outnumbers the players
//   map         — a blank, label-free map of a country, region or continent
//   picture     — a photo of a named subject from Wikipedia / Commons, copied into our bucket
//   save_game   — record a finished game: scoreboard plus the full answer-by-answer report
//   games       — recent finished games (summaries)
//   game        — one finished game with its report
//
// Deploy with "Verify JWT" OFF — the browser only holds the publishable key.

import Anthropic from "npm:@anthropic-ai/sdk";

const SUPA_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const HOST_PW = Deno.env.get("QUIZ_HOST_PASSWORD") || "";
const ANTHROPIC_KEY = Deno.env.get("ANTHROPIC_API_KEY") || "";
const BUCKET = "quiz-media";
const UA = "LiveQuiz/1.0 (https://github.com/immmahh-sketch/live-quiz)";
// Models by job. Opus writes the craft types (wordplay and logic) where quality shows and
// no lookup is needed; Sonnet writes plain factual questions with web search and does the
// fact-checking; Haiku judges typed answers during games. "premium" puts everything on Opus.
const OPUS = "claude-opus-5", SONNET = "claude-sonnet-5", HAIKU = "claude-haiku-4-5-20251001";
const MODEL = OPUS;
const CRAFT_TYPES = ["club", "dingbat", "rhyme", "highlow", "smash", "wheel"];
function writerPlan(types: string[], premium: boolean) {
  const craft = types.length > 0 && types.every((t) => CRAFT_TYPES.includes(t));
  const tune = types.length > 0 && types.every((t) => t === "tune");
  return { model: premium || craft ? OPUS : SONNET, web: !craft && !tune, searches: premium ? 6 : 3 };
}
/** What a call cost, for the portal to add up. */
function usageOf(msg: Anthropic.Message, model: string) {
  const u: any = msg.usage || {};
  return { model, input: u.input_tokens || 0, output: u.output_tokens || 0, cacheRead: u.cache_read_input_tokens || 0, cacheWrite: u.cache_creation_input_tokens || 0, searches: u.server_tool_use?.web_search_requests || 0 };
}
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const QUIZ_STATUSES = ["test", "editing", "ready", "done"]; // the builder's workflow tag on a quiz card

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, apikey, content-type",
  "access-control-allow-methods": "POST, OPTIONS",
};
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "content-type": "application/json" } });
}

/** PostgREST with the service role. Bypasses RLS — never expose directly. */
async function rest(path: string, init: RequestInit = {}) {
  const r = await fetch(`${SUPA_URL}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json", ...(init.headers || {}) },
  });
  if (!r.ok) throw new Error(`REST ${path} -> ${r.status} ${await r.text()}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

// ---------------------------------------------------------------- storage
function extFor(ct: string) {
  return ct.includes("mp4") ? "mp4" : ct.includes("mpeg") ? "mp3" : ct.includes("png") ? "png" : ct.includes("webp") ? "webp" : ct.includes("gif") ? "gif" : "jpg";
}
// The natural voice (see the tts action): Cloudflare Workers AI, Deepgram Aura-2. Pandora is the British woman; the others are for trying on the voice check page.
const CF_AI_TOKEN = Deno.env.get("CF_AI_TOKEN") || "", CF_ACCOUNT = Deno.env.get("CF_ACCOUNT_ID") || Deno.env.get("R2_ACCOUNT_ID") || "";
const TTS_VOICES = ["pandora", "athena", "cordelia", "delia", "helena", "ophelia", "andromeda", "callista", "theia", "vesta"];
let ttsRecent: number[] = [];
async function sha16(s: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  return Array.from(d.slice(0, 16)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
/** Makes (or finds) the MP3 for one line: the file is named from a hash of the voice and the words, so a line is only ever made once. Throws with .status when it cannot. */
async function ttsMake(text: string, voice: string): Promise<{ url: string; cached: boolean }> {
  const path = `tts/${await sha16(`a2|${voice}|${text}`)}.mp3`;
  const have = await storageExists(path); if (have) return { url: have, cached: true };
  if (!CF_AI_TOKEN || !CF_ACCOUNT) throw Object.assign(new Error("No voice service is set up."), { status: 501 });
  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${CF_ACCOUNT}/ai/run/@cf/deepgram/aura-2-en`, { method: "POST", headers: { Authorization: `Bearer ${CF_AI_TOKEN}`, "Content-Type": "application/json" }, body: JSON.stringify({ text, speaker: voice, encoding: "mp3" }) });
  if (!r.ok) throw Object.assign(new Error("The voice service said no: " + (await r.text()).slice(0, 200)), { status: 502 });
  let bytes: Uint8Array;
  if ((r.headers.get("content-type") || "").includes("json")) { const j: any = await r.json(); const b64 = j?.result?.audio || j?.audio || ""; if (!b64) throw Object.assign(new Error("The voice service sent no audio."), { status: 502 }); const bin = atob(b64); bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i); }
  else bytes = new Uint8Array(await r.arrayBuffer());
  if (bytes.length < 800) throw Object.assign(new Error("The voice service sent no audio."), { status: 502 });
  return { url: await storagePut(path, bytes, "audio/mpeg", "31536000"), cached: false };
}
// ---- the speech bank: the natural voice makes, ahead of time, every line the games will say, in a fixed order (the usual lines, one whole Box Clever game, one Bridge, the music
// questions, every score, Best of 15's phrases, then the rest game by game), so a game plays from saved speech with no wait. Each line is made once and kept for good.
// A line is made on Cloudflare's metered price beyond the free allowance (about $0.03 per 1,000 characters), so the bank has a budget: BANK_DAY characters a day and BANK_TOTAL in all.
const SITE = "https://letsquiz.uk";
const BANK_DAY = +(Deno.env.get("TTS_BANK_CHARS") || 150000);
const BANK_TOTAL = +(Deno.env.get("TTS_BANK_TOTAL") || 350000);
const LIVE_TOTAL = +(Deno.env.get("TTS_LIVE_TOTAL") || 120000); // characters of lines made while playing (not kept yet when asked for) that the whole month may use
const PLAN_GAMES = 10; // the bank voices the first ten games of each kind ahead of time; every other line is made as it is played, and kept
const LETTER_SAYS = ["Ay.", "Bee.", "Sea.", "Dee.", "Ee.", "Eff.", "Gee.", "Aitch.", "Eye.", "Jay.", "Kay.", "El.", "Em.", "En.", "Oh.", "Pee.", "Queue.", "Are.", "Ess.", "Tee.", "You.", "Vee.", "Double you.", "Ex.", "Why.", "Zed."];
const NAMES = ["Paul", "Laura"];
const places = (n: number) => n.toLocaleString("en-GB");
const range = (a: number, b: number, step = 1) => { const o: number[] = []; for (let i = a; i <= b; i += step) o.push(i); return o; };
/** every score the games can reach: every 50 to 5,000, every 100 to 40,000 */
const SCORE_VALUES: number[] = [...new Set([...range(0, 2000, 50), ...range(2000, 12000, 100)])];
const ttsClean = (t: string) => String(t || "").replace(/\s*[\(\[][^\)\]]*[\)\]]/g, "").replace(/\s+-\s+.*$/, "").replace(/\s+/g, " ").trim();
const ttsBad = (x: any) => !x || x.used || x.tooEasy || x.giveaway || x.doubt || x.passed || (x.media && x.media.kind && x.media.kind !== "none");
/** the pieces a Best of 15 multiple-choice question is read from: the question, each option, the answer */
function choicePieces(x: any): string[] {
  const opts: any[] = (x?.options || []).filter((o: any) => o && String(o.text || "").trim());
  if (ttsBad(x) || opts.length < 3 || opts.length > 5 || !x.text || String(x.text).length > 240) return [];
  const right = opts.find((o: any) => o.id === x.correct); if (!right) return [];
  return [String(x.text), ...opts.map((o) => `${String(o.text)}.`), `The answer was ${String(right.text)}.`];
}
function basicsLines(): string[] {
  const L: string[] = [...LETTER_SAYS, "Correct!", "Wrong.", "Passed.", "Not quite.", "Listen to the clip.", "Listen.", "Choose your next box and how much to gamble.",
    "Say A, B, C, D.", "Say A, B, C, D, or pass.", "Say A, B, C.", "Say A, B, C, or pass.", "Say A, B.", "Say A, B, or pass.", "Say your answer.", "Say your answer, or pass.", "Say an amount, or all in.",
    "Say a box and how much to gamble, like box three, five hundred.", "I did not hear anything.", "Tap the microphone button when you are ready to try again.", "Which place in the row?",
    "Pick your first move.", "Your next move.", "Plus one hundred.", "A lie!", "2 lives left.", "1 life left.", "You crossed the bridge! Five hundred bonus.", "The bridge has fallen.", "You crossed the bridge.", "The bridge fell.",
    "Choose your quiz. Say Box Clever, Best of fifteen, Music quiz, or Bridge of Lies. Or say reset game points, or test.", "Say a box and how much to gamble, like box three, five hundred.", "You have used your clue.", "You have used your swap.",
    "Two are gone.", "A draw. No game point.", "It's a draw!", "Game points:", "Say another round, or choose another quiz.", "Say play again, or back to the tests.", "Or say surprise me.", "Say a category, or surprise me.", "This quiz is not fully voiced yet. Some lines will pause while they are made. Say play anyway, or choose another quiz.", "Name this song.", "Who is the artist?", "Which film is this music from?",
    ...range(1, 15).map((i) => `Question ${i}.`), ...range(0, 15).map((i) => `${i} so far.`), ...range(1, 40).map((n) => `Box ${n} has gone. Which box?`)];
  for (const n of NAMES) L.push(`${n}, it's your turn.`, `${n}, your go.`, `${n} is choosing a box.`, `${n} is deciding how much to gamble.`, `${n} is answering.`, `Now ${n}.`, `${n} wins and takes a game point.`, `${n} wins!`, `${n}'s bridge.`, `${n}, choose your category.`, `${n}'s turn.`);
  return L;
}
/** every score the games read out: Box Clever pots and changes, Bridge points, Best of 15 scores and game points */
function scoreLines(): string[] {
  const L: string[] = [];
  for (const v of SCORE_VALUES) {
    L.push(`You have ${places(v)} points in the pot.`, `For ${places(v)}.`, `Everyone starts on ${places(v)}. Let's go!`, `${places(v)} points.`, `${places(v)}.`);
    for (const n of NAMES) L.push(`${n} plus ${places(v)}.`, `${n} minus ${places(v)}.`, `${n} now has ${places(v)}.`, `${n} ${places(v)}.`);
  }
  for (const n of NAMES) { for (let s = 0; s <= 15; s++) L.push(`${n} got ${s} out of 15.`); for (let g = 0; g <= 100; g++) L.push(`${n} ${g}.`); }
  for (let a = 0; a <= 15; a++) for (let b = 0; b <= 15; b++) L.push(`${a} to ${b}.`);
  return L;
}
function boxGameLines(g: any): string[] {
  const out: string[] = [], q0 = g?.questions?.[0] || {}, cats: any[] = q0.cats || [], cols = q0.cols || 1, rows = cats.length;
  const names = cats.map((c) => c.name);
  if (rows) {
    out.push(`Box Clever. ${rows * cols} boxes in ${rows} rows: ${names.join(", ")}.`, `Everyone starts on ${places(q0.start || 1000)}. Let's go!`, `You have ${places(q0.start || 1000)} points in the pot.`);
    out.push(`The rows are: ${names.map((n, r) => `${n}, boxes ${r * cols + 1} to ${(r + 1) * cols}`).join(". ")}.`, `Say a box number and your stake, like ${names[rows - 1]} three, one thousand.`);
    for (let n = 1; n <= rows * cols; n++) out.push(`Box ${n}, ${names[Math.floor((n - 1) / cols)]}.`);
  }
  for (const row of cats) for (const q of row.qs || []) {
    if (q.t) out.push(q.t);
    for (const o of q.o || []) out.push(`${o}.`);
    for (const o of q.a || []) out.push(`${o}.`);
    if (q.w) out.push(`${q.w}.`);
    const right = q.o ? q.o[0] : (q.a || [])[0]; if (right) out.push(`The answer was ${right}.`);
  }
  return out;
}
function bridgeGameLines(g: any): string[] {
  const out: string[] = [];
  if (g?.cat) out.push(`The category is: ${g.cat}.`, `The shortest way across is ${g.n + g.m - 3} correct answers. You have three lives.`);
  for (const t of g?.tiles || []) if (!t.pad && t.t) { out.push(`${t.t}.`); if (!t.ok) out.push(`${t.t} is not one.`); }
  return out;
}
const lineKey = async (text: string) => `${await sha16(`a2|pandora|${text}`)}.mp3`;
const lineNorm = (l: string) => String(l || "").replace(/\s+/g, " ").trim().slice(0, 400);
let bankKept: { at: number; set: Set<string>; bytes: number } | null = null;
async function keptNames(fresh = false): Promise<Set<string>> {
  if (!fresh && bankKept && Date.now() - bankKept.at < 120_000) return bankKept.set;
  const set = new Set<string>(); let bytes = 0;
  for (let off = 0; off < 200000; off += 1000) {
    const r = await fetch(`${SUPA_URL}/storage/v1/object/list/${BUCKET}`, { method: "POST", headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify({ prefix: "tts", limit: 1000, offset: off }) });
    if (!r.ok) break; const rows: any[] = (await r.json()) || []; for (const x of rows) { set.add(String(x.name)); bytes += +(x.metadata?.size || 0); } if (rows.length < 1000) break;
  }
  bankKept = { at: Date.now(), set, bytes }; return set;
}
async function siteJson(u: string): Promise<any> { try { const r = await fetch(`${SITE}/${u}`); return r.ok ? await r.json() : null; } catch { return null; } }
/** One step of the plan: `lines` are all the lines it needs; a `page` stage reads the next few bank questions from a cursor instead (and says where it got to). */
type Stage = { id: string; label: string; ck?: string; once?: boolean; lines?: () => Promise<string[]> | string[]; page?: (cur: any) => Promise<{ lines: string[]; cur: any }> };
const MUSIC_CAT_LIST = ["Pop music", "Song lyrics", "Boy bands and girl groups", "Musicals", "Classical music", "Christmas songs", "UK number ones", "The Beatles", "One-hit wonders", "Eurovision", "Rock music", "Valentine's Day and love songs", "Halloween music"];
const qv = (x: string) => '"' + x.split("\\").join("\\\\").split('"').join('\\"') + '"';
/** a page of bank multiple-choice questions (their id order), 40 at a time, from where the cursor (the last id) got to */
const choicePage = (cats: string[], size = 40) => async (cur: any) => {
  const after = cur?.id ? `&id=gt.${encodeURIComponent(cur.id)}` : "";
  const rows: any[] = (await rest("quiz_bank?type=eq.choice&used=is.false&category=in.(" + encodeURIComponent(cats.map(qv).join(",")) + ")" + after + `&select=id,q&order=id&limit=${size}`)) || [];
  return { lines: rows.flatMap((r) => choicePieces(r.q)), cur: rows.length ? { id: rows[rows.length - 1].id } : { id: cur?.id || "", end: true } };
};
/** the answers of the music clips: they are the wrong options of one another */
const tunePage = async (cur: any) => {
  const after = cur?.id ? `&id=gt.${encodeURIComponent(cur.id)}` : "";
  const rows: any[] = (await rest("quiz_bank?type=eq.tune&used=is.false&q->>ask=in.(song,artist,film)" + after + "&select=id,ans:q->answers->>0&order=id&limit=300")) || [];
  const lines = rows.map((r) => ttsClean(r.ans)).filter((a) => a.length >= 2 && a.length <= 40).flatMap((a) => [`${a}.`, `The answer was ${a}.`]);
  return { lines, cur: rows.length ? { id: rows[rows.length - 1].id } : { id: cur?.id || "", end: true } };
};
let planCache: { at: number; stages: Stage[] } | null = null;
async function planStages(): Promise<Stage[]> {
  if (planCache && Date.now() - planCache.at < 600_000) return planCache.stages;
  const [bi, ri] = await Promise.all([siteJson("tvbox/index.json"), siteJson("bridge/index.json")]);
  const bx: string[] = (bi?.games || []).map((g: any) => g.id).slice(0, PLAN_GAMES), br: string[] = (ri?.games || []).map((g: any) => g.id).slice(0, PLAN_GAMES);
  let cats: string[] = [];
  try { const counts: any[] = await restAll("quiz_bank_counts?select=type,category,used,n&type=eq.choice&used=eq.false&order=category"); const by: Record<string, number> = {}; for (const c of counts) if (c.category) by[c.category] = (by[c.category] || 0) + c.n; cats = Object.entries(by).filter(([k, n]) => n >= 30 && !MUSIC_CAT_LIST.includes(k)).sort((a, b) => b[1] - a[1]).map(([k]) => k); } catch {}
  const game = (kind: "box" | "bridge", id: string): Stage => ({ id: `${kind}:${id}`, label: `${kind === "box" ? "Box Clever" : "Bridge of Lies"} ${id}`, lines: async () => { const g = await siteJson(`${kind === "box" ? "tvbox" : "bridge"}/games/${id}.json`); return g ? (kind === "box" ? boxGameLines(g) : bridgeGameLines(g)) : []; } });
  const music = (k: number): Stage => ({ id: `music:${k}`, label: `Music quiz questions ${k}`, ck: "music", once: true, page: choicePage(MUSIC_CAT_LIST, 60) });
  const out: Stage[] = [{ id: "basics", label: "The usual lines", lines: basicsLines }];
  if (bx[0]) out.push(game("box", bx[0])); if (br[0]) out.push(game("bridge", br[0]));
  out.push({ id: "tunes", label: "Music clip answers", ck: "tunes", page: tunePage }, music(1), { id: "scores", label: "Every score", lines: scoreLines });
  out.push({ id: "b15cats", label: "Best of 15 category prompts", lines: () => cats.flatMap((c) => [`For example, ${c}.`, `${c}.`, `Or ${c}.`]) });
  for (let i = 1; i < Math.max(bx.length, br.length); i++) {
    if (bx[i]) out.push(game("box", bx[i])); if (br[i]) out.push(game("bridge", br[i]));
    if (i < 4) out.push(music(i + 1)); if (i <= 7 && cats[i - 1]) out.push({ id: `b15:${i - 1}`, label: `Best of 15: ${cats[i - 1]}`, ck: `c:${cats[i - 1]}`, once: true, page: choicePage([cats[i - 1]], 40) });
  }
  planCache = { at: Date.now(), stages: out }; return out;
}
async function storagePut(path: string, bytes: Uint8Array, contentType: string, cacheControl = ""): Promise<string> {
  const r = await fetch(`${SUPA_URL}/storage/v1/object/${BUCKET}/${path}`, {
    method: "POST",
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": contentType, "x-upsert": "true", ...(cacheControl ? { "cache-control": "max-age=" + cacheControl } : {}) },
    body: bytes,
  });
  if (!r.ok) throw new Error(`storage put ${path} -> ${r.status} ${await r.text()}`);
  return `${SUPA_URL}/storage/v1/object/public/${BUCKET}/${path}`;
}
async function storageExists(path: string): Promise<string | null> {
  const url = `${SUPA_URL}/storage/v1/object/public/${BUCKET}/${path}`;
  const r = await fetch(url, { method: "HEAD" });
  return r.ok ? url : null;
}
// Taskmaster photos: a private bucket. Phones upload through task_photo (no sign-in, size-capped, JPEG only, one per
// player per task, a retake replaces it); only the host (password) gets them back, as signed links that expire.
const TASK_BUCKET = "quiz-tasks";
const TASK_CODE = /^[A-Z0-9]{3,16}$/, TASK_KEY = /^[A-Za-z0-9_-]{3,40}$/;
async function taskList(code: string, key: string): Promise<{ pid: string; url: string; at: string }[]> {
  const prefix = `${code}/${key}/`;
  const r = await fetch(`${SUPA_URL}/storage/v1/object/list/${TASK_BUCKET}`, { method: "POST", headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify({ prefix, limit: 200, offset: 0, sortBy: { column: "created_at", order: "asc" } }) });
  if (!r.ok) throw new Error(`storage list -> ${r.status} ${await r.text()}`);
  const items = ((await r.json()) || []).filter((x: any) => /^p_[a-z0-9]{6,12}\.jpg$/.test(String(x.name || "")));
  if (!items.length) return [];
  const sr = await fetch(`${SUPA_URL}/storage/v1/object/sign/${TASK_BUCKET}`, { method: "POST", headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify({ expiresIn: 86400, paths: items.map((x: any) => prefix + x.name) }) });
  if (!sr.ok) throw new Error(`storage sign -> ${sr.status} ${await sr.text()}`);
  const signed: any[] = (await sr.json()) || [];
  return items.map((x: any, i: number) => ({ pid: String(x.name).replace(/\.jpg$/, ""), url: signed[i]?.signedURL ? `${SUPA_URL}/storage/v1${signed[i].signedURL}` : "", at: String(x.updated_at || x.created_at || "") })).filter((x: any) => x.url);
}
/** Copies a picture from the web into our bucket, so a game never depends on someone else's hosting. */
async function copyImage(src: string, key: string): Promise<string | null> {
  try {
    const r = await fetch(src, { headers: { "user-agent": UA } });
    if (!r.ok) return null;
    const ct = (r.headers.get("content-type") || "").split(";")[0].trim();
    if (!ct.startsWith("image/") || ct.includes("svg")) return null;
    const bytes = new Uint8Array(await r.arrayBuffer());
    if (bytes.length < 1000 || bytes.length > 8_000_000) return null;
    return await storagePut(`${key}.${extFor(ct)}`, bytes, ct);
  } catch (e) {
    console.warn("copyImage failed", src, String(e));
    return null;
  }
}

// ---------------------------------------------------------------- Wikipedia / Commons pictures
//
// Three sources, tried in order, so the same subject does not always get the same photo:
//   1. every photograph in the English Wikipedia article (chosen at random)
//   2. a Wikimedia Commons search for the subject (chosen at random from the best matches)
//   3. the article's lead image (the old behaviour) as a last resort
// Pictures the quiz already uses are skipped, and each one is copied into our bucket.

interface Candidate { url: string; key: string; }
const BAD_NAME = /logo|icon|flag|map|coat|seal|emblem|crest|diagram|chart|graph|plot|scheme|signature|symbol|banner|badge|stamp|coin|wiki|ambox|edit|question|star|arrow|button|pictogram|silhouette|locator|orthographic|portrait|painting|drawing|engraving|illustration|lithograph|sketch|poster|cover|screenshot|page|skull|skeleton|anatomy|disease|x-ray|xray/i;
const STOP = new Set(["the", "and", "of", "a", "an", "in", "on", "at", "to", "for", "de", "la", "le", "dog", "cat", "bird", "city", "river", "mount", "lake", "island", "islands", "national", "park", "castle", "cathedral", "church", "bridge", "tower", "palace", "stadium", "football", "club", "united", "city"]);
/** Words of the subject that a file name should contain to count as being about it. */
function keyWords(title: string): string[] {
  const ws = title.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\(.*?\)/g, "").split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !STOP.has(w));
  return ws.length ? ws : title.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
}
async function mw(api: string, params: Record<string, string>): Promise<any> {
  const u = `${api}?${new URLSearchParams({ ...params, format: "json" })}`;
  const r = await fetch(u, { headers: { "user-agent": UA } });
  if (!r.ok) return null;
  return r.json();
}
function candidatesFrom(data: any, words: string[] | null): Candidate[] {
  const out: Candidate[] = [];
  for (const p of Object.values(data?.query?.pages || {}) as any[]) {
    const ii = p?.imageinfo?.[0]; const name = String(p?.title || "");
    if (!ii || !/^image\/(jpeg|png)$/.test(ii.mime || "")) continue;
    const norm = name.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
    // Article galleries and searches drift off the subject (a portrait that happens to
    // include a pug, a labrador in the pug article); the file name has to name the thing.
    if (words && (BAD_NAME.test(name) || !words.some((w) => norm.includes(w)))) continue;
    const w = +ii.width || 0, h = +ii.height || 0;
    if (w < 640 || h < 400 || w / h > 2.4 || h / w > 1.8) continue;
    const src = String(ii.thumburl || ii.url || "").split("?")[0];
    if (src) out.push({ url: src, key: name.toLowerCase() });
  }
  return out;
}
const IIPROPS = { prop: "imageinfo", iiprop: "url|mime|size", iiurlwidth: "1400" };
async function articlePhotos(title: string, words: string[]): Promise<Candidate[]> {
  const data = await mw("https://en.wikipedia.org/w/api.php", { action: "query", titles: title, redirects: "1", generator: "images", gimlimit: "50", ...IIPROPS }).catch(() => null);
  return candidatesFrom(data, words);
}
async function categoryPhotos(title: string, words: string[]): Promise<Candidate[]> {
  // Commons categories are usually the article title, sometimes its plural.
  for (const cat of [title, title + "s"]) {
    const data = await mw("https://commons.wikimedia.org/w/api.php", { action: "query", generator: "categorymembers", gcmtitle: "Category:" + cat, gcmtype: "file", gcmlimit: "50", ...IIPROPS }).catch(() => null);
    const cs = candidatesFrom(data, words);
    if (cs.length) return cs;
  }
  return [];
}
async function searchPhotos(title: string, words: string[]): Promise<Candidate[]> {
  const data = await mw("https://commons.wikimedia.org/w/api.php", { action: "query", generator: "search", gsrsearch: `${title} filetype:bitmap`, gsrnamespace: "6", gsrlimit: "30", ...IIPROPS }).catch(() => null);
  return candidatesFrom(data, words);
}
async function leadPhoto(title: string): Promise<Candidate[]> {
  const data = await mw("https://en.wikipedia.org/w/api.php", { action: "query", titles: title, redirects: "1", prop: "pageimages", piprop: "thumbnail|name", pithumbsize: "1400" }).catch(() => null);
  const p = (Object.values(data?.query?.pages || {}) as any[])[0];
  const src = String(p?.thumbnail?.source || "").split("?")[0];
  return src ? [{ url: src, key: String(p?.pageimage || src).toLowerCase() }] : [];
}
const pick = <T>(arr: T[]): T | undefined => arr.length ? arr[Math.floor(Math.random() * arr.length)] : undefined;

/** Is this Wikipedia subject a person? (Wikidata: instance of human.) People get their portrait, not a random photo that mentions them. */
async function isHuman(title: string): Promise<boolean> {
  try {
    const data = await mw("https://en.wikipedia.org/w/api.php", { action: "query", titles: title, redirects: "1", prop: "pageprops", ppprop: "wikibase_item" });
    const qid = (Object.values(data?.query?.pages || {}) as any[])[0]?.pageprops?.wikibase_item;
    if (!qid) return false;
    const claims = await mw("https://www.wikidata.org/w/api.php", { action: "wbgetclaims", entity: qid, property: "P31" });
    return (claims?.claims?.P31 || []).some((c: any) => c?.mainsnak?.datavalue?.value?.id === "Q5");
  } catch { return false; }
}

/** Finds a photo of the subject that the quiz is not already using, copies it into our bucket, and returns {url, source}. `portrait` forces the article's lead image (the right choice for a person). */
async function wikiPicture(title: string, used: Set<string>, portrait = false): Promise<{ url: string; source: string } | null> {
  const fresh = (cs: Candidate[]) => cs.filter((c) => !used.has(c.url) && !used.has(c.key));
  const words = keyWords(title);
  // Flags, emblems, logos, maps and the like have one canonical image: the article's own. The varied pool would hand back photos that merely mention them.
  const canonical = /^(flag|flags|coat of arms|emblem|seal|logo|map|national anthem|crest|badge|insignia)s? of /i.test(title) || /\b(flag|logo|coat of arms|emblem)\b/i.test(title);
  const person = portrait || canonical || await isHuman(title);
  const [article, category, search, lead] = person
    ? [[], [], [], await leadPhoto(title)]
    : await Promise.all([articlePhotos(title, words), categoryPhotos(title, words), searchPhotos(title, words), leadPhoto(title)]);
  const seen = new Set<string>();
  let pool = fresh([...article, ...category, ...search]).filter((c) => !seen.has(c.url) && seen.add(c.url));
  // The lead image is the one Wikipedia's editors chose, so it always stays in the running
  // when the pool is thin; it just stops being the only choice. For a person it is the only choice.
  if (pool.length < 3) pool = pool.concat(fresh(lead).filter((c) => !seen.has(c.url)));
  if (!pool.length) pool = lead; // better a repeat than no picture at all
  // Try up to three candidates in case one fails to download.
  for (let i = 0; i < 3 && pool.length; i++) {
    const c = pick(pool)!; pool = pool.filter((x) => x !== c);
    const url = await copyImage(c.url, `wiki/${slug(title)}-${crypto.randomUUID().slice(0, 8)}`);
    if (url) { used.add(c.url); used.add(c.key); return { url, source: c.url }; }
  }
  return null;
}
function slug(s: string) { return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) || "pic"; }

/** A plain equirectangular world map for AI-written "drop the pin" questions, copied once. */
async function worldMap(): Promise<string | null> {
  const existing = await storageExists("maps/world.jpg");
  if (existing) return existing;
  const candidates = ["Equirectangular_projection_SW.jpg", "Equirectangular-projection.jpg"];
  for (const file of candidates) {
    const api = `https://commons.wikimedia.org/w/api.php?action=query&titles=File:${encodeURIComponent(file)}&prop=imageinfo&iiprop=url&iiurlwidth=2000&format=json`;
    const r = await fetch(api, { headers: { "user-agent": UA } }).catch(() => null);
    if (!r?.ok) continue;
    const pages = Object.values((await r.json())?.query?.pages || {}) as any[];
    const src = pages[0]?.imageinfo?.[0]?.thumburl?.split("?")[0];
    if (!src) continue;
    try {
      const img = await fetch(src, { headers: { "user-agent": UA } });
      if (!img.ok) continue;
      const bytes = new Uint8Array(await img.arrayBuffer());
      return await storagePut("maps/world.jpg", bytes, "image/jpeg");
    } catch { /* try the next */ }
  }
  return null;
}

// ---------------------------------------------------------------- location maps
//
// Wikipedia's "location maps" are blank, label-free maps of every country, region and
// continent, each with the maths to put a latitude/longitude on it (Module:Location
// map/data/<name>). Simple ones give a bounding box; others give x/y formulas in a
// tiny arithmetic language, which is evaluated here after a strict character check.

interface LocMap { region: string; name: string; url: string; project: (lat: number, lon: number) => { x: number; y: number } | null; kmPerWidth: (lat: number) => number; bounds?: { top: number; bottom: number; left: number; right: number }; }
const MAP_ALIASES: Record<string, string> = { uk: "United Kingdom", "great britain": "United Kingdom", britain: "United Kingdom", england: "United Kingdom", scotland: "Scotland", wales: "Wales", us: "USA", usa: "USA", "united states": "USA", "united states of america": "USA", america: "USA", world: "World", earth: "World", globe: "World", "the world": "World", holland: "Netherlands", "czech republic": "Czech Republic", "south korea": "South Korea", "north korea": "North Korea", ireland: "Ireland", "republic of ireland": "Ireland", "northern ireland": "Northern Ireland", uae: "United Arab Emirates", london: "United Kingdom Greater London", "greater london": "United Kingdom Greater London" };
const SAFE_EXPR = /^[\s\d.+\-*/^()<>=,$]*$/;
function compileExpr(src: string): ((lat: number, lon: number) => number) | null {
  let s = src.replace(/\s+/g, " ").trim();
  // Strip the maths words, check nothing else is left, then put them back as Math calls.
  const words = ["cos", "sin", "tan", "acos", "asin", "atan", "sqrt", "abs", "exp", "log", "pi"];
  const stripped = s.replace(new RegExp(`\\b(${words.join("|")})\\b`, "g"), "");
  if (!SAFE_EXPR.test(stripped) || s.length > 2000) return null;
  s = s.replace(/\$1/g, "lat").replace(/\$2/g, "lon").replace(/\bpi\b/g, "Math.PI").replace(/\^/g, "**");
  for (const w of words) if (w !== "pi") s = s.replace(new RegExp(`\\b${w}\\(`, "g"), `Math.${w}(`);
  s = s.replace(/([^<>=!])=([^=])/g, "$1==$2"); // Lua's single '=' comparisons, if any
  try {
    const f = new Function("lat", "lon", `"use strict"; return (${s});`) as (lat: number, lon: number) => number;
    const test = f(45, 10); if (!isFinite(+test)) return null;
    return f;
  } catch { return null; }
}
const mapCache = new Map<string, LocMap | null>();
/** Puts a pin question's place on a map: the blank map, where the place is on it, and how close counts. */
function pinOnMap(q: any, map: LocMap, pt: { x: number; y: number }, lat: number, sizeKm: number) {
  const full = Math.max(0.012, Math.min(0.12, (Math.max(5, Math.min(5000, sizeKm)) / 2) / map.kmPerWidth(lat)));
  q.media = { kind: "image", url: map.url, credit: `Wikimedia Commons: ${map.name} location map` };
  q.mapRegion = map.name;
  if (map.bounds) q.mapBounds = map.bounds; else delete q.mapBounds;
  q.pin = { x: +pt.x.toFixed(4), y: +pt.y.toFixed(4) };
  q.radiusFull = +full.toFixed(4);
  q.radiusZero = +Math.min(0.35, full * 4).toFixed(4);
}
async function locationMap(regionIn: string): Promise<LocMap | null> {
  const key = String(regionIn || "").trim().replace(/\s+/g, " ");
  const region = MAP_ALIASES[key.toLowerCase()] || key;
  if (!region) return null;
  if (mapCache.has(region)) return mapCache.get(region)!;
  const build = async (): Promise<LocMap | null> => {
    if (region === "World") {
      const url = await worldMap(); if (!url) return null;
      return { region, name: "World", url, project: (lat, lon) => ({ x: (lon + 180) / 360, y: (90 - lat) / 180 }), kmPerWidth: () => 40075, bounds: { top: 90, bottom: -90, left: -180, right: 180 } };
    }
    // Some modules are just a pointer to another ("return require [[Module:Location map/data/UK Scotland]]"): follow up to two.
    let title = "Module:Location map/data/" + region, src = "";
    for (let hop = 0; hop < 3; hop++) {
      const data = await mw("https://en.wikipedia.org/w/api.php", { action: "query", prop: "revisions", rvprop: "content", rvslots: "main", formatversion: "2", redirects: "1", titles: title }).catch(() => null);
      src = data?.query?.pages?.[0]?.revisions?.[0]?.slots?.main?.content || "";
      const next = src.length < 300 ? src.match(/require\s*\(?\s*(?:\[\[|["'])(Module:Location map\/data\/[^\]"']+)/) : null;
      if (!next) break; title = next[1];
    }
    if (!src) return null;
    const num = (k: string) => { const m = src.match(new RegExp(`\\b${k}\\s*=\\s*(-?[\\d.]+)`)); return m ? +m[1] : NaN; };
    const str = (k: string) => { const m = src.match(new RegExp(`\\b${k}\\s*=\\s*'([^']+)'`)) || src.match(new RegExp(`\\b${k}\\s*=\\s*"([^"]+)"`)); return m ? m[1] : ""; };
    const image = str("image"); if (!image) return null;
    let project: LocMap["project"]; let bounds: LocMap["bounds"];
    const top = num("top"), bottom = num("bottom"), left = num("left"), right = num("right");
    if ([top, bottom, left, right].every(isFinite)) {
      bounds = { top, bottom, left, right };
      project = (lat, lon) => ({ x: (lon - left) / (right - left), y: (top - lat) / (top - bottom) });
    } else {
      const fx = compileExpr(str("x")), fy = compileExpr(str("y"));
      if (!fx || !fy) return null;
      project = (lat, lon) => { const x = fx(lat, lon) / 100, y = fy(lat, lon) / 100; return isFinite(x) && isFinite(y) ? { x, y } : null; };
    }
    const kmPerWidth = (lat: number) => { const a = project(lat, 0), b = project(lat, 1); const dx = a && b ? Math.abs(b.x - a.x) : 0; return dx > 0 ? (111.32 * Math.cos(lat * Math.PI / 180)) / dx : 40075; };
    // The map itself: Commons renders the SVG to a PNG at the width asked for.
    const slugName = slug(region);
    let url = await storageExists(`maps/${slugName}.png`);
    if (!url) {
      const info = await mw("https://commons.wikimedia.org/w/api.php", { action: "query", titles: "File:" + image, prop: "imageinfo", iiprop: "url|mime", iiurlwidth: "1600" }).catch(() => null);
      const ii = (Object.values(info?.query?.pages || {}) as any[])[0]?.imageinfo?.[0];
      const thumb = String(ii?.thumburl || "").split("?")[0]; if (!thumb) return null;
      try {
        const r = await fetch(thumb, { headers: { "user-agent": UA } }); if (!r.ok) return null;
        const bytes = new Uint8Array(await r.arrayBuffer()); if (bytes.length < 1000) return null;
        url = await storagePut(`maps/${slugName}.png`, bytes, "image/png");
      } catch { return null; }
    }
    return { region, name: str("name") || region, url, project, kmPerWidth, bounds };
  };
  let m = await build().catch(() => null);
  // Wikipedia files UK counties and cities as "United Kingdom <name>" (Tyne and Wear, Cornwall, Greater London…).
  if (!m && region !== "World" && !/^United Kingdom /.test(region)) m = await locationMap("United Kingdom " + region);
  mapCache.set(region, m);
  return m;
}

// ---------------------------------------------------------------- Claude
function anthropic() {
  if (!ANTHROPIC_KEY) throw new Error("ANTHROPIC_API_KEY is not set on the server.");
  return new Anthropic({ apiKey: ANTHROPIC_KEY });
}
function textOf(msg: Anthropic.Message): string {
  return msg.content.filter((b): b is Anthropic.TextBlock => b.type === "text").map((b) => b.text).join("\n");
}
function extractJson(text: string): any {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : text;
  const start = body.indexOf("{"), end = body.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error("The AI did not return JSON.");
  return JSON.parse(body.slice(start, end + 1));
}
/** Runs a request to completion, resuming if a server tool pauses the turn. */
async function ask(client: Anthropic, params: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message> {
  const messages = [...params.messages];
  for (let i = 0; i < 8; i++) {
    const msg = await client.messages.stream({ ...params, messages }).finalMessage();
    if (msg.stop_reason === "pause_turn") { messages.push({ role: "assistant", content: msg.content }); continue; }
    if (msg.stop_reason === "refusal") throw new Error("The AI declined that request.");
    return msg;
  }
  throw new Error("The AI kept pausing. Try again.");
}

// ---------------------------------------------------------------- typed-answer judging
function norm(s: string) {
  return String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim().replace(/^(the|a|an) /, "");
}
function lev(a: string, b: string) {
  if (a === b) return 0; if (!a.length) return b.length; if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
function sim(a: string, b: string) { return 1 - lev(a, b) / Math.max(a.length, b.length, 1); }
function localVerdict(answer: string, accepted: string[]): "right" | "wrong" | "unsure" {
  const n = norm(answer);
  if (!n) return "wrong";
  for (const acc of accepted) {
    const m = norm(acc);
    if (!m) continue;
    if (n === m) return "right";
    if (m.length >= 4 && sim(n, m) >= 0.85) return "right";
  }
  return "unsure";
}
function fuzzyVerdict(answer: string, accepted: string[]): boolean {
  const n = norm(answer);
  return accepted.some((acc) => { const m = norm(acc); return m && (sim(n, m) >= 0.72 || (m.length >= 5 && n.includes(m))); });
}

/** Answer Smash: the longest run of letters that ends the first answer and starts the second. Mirrors the portal's copy. */
function smashOf(a: string, b: string): { smash: string; overlap: number } {
  const letters = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]/g, "");
  const la = letters(a), lb = letters(b);
  let n = 0;
  for (let k = Math.min(la.length - 1, lb.length - 1); k >= 1; k--) if (la.slice(-k) === lb.slice(0, k)) { n = k; break; }
  if (!n) return { smash: "", overlap: 0 };
  let seen = 0, i = 0;
  while (i < b.length && seen < n) { if (/[a-z0-9]/i.test(b[i].normalize("NFD")[0])) seen++; i++; }
  return { smash: a.trimEnd() + b.slice(i), overlap: n };
}

const JUDGE_SYSTEM = `You are the adjudicator for a live pub quiz. Players typed their answers on a phone in a hurry. Decide whether each typed answer should be accepted as correct against the accepted answers for the question.

Accept: misspellings and typos, any capitalisation, missing or extra "the"/"a", abbreviations and common short forms, initials with a surname, alternative names that clearly refer to the same thing (NYC for New York City, Bobby Charlton for Sir Bobby Charlton, "1st" for "first"), the answer plus extra correct detail, and numbers written as words or digits. Where the question asks for a surname or a single word, a fuller correct answer is still right.

Reject: a different thing, an answer that hedges between two or more candidates, an answer too vague to identify the thing asked for, or one that only shares a word with the accepted answer.

Reply with JSON only, no commentary: {"verdicts":[{"id":"<id>","correct":true|false}]}`;

async function checkText(question: string, accepted: string[], answers: { id: string; text: string }[]) {
  const results: Record<string, { correct: boolean; how: string }> = {};
  const pending: { id: string; text: string }[] = [];
  for (const a of answers) {
    const v = localVerdict(a.text, accepted);
    if (v === "unsure") pending.push(a);
    else results[a.id] = { correct: v === "right", how: "match" };
  }
  let mode = "match";
  if (pending.length && ANTHROPIC_KEY) {
    try {
      const msg = await ask(anthropic(), {
        model: HAIKU,
        max_tokens: 4000,
        system: JUDGE_SYSTEM,
        messages: [{ role: "user", content: JSON.stringify({ question, accepted_answers: accepted, player_answers: pending }) }],
      });
      const out = extractJson(textOf(msg));
      for (const v of out?.verdicts || []) {
        if (typeof v?.id === "string" && typeof v?.correct === "boolean" && pending.some((p) => p.id === v.id)) {
          results[v.id] = { correct: v.correct, how: "ai" };
        }
      }
      mode = "ai";
    } catch (e) {
      console.error("AI judge failed, falling back to fuzzy match:", String(e));
      mode = "fuzzy";
    }
  } else if (pending.length) {
    mode = "fuzzy";
  }
  for (const p of pending) if (!results[p.id]) results[p.id] = { correct: fuzzyVerdict(p.text, accepted), how: "fuzzy" };
  return { results, mode };
}

// ---------------------------------------------------------------- AI quiz writing
// 20 Questions: the same yes/no tree as assets/common.js (TWENTY_KINDS / TWENTY_QS). Keep the two in step.
const TWENTY_KINDS: [string, string][] = [["person","Is it a person?"],["character","Is it a fictional character?"],["animal","Is it an animal?"],["place","Is it a place?"],["food","Is it a food or drink?"],["object","Is it an object?"],["title","Is it a film, TV show, book or song?"],["brand","Is it a brand or company?"]];
const TWENTY_TREE: Record<string, [string, string][]> = {"person":[["p_man","Is it a man?"],["p_woman","Is it a woman?"],["p_alive","Are they alive?"],["p_over50","Are they over 50? (Or were they, when they died?)"],["p_over70","Are they over 70?"],["p_under30","Are they under 30?"],["p_history","Did they live before 1900?"],["p_british","Are they British?"],["p_american","Are they American?"],["p_irish","Are they Irish?"],["p_knighted","Have they been knighted or made a dame?"],["p_english","Are they English?"],["p_scottish","Are they Scottish?"],["p_welsh","Are they Welsh?"],["p_northeast","Are they from the North East?"],["p_north","Are they from the north of England?"],["p_london","Are they from London?"],["p_music","Are they a singer or musician?"],["p_actor","Are they an actor?"],["p_sport","Are they a sports star?"],["p_tv","Are they a TV presenter or personality?"],["p_comedy","Are they a comedian?"],["p_politics","Are they a politician or leader?"],["p_royal","Are they royal?"],["p_writer","Are they a writer?"],["p_science","Are they a scientist or inventor?"],["p_business","Are they a business person?"],["p_hero","Are they famous for bravery or a daring feat?"],["p_b1970","Were they famous before 1970?"],["p_b1980","Were they famous before 1980?"],["p_b1990","Were they famous before 1990?"],["p_b2000","Were they famous before 2000?"],["p_b2010","Were they famous before 2010?"],["p_band","Have they been in a band or group?"],["p_boyband","Were they in a boy band or girl group?"],["p_frontman","Were they the main singer of their band?"],["p_solo","Have they had hits as a solo artist?"],["p_number1","Have they had a UK number one?"],["p_christmas1","Have they had a Christmas number one?"],["p_songwriter","Do they write their own songs?"],["p_instrument","Do they play guitar or piano on stage?"],["p_pop","Are they mainly a pop act?"],["p_rock","Are they mainly rock or indie?"],["p_rap","Are they a rapper or grime artist?"],["p_soul","Are they mainly soul, R&B or Motown?"],["p_dance","Are they mainly dance or electronic?"],["p_talent","Did they find fame on a TV talent show?"],["p_judge","Have they been a judge on a TV talent show?"],["p_acted","Have they also acted in films or TV dramas?"],["p_brit","Have they won a Brit Award?"],["p_grammy","Have they won a Grammy?"],["p_glasto","Have they headlined Glastonbury?"],["p_active","Are they still performing?"],["p_bondtheme","Have they sung a James Bond theme?"],["p_eurovision","Have they sung at Eurovision?"],["p_xfactorwin","Did they win The X Factor?"],["p_takethat","Were they in Take That?"],["p_westlife","Were they in Westlife?"],["p_boyzone","Were they in Boyzone?"],["p_1d","Were they in One Direction?"],["p_busted","Were they in Busted or McFly?"],["p_spice","Were they in the Spice Girls?"],["p_girlsaloud","Were they in Girls Aloud?"],["p_littlemix","Were they in Little Mix?"],["p_sugababes","Were they in the Sugababes?"],["p_steps","Were they in Steps?"],["p_beatles","Were they in the Beatles?"],["p_stones","Were they in the Rolling Stones?"],["p_queenband","Were they in Queen?"],["p_oasis","Were they in Oasis?"],["p_police","Were they in the Police?"],["p_coldplay","Were they in Coldplay?"],["p_u2","Were they in U2?"],["p_abba","Were they in ABBA?"],["p_arctic","Were they in Arctic Monkeys?"],["p_direstraits","Were they in Dire Straits?"],["p_hollywood","Have they starred in Hollywood films?"],["p_oscar","Have they won an Oscar?"],["p_soap","Have they been in a soap?"],["p_sitcom","Have they starred in a sitcom?"],["p_funny","Are they best known for comedy roles?"],["p_action","Are they known for action films?"],["p_bond","Have they been in a James Bond film?"],["p_superhero","Have they played a superhero?"],["p_potter","Have they been in a Harry Potter film?"],["p_whoactor","Have they been in Doctor Who?"],["p_voice","Have they voiced an animated character?"],["p_sang","Have they sung in a musical film or show?"],["p_period","Are they known for costume or period dramas?"],["p_stage","Are they known for theatre and Shakespeare?"],["p_corrie","Have they been in Coronation Street?"],["p_eastenders","Have they been in EastEnders?"],["p_emmerdale","Have they been in Emmerdale?"],["p_hollyoaks","Have they been in Hollyoaks?"],["p_marvel","Have they been in a Marvel film?"],["p_starwars","Have they been in a Star Wars film?"],["p_football","Are they a footballer?"],["p_cricket","Are they a cricketer?"],["p_tennis","Do they play tennis?"],["p_rugby","Do they play rugby?"],["p_athletics","Are they an athlete (running, jumping or throwing)?"],["p_boxing","Are they a boxer or fighter?"],["p_motor","Are they a racing driver?"],["p_golf","Are they a golfer?"],["p_cycling","Are they a cyclist?"],["p_swim","Are they a swimmer or diver?"],["p_cue","Do they play darts or snooker?"],["p_country","Have they represented their country?"],["p_captain","Have they captained their country?"],["p_olympic","Have they won an Olympic medal?"],["p_world","Have they been world champion or won a World Cup?"],["p_spoty","Have they won BBC Sports Personality of the Year?"],["p_retired","Have they retired from playing?"],["p_pundit","Are they a TV pundit or commentator?"],["p_manager","Have they been a manager or coach?"],["p_toon","Have they played for Newcastle?"],["p_mackem","Have they played for Sunderland?"],["p_prem","Have they played in the Premier League?"],["p_manutd","Have they played for Manchester United?"],["p_liverpool","Have they played for Liverpool?"],["p_striker","Are they a striker?"],["p_keeper","Are they a goalkeeper?"],["p_arsenal","Have they played for Arsenal?"],["p_chelsea","Have they played for Chelsea?"],["p_mancity","Have they played for Manchester City?"],["p_spurs","Have they played for Spurs?"],["p_everton","Have they played for Everton?"],["p_boro","Have they played for Middlesbrough?"],["p_leeds","Have they played for Leeds?"],["p_abroad","Have they played for a club abroad?"],["p_ballon","Have they won the Ballon d'Or?"],["p_reality","Did they find fame on reality TV?"],["p_gameshow","Have they hosted a quiz or game show?"],["p_chat","Have they hosted a chat show?"],["p_saturday","Have they fronted Saturday-night TV?"],["p_cook","Are they a TV cook or chef?"],["p_nature","Do they present nature or travel shows?"],["p_news","Are they a newsreader or journalist?"],["p_duo","Are they half of a presenting double act?"],["p_strictly","Have they been a contestant on Strictly?"],["p_jungle","Have they been a contestant on I'm a Celebrity?"],["p_daytime","Have they presented breakfast or daytime TV?"],["p_kidstv","Did they start on children's TV?"],["p_takeaway","Have they presented Saturday Night Takeaway?"],["p_imceleb","Have they presented I'm a Celebrity?"],["p_bgt","Have they hosted or judged Britain's Got Talent?"],["p_bakeoff","Have they presented or judged Bake Off?"],["p_topgear","Have they presented Top Gear?"],["p_bluepeter","Have they presented Blue Peter?"],["p_thismorning","Have they presented This Morning?"],["p_standup","Are they a stand-up comic?"],["p_panel","Are they a regular on TV panel shows?"],["p_csitcom","Have they starred in a sitcom?"],["p_double","Are they part of a double act?"],["p_characters","Are they known for playing comic characters?"],["p_silent","Are they known for visual or silent comedy?"],["p_cfilm","Have they starred in films?"],["p_blackadder","Were they in Blackadder?"],["p_python","Were they in Monty Python?"],["p_pm","Have they been Prime Minister?"],["p_president","Have they been a president?"],["p_mp","Have they been a UK MP?"],["p_labour","Are they Labour?"],["p_tory","Are they Conservative?"],["p_inoffice","Are they in office now?"],["p_wartime","Did they lead a country in a war?"],["p_resigned","Did they resign or get forced out?"],["p_monarch","Have they been king or queen?"],["p_heir","Are they in line to the throne?"],["p_marriedin","Did they marry into the royal family?"],["p_tudor","Were they a Tudor?"],["p_divorced","Have they been divorced?"],["p_kidsbooks","Do they write children's books?"],["p_crime","Do they write crime or thrillers?"],["p_poet","Are they a poet?"],["p_plays","Did they write plays?"],["p_fantasy","Do they write fantasy or science fiction?"],["p_filmed","Have their books been made into films?"],["p_bookseries","Did they write a famous series of books?"],["p_school","Are their books studied at school?"],["p_invented","Did they invent something we still use?"],["p_theory","Are they famous for a theory or law?"],["p_space","Are they linked to space or the stars?"],["p_medicine","Are they linked to medicine?"],["p_nobel","Did they win a Nobel Prize?"],["p_tvsci","Do they present science on TV?"],["p_billion","Are they a billionaire?"],["p_techco","Did they found a tech company?"],["p_shopco","Did they found a shop or high-street brand?"],["p_den","Have they been on Dragons' Den or The Apprentice?"],["p_rocket","Have they run a space company?"],["p_sea","Did their feat happen at sea?"],["p_war","Are they linked to a war?"],["p_rescue","Did they save lives?"],["p_explore","Were they an explorer or adventurer?"],["p_astro","Have they been into space?"],["p_nurse","Were they a nurse or doctor?"]],"character":[["c_human","Are they human?"],["c_animal","Are they an animal?"],["c_male","Are they male?"],["c_female","Are they female?"],["c_hero","Are they a goodie?"],["c_villain","Are they a baddie?"],["c_kids","Are they mainly for children?"],["c_animated","Are they animated, a cartoon or a puppet?"],["c_powers","Do they have special powers or magic?"],["c_british","Are they British?"],["c_american","Are they American?"],["c_old","Did they first appear before 1980?"],["c_hat","Do they usually wear a hat?"],["c_royal","Are they a king, queen, prince or princess?"],["c_christmas","Are they linked to Christmas?"],["c_school","Do they go to school?"],["c_detective","Are they a detective or spy?"],["c_film","Are they best known from films?"],["c_tv","Are they best known from TV?"],["c_book","Did they start in a book?"],["c_game","Are they from a video game?"],["c_comic","Did they start in comics?"],["c_franchise","Have they been in more than three films?"],["c_starwars","Are they from Star Wars?"],["c_potter","Are they from Harry Potter?"],["c_soapc","Are they from a soap?"],["c_sitcomc","Are they from a sitcom?"],["c_classic","Are they from a book over 100 years old?"],["c_bookseries","Are they in a series of books?"],["c_bear","Are they a bear?"],["c_dog","Are they a dog?"],["c_cat","Are they a cat?"],["c_mouse","Are they a mouse or rat?"],["c_pig","Are they a pig?"],["c_bird","Are they a bird?"],["c_rabbit","Are they a rabbit?"],["c_lion","Are they a lion?"],["c_talks","Can they talk?"],["c_clothes","Do they wear clothes?"],["c_disney","Are they a Disney character?"],["c_pixar","Are they from Pixar?"],["c_simpsons","Are they from The Simpsons?"],["c_stopmotion","Are they stop-motion or a puppet?"],["c_super","Are they a superhero?"],["c_marvel","Are they from Marvel?"],["c_mask","Do they wear a mask?"],["c_fly","Can they fly?"],["c_wizard","Do they cast spells?"],["c_alien","Are they from another planet?"],["c_toystory","Are they from Toy Story?"],["c_lionking","Are they from The Lion King?"],["c_frozen","Are they from Frozen?"],["c_muppet","Are they a Muppet?"],["c_wallace","Are they from Wallace and Gromit?"],["c_dc","Are they from DC Comics?"]],"animal":[["a_mammal","Is it a mammal?"],["a_bird","Is it a bird?"],["a_reptile","Is it a reptile?"],["a_fish","Is it a fish?"],["a_insect","Is it an insect, spider or bug?"],["a_amphibian","Is it a frog, toad or newt?"],["a_pet","Is it a common pet?"],["a_farm","Is it a farm animal?"],["a_wildbritain","Is it found wild in Britain?"],["a_zoo","Would you see it at a zoo?"],["a_bigger","Is it bigger than a person?"],["a_small","Is it smaller than a cat?"],["a_fourlegs","Does it have four legs?"],["a_fly","Can it fly?"],["a_water","Does it live in or around water?"],["a_sea","Does it live in the sea?"],["a_meat","Does it eat meat?"],["a_plants","Does it eat plants?"],["a_danger","Can it be dangerous to people?"],["a_venom","Is it venomous or poisonous?"],["a_stripes","Does it have stripes or spots?"],["a_blackwhite","Is it black and white?"],["a_horns","Does it have horns, antlers or tusks?"],["a_tail","Does it have a long tail?"],["a_herd","Does it live in a herd, pack or colony?"],["a_eggs","Does it lay eggs?"],["a_nocturnal","Is it mostly active at night?"],["a_hibernate","Does it hibernate?"],["a_fast","Is it famous for being fast?"],["a_endangered","Is it endangered?"],["a_eat","Do people in Britain eat it?"],["a_africa","Is it found in Africa?"],["a_asia","Is it found in Asia?"],["a_australia","Is it found in Australia?"],["a_americas","Is it found in the Americas?"],["a_catfam","Is it in the cat family?"],["a_dogfam","Is it in the dog family?"],["a_hooves","Does it have hooves?"],["a_ape","Is it a monkey or ape?"],["a_rodent","Is it a rodent?"],["a_marsupial","Is it a marsupial?"],["a_whale","Is it a whale, dolphin or seal?"],["a_bear","Is it a bear?"],["a_flightless","Is it a bird that can't fly?"],["a_prey","Is it a bird of prey?"],["a_garden","Would you see it in a British garden?"],["a_swims","Does it swim?"],["a_talkbird","Can it copy speech?"],["a_colourful","Is it brightly coloured?"],["a_sting","Can it sting?"],["a_eightlegs","Does it have eight legs?"],["a_snake","Is it a snake?"],["a_shell","Does it have a shell?"]],"place":[["pl_uk","Is it in the UK?"],["pl_europe","Is it in Europe?"],["pl_americas","Is it in the Americas?"],["pl_asia","Is it in Asia?"],["pl_africa","Is it in Africa?"],["pl_oceania","Is it in Australia or the Pacific?"],["pl_england","Is it in England?"],["pl_scotland","Is it in Scotland?"],["pl_wales","Is it in Wales?"],["pl_ni","Is it in Northern Ireland?"],["pl_northeast","Is it in the North East?"],["pl_north","Is it in the north of England?"],["pl_london","Is it in London?"],["pl_france","Is it in France?"],["pl_italy","Is it in Italy?"],["pl_spain","Is it in Spain?"],["pl_germany","Is it in Germany?"],["pl_usa","Is it in the USA?"],["pl_canada","Is it in Canada?"],["pl_nyc","Is it in New York?"],["pl_tyneside","Is it on Tyneside?"],["pl_sunderland","Is it in Sunderland?"],["pl_northumberland","Is it in Northumberland?"],["pl_durham","Is it in County Durham?"],["pl_country","Is it a country?"],["pl_city","Is it a city or town?"],["pl_region","Is it a region, county or state?"],["pl_building","Is it a building or landmark?"],["pl_natural","Is it a natural feature?"],["pl_island","Is it an island?"],["pl_capital","Is it a capital city?"],["pl_bigpop","Do more than a million people live there?"],["pl_english","Do they speak English there?"],["pl_olympics","Has it hosted the Olympics?"],["pl_club","Is it home to a famous football club?"],["pl_religious","Is it a church, cathedral or temple?"],["pl_castle","Is it a castle or palace?"],["pl_stadium","Is it a stadium?"],["pl_bridge","Is it a bridge?"],["pl_statue","Is it a statue or sculpture?"],["pl_tall","Is it taller than 100 metres?"],["pl_old","Is it over 500 years old?"],["pl_mountain","Is it a mountain or hill?"],["pl_waterfeat","Is it a river, lake, waterfall or sea?"],["pl_beach","Is it a beach or stretch of coast?"],["pl_forest","Is it a forest, park or moor?"],["pl_sea","Is it by the sea?"],["pl_river","Is it on a river?"],["pl_hot","Is it usually hot there?"],["pl_snow","Does it often get snow?"],["pl_tourist","Is it a big tourist attraction?"],["pl_heritage","Is it (or is it home to) a World Heritage Site?"]],"food":[["f_drink","Is it a drink?"],["f_alcohol","Does it contain alcohol?"],["f_beer","Is it a beer, lager or cider?"],["f_spirit","Is it a spirit?"],["f_wine","Is it wine or champagne?"],["f_cocktail","Is it a cocktail?"],["f_fizzy","Is it fizzy?"],["f_hotdrink","Is it drunk hot?"],["f_milk","Is it made with milk?"],["f_juice","Is it a fruit juice?"],["f_caffeine","Does it contain caffeine?"],["f_sweet","Is it sweet?"],["f_hot","Is it usually served hot?"],["f_fruitveg","Is it a fruit or vegetable?"],["f_fruit","Is it a fruit?"],["f_tropical","Does it grow in hot countries?"],["f_raw","Is it usually eaten raw?"],["f_meat","Does it contain meat or fish?"],["f_fish","Does it contain fish or seafood?"],["f_pork","Does it contain pork?"],["f_beef","Does it contain beef?"],["f_chicken","Does it contain chicken?"],["f_egg","Does it contain egg?"],["f_dairy","Does it contain dairy?"],["f_cheese","Does it contain cheese?"],["f_chocolate","Does it contain chocolate?"],["f_cake","Is it a cake, biscuit or pudding?"],["f_pastry","Is it made with pastry?"],["f_bread","Is it bread or served in bread?"],["f_potato","Is it made from potato?"],["f_rice","Does it contain rice or pasta?"],["f_fried","Is it fried?"],["f_hands","Do you eat it with your hands?"],["f_takeaway","Is it a takeaway favourite?"],["f_breakfast","Is it eaten at breakfast?"],["f_snack","Is it a snack?"],["f_round","Is it round?"],["f_brand","Is it a brand name?"],["f_christmas","Is it linked to Christmas?"],["f_orange","Is it orange?"],["f_british","Is it a British classic?"],["f_scot","Is it Scottish?"],["f_northeast","Is it from the North East?"],["f_italian","Is it Italian?"],["f_indian","Is it Indian?"],["f_chinese","Is it Chinese?"],["f_japanese","Is it Japanese?"],["f_american","Is it American?"],["f_mexican","Is it Mexican?"],["f_french","Is it French?"]],"object":[["o_vehicle","Is it a vehicle?"],["o_wear","Do you wear it?"],["o_toy","Is it a toy or game?"],["o_tool","Is it a tool?"],["o_sport","Is it used in sport?"],["o_music","Is it a musical instrument?"],["o_eat","Is it used for eating or drinking?"],["o_cook","Is it used for cooking?"],["o_clean","Is it used for cleaning?"],["o_write","Is it used for writing or drawing?"],["o_furniture","Is it furniture?"],["o_comm","Is it used to communicate?"],["o_money","Is it to do with money?"],["o_time","Does it tell the time?"],["o_home","Would you find it in most homes?"],["o_kitchen","Is it kept in the kitchen?"],["o_bathroom","Is it kept in the bathroom?"],["o_bedroom","Is it kept in the bedroom?"],["o_living","Is it kept in the living room?"],["o_garden","Is it used in the garden?"],["o_office","Is it used at school or work?"],["o_electric","Does it use electricity or batteries?"],["o_screen","Does it have a screen?"],["o_plug","Does it plug into the wall?"],["o_internet","Does it connect to the internet?"],["o_pocket","Can it fit in your pocket?"],["o_heavy","Is it heavier than a person?"],["o_hold","Do you hold it in your hand to use it?"],["o_metal","Is it mostly metal?"],["o_wood","Is it mostly wood?"],["o_plastic","Is it mostly plastic?"],["o_glass","Is it mostly glass?"],["o_paper","Is it mostly paper or card?"],["o_fabric","Is it mostly fabric?"],["o_old","Was it around before 1900?"],["o_new","Was it invented after 1990?"],["o_sharp","Is it sharp?"],["o_wheels","Does it have wheels?"],["o_moving","Does it have moving parts?"],["o_light","Does it give off light?"],["o_sound","Does it make a sound or music?"],["o_round","Is it round?"],["o_engine","Does it have an engine?"],["o_flies","Does it fly?"],["o_boat","Does it go on water?"],["o_public","Is it public transport?"],["o_rails","Does it run on rails?"],["o_feet","Do you wear it on your feet?"],["o_head","Do you wear it on your head?"],["o_jewel","Is it jewellery?"],["o_warm","Is it worn to keep warm?"],["o_ball","Is it a ball?"],["o_hit","Do you hit something with it?"],["o_strings","Does it have strings?"],["o_blow","Do you blow into it?"],["o_keys","Does it have keys?"]],"title":[["t_film","Is it a film?"],["t_tv","Is it a TV show?"],["t_book","Is it a book?"],["t_song","Is it a song?"],["t_game","Is it a video game?"],["t_e_old","Did it come out before 1970?"],["t_e_70","Did it come out in the 1970s?"],["t_e_80","Did it come out in the 1980s?"],["t_e_90","Did it come out in the 1990s?"],["t_e_00","Did it come out in the 2000s?"],["t_e_10","Did it come out in 2010 or later?"],["t_british","Is it British?"],["t_american","Is it American?"],["t_kids","Is it mainly for children?"],["t_comedy","Is it a comedy?"],["t_animated","Is it animated?"],["t_series","Is it part of a series or franchise?"],["t_scary","Is it scary?"],["t_love","Is it a love story?"],["t_christmas","Is it linked to Christmas?"],["t_real","Is it based on a true story?"],["t_scifi","Is it science fiction or fantasy?"],["t_crime","Is it about crime or detectives?"],["t_war","Is it about a war?"],["t_sport","Is it about sport?"],["t_animal","Is an animal a main character?"],["t_northeast","Is it set in the North East?"],["t_london","Is it set in London?"],["t_named","Is its title a character's name?"],["t_bookfirst","Was it a book first?"],["t_disney","Is it a Disney film?"],["t_pixar","Is it a Pixar film?"],["t_bestpic","Did it win the Best Picture Oscar?"],["t_bond","Is it a James Bond film?"],["t_superhero","Is it a superhero film?"],["t_sequel","Is it a sequel?"],["t_musical","Is it a musical?"],["t_sitcom","Is it a sitcom?"],["t_soap","Is it a soap?"],["t_quiz","Is it a quiz or game show?"],["t_reality","Is it reality TV?"],["t_drama","Is it a drama?"],["t_bbc","Is it on the BBC?"],["t_itv","Is it on ITV?"],["t_netflix","Is it on Netflix?"],["t_running","Is it still being made?"],["t_long","Has it run for over 20 years?"],["t_number1","Was it a UK number one?"],["t_xmas1","Was it a Christmas number one?"],["t_band","Is it by a band or group?"],["t_male","Is it sung by a man?"],["t_slow","Is it a slow song?"],["t_dance","Is it a party or dance song?"],["t_filmsong","Is it from a film?"],["t_cover","Is it a cover version?"],["t_novel","Is it a novel?"],["t_picture","Is it a picture book?"],["t_classic","Is it over 100 years old?"],["t_oasis","Is it by Oasis?"],["t_queen","Is it by Queen?"],["t_beatles","Is it by the Beatles?"],["t_wham","Is it by Wham! or George Michael?"],["t_abba","Is it by ABBA?"],["t_starwars","Is it a Star Wars film?"],["t_hpfilm","Is it a Harry Potter film?"]],"brand":[["b_food","Does it sell food or drink?"],["b_shop","Is it a shop or supermarket?"],["b_tech","Is it a tech company?"],["b_cars","Does it make cars?"],["b_clothes","Does it sell clothes or shoes?"],["b_sport","Is it a sports brand?"],["b_bank","Is it a bank?"],["b_airline","Is it an airline?"],["b_online","Is it mainly online?"],["b_uk","Is it British?"],["b_american","Is it American?"],["b_german","Is it German?"],["b_japanese","Is it Japanese?"],["b_french","Is it French?"],["b_northeast","Was it founded in the North East?"],["b_old","Was it founded before 1950?"],["b_logo","Is its logo an animal or a person?"],["b_red","Is its logo mainly red?"],["b_letters","Is its name letters or initials?"],["b_person","Is it named after a person?"],["b_highstreet","Is it on most high streets?"],["b_luxury","Is it a luxury brand?"],["b_supermarket","Is it a supermarket?"],["b_fastfood","Is it a fast-food chain?"],["b_coffee","Does it sell coffee?"],["b_drinks","Does it mainly make drinks?"],["b_sweets","Does it make sweets, chocolate or crisps?"],["b_phone","Does it make phones or computers?"],["b_social","Is it a social media app?"],["b_search","Is it a search engine?"],["b_stream","Is it a streaming service?"],["b_games","Does it make games or consoles?"],["b_sportscar","Does it make luxury or sports cars?"],["b_ukfactory","Does it build cars in Britain?"]]};
/** What the writer is told when a round wants 20 Questions: the item shape and every question id it must answer. */
function twentyGuide(): string {
  return `20 Questions ("twenty"): everyone hunts the same well-known answer by asking yes/no questions from a FIXED list, then guessing.
Shape: {"type":"twenty","answers":["Gary Barlow","Barlow"],"what":"person","yes":["p_man","p_alive","p_over50","p_british","p_music",...]}
- "answers": the answer first, then other ways people would type it. Pick answers a British room knows well.
- "what": exactly one of ${TWENTY_KINDS.map(([id, t]) => `${id} (${t})`).join(", ")}.
- "yes": EVERY question id from that kind's list below whose true answer is Yes (anything not listed counts as No). Go through the whole list. Every Yes must be certainly true today; if one is arguable, choose a different answer.
${Object.entries(TWENTY_TREE).map(([k, qs]) => `${k}: ${qs.map(([id, t]) => `${id} = ${t}`).join(" | ")}`).join("\n")}`;
}
const WRITER_SYSTEM = `You write questions for a live pub quiz played over a video call. Players answer on their phones and score more the faster they answer, so questions must be crisp, unambiguous and have one clearly correct answer. Write for a British audience: British spelling, and references a British room would know, unless the topic says otherwise.

Rules:
- Every fact must be correct. If you are not certain, verify with web search before using it — and always search for anything that could have changed recently (current record holders, "most recent", this year's events, who currently holds a job).
- Vary the sub-topics and difficulty within the set; never two questions on the same fact.
- Give every question a "difficulty" field: "easy", "medium" or "hard". For a mixed set aim for roughly a quarter easy, nearly half medium and the rest hard.
- Never put the answer, or a giveaway, in the question text.
- Keep question text under 140 characters. Answers under 40 characters.

What makes a good pub-quiz question (this matters as much as accuracy):
- It should make the room think or argue: a specific, interesting fact with a hook, not something everybody knows instantly. "What is given on the fifth day of the Twelve Days of Christmas", "the capital of France", "how many legs has a spider", "the largest planet" — nursery-level staples like these are never acceptable, even at easy. Easy means a fact most adults know but have to reach for, not one a child chants.
- Do not ask for something the audience can recite as a list or a lyric; do not ask the most famous thing about a famous subject unless you are asking for a detail of it.
- Wrong options must be genuinely tempting: the same kind of thing, the same era, things a player could believe. Never fillers from a well-known list where the odd one out is obvious, never options that rule themselves out.
- Prefer the surprising angle: the record nobody expects, the connection between two things, the detail behind the famous fact, the number people misjudge.
- Before you reply, reread every question and delete any that a bored ten-year-old would answer without pausing, then write a better one in its place.

Question types and their JSON shapes (use only the types you are asked for, and mix them):
- "choice": {"type":"choice","text":"...","options":["A","B","C","D"],"answer":"<exactly one of the options>","time":20}
  Wrong options must be plausible and of the same kind as the answer.
- "text": {"type":"text","text":"...","answers":["canonical answer","other accepted form",...],"time":25}
  Put the answer as it should be shown first; then alternatives that are also fully correct (nicknames, a surname on its own if that would be accepted).
- "order": {"type":"order","text":"Put these in order, earliest first","items":["first","second","third","fourth"],"hint":"earliest to latest","time":30}
  Items listed in the CORRECT order. 3 to 5 items. The question text must say what order.
- "match": {"type":"match","text":"Match the breed to the picture","pairs":[{"left":"Labrador Retriever","rightPicture":"Labrador Retriever"},...],"time":40}
  3 or 4 pairs. "rightPicture" is the exact English Wikipedia article title whose lead picture shows the RIGHT-HAND answer itself (only when a pictures round is wanted); otherwise use "right":"text" for a word-to-word match. Use pictures only when the right-hand things are recognisable from a photo: people (their article title), animals and breeds, foods, logos, artworks, landmarks, or countries as "Flag of <country>". Never picture the left-hand item on the right (a "landmark to its country" match shows each country's flag on the right, not the landmark), and never use a picture for an abstract answer such as a year, a name or a job.
- "pin": {"type":"pin","text":"Which city hosts a famous film festival every May?","place":"Cannes","info":"On the French Riviera; the Palme d'Or has been handed out there since 1955","region":"France","lat":43.55,"lon":7.02,"sizeKm":30,"time":20}
  The region is the map players see, with no labels on it, so it must be one they can recognise: the country only when the question names it (or it is the UK, Ireland, the USA or Australia); otherwise the continent ("Europe", "Asia", "Africa", "North America", "South America"). Never a country, state or county the question does not name.
  "info" is one short line shown with the answer at the reveal: where the place is and the one fact that makes it the answer, or something worth knowing about it (under 120 characters, no repeat of the question). A pin question is two tests in one: the text asks a fact the player must know, and the place is the answer they then have to find on the map. Never name the place, or a giveaway of it, in the text ("Which city hosted the 2016 Olympics?" → Rio de Janeiro; "In which state was the Declaration of Independence signed?" → Pennsylvania). "Drop the pin on X" is never acceptable.
  Only countries, cities, seas and famous landmarks. lat/lon of its centre in decimal degrees; sizeKm is roughly how wide the place is (a city ~30, a small country ~300, a large country ~2000). "region" is the blank map to show: the country the place is in for a city or landmark, the continent for a country, "World" only when the place spans continents or the question is about the world. Use the English Wikipedia name for the country or continent (France, United Kingdom, USA, Europe, Africa, South America, Australia). Never put the region's name in the question text when it gives the answer away.
- "tf": {"type":"tf","text":"<a statement>","answer":true}
- "nearest": {"type":"nearest","text":"How many steps are there to the top of Grey's Monument?","answer":164,"unit":"steps","spread":80}
  Nearest Wins, like House of Games' Distinctly Average: a question whose answer is ONE certain number, and players guess how close they can get (closest wins). Pick numbers people misjudge, never ones everybody knows: heights, lengths, years, counts, distances, records, ages, populations, prices at the time. "answer" is a plain number (no commas or units); "unit" is a short word for what it counts, or "" for a year; "spread" is how far off a guess can be and still score a little: about 25 for a year, about half the answer for most other numbers. The number must be stable and verifiable: say "at the 2021 census", "when it opened" and so on where it could change.
- "cards": {"type":"cards","text":"Play Your Cards Right: how tall, in metres?","cards":[{"label":"The Angel of the North","value":"20 m","n":20},{"label":"The Shard","value":"310 m","n":310},{"label":"Big Ben's tower","value":"96 m","n":96},{"label":"Burj Khalifa","value":"828 m","n":828},{"label":"Blackpool Tower","value":"158 m","n":158},{"label":"Eiffel Tower","value":"330 m","n":330}]}
  Play Your Cards Right: a row of 5 to 7 cards on one theme, each hiding a number of the same kind (a height, a year, a price, an age, a count). The first card is shown; for each next card the room calls Higher or Lower. "label" is what is on the card, "value" is what it shows when it flips (with its unit), "n" is the plain number compared. Every number must be certain and checkable, no two neighbouring cards may be equal, and order the cards so the answers zig-zag (higher, lower, higher…) rather than always going one way. Say in "text" what the number is.
- "draw": {"type":"draw","text":"Draw It: at the seaside","words":["Sandcastle","Deckchair","Seagull","Ice cream","Lighthouse","Crab","Bucket and spade","Pier","Donkey","Beach hut","Surfboard","Sunglasses"]}
  Draw It (Pictionary on phones): players take turns to draw a word for the others to guess. Give 12 to 20 words on the round's theme that can be DRAWN without writing letters: concrete, picturable things and places, one to three words each, known to everyone in the room. No abstract ideas, no brand names that only work as a logo.
  A crisp statement that is definitely true or definitely false. Mix true and false across the set.
- "sort": {"type":"sort","text":"Which of these actors have been in Coronation Street?","categories":["Been in Coronation Street","Never been in Coronation Street"],"items":[{"text":"...","category":"<exactly one of the categories>"}]}
  2 to 4 categories, 4 to 8 items, at least one item per category. Every placement must be certain.
- "wipeout": {"type":"wipeout","text":"Footballers who have played for Newcastle United","right":["...x15"],"wrong":["...x5"]}
  A list question. "right" are 15 answers that definitely fit; "wrong" are 5 that are plausible (same kind of thing, same era or league) but definitely do not fit. Verify every one — a wrong answer that actually fits ruins the round.
- "race": {"type":"race","text":"The Race: capital cities","target":10,"bank":[{"q":"Capital of Peru?","right":"Lima","wrong":["Quito","Bogotá","Santiago"]} x20]}
  A quick-fire bank of 20 short multiple-choice questions on one topic, answered in a hurry on a phone: each a short, full question, four short answers. Medium, with some easy and some hard. Every row needs its OWN plausible wrong answers of the same kind (similar-sounding titles, same era, same field): never a closed set where the same few options come round on every row (decades, continents, colours, Hogwarts houses, true/false-like pairs), and never use one row's answer as another row's wrong option, or later rows become a clicking contest. The clue must not contain the answer or an obvious part of it.
- "pin" (spot-the-thing): {"type":"pin","mode":"area","text":"Which of these instruments carries the filling to the tooth?","tiles":["Amalgam carrier","Dental mirror","Periodontal probe","Dental explorer","Dental elevator"],"answer":"Amalgam carrier"}
  The same rule: the tiles are a line-up, and the text asks a fact about one of them without naming it ("Which Simpson shot Mr Burns?" over a line-up of Simpsons characters → Maggie).
  A collage of 4 to 6 pictures; the player taps the right one. "tiles" are exact English Wikipedia article titles whose lead image clearly shows the object (tools, animals, cars, flags, foods, buildings, faces); "answer" is one of them. Only when a pictures round is wanted.
- "wheel": {"type":"wheel","category":"Phrase","phrase":"A PIECE OF CAKE"}
  A Wheel of Fortune puzzle: a well-known phrase, title, name or place in capitals, letters and spaces only (no punctuation), 8 to 40 letters, no word longer than 12 letters, whole phrase at most 4 words per row across 4 rows of 12/14/14/12 tiles. Category as on the show: Phrase, Person, Place, Thing, Event, Food & Drink, Song Title, Movie Title, TV Show, Before & After, Landmark, Occupation.
- "highlow": {"type":"highlow","text":"<highbrow clue>","lowText":"<lowbrow clue>","answers":["Gold","Au"]}
  Highbrow Lowbrow, as on House of Games: two clues with exactly the same answer. The highbrow clue is hard and scholarly (science, history, literature, the arts); the lowbrow clue is easy and from pop culture, telly, sport or everyday life. Neither clue may work for any other answer.
- "club": {"type":"club","pct":50,"text":"If planet EARTH has a HEART, which body part does MARS have?","answers":["Arms"],"why":"EARTH is an anagram of HEART, so MARS is an anagram of ARMS."}
  The 1% Club, in the style of The 1% Club: a logic, maths, pattern, wordplay or lateral-thinking puzzle that needs NO general knowledge, only working out, solvable in 30 seconds by reading the question (anagrams, letter/number patterns, "which is the odd one out", what-comes-next, counting, riddles that reward reading carefully). "pct" is how many people would get it: 90 is easy, 50 medium, 10 hard, 1 fiendish; spread the percentages across a batch and label honestly. The answer must be a single unambiguous word, number or short phrase; write the question so nothing else fits. "why" is one short sentence of working that shows why the answer is right (it is shown with the answer). No pictures.
- "tune": {"type":"tune","ask":"song","track":"Last Christmas","artist":"Wham!","year":1984,"answers":["Last Christmas"]}
  Name That Tune: a 30-second official preview of the track plays on the screen. "ask" is what players must give: "song" (the title), "artist", "year" (the year it was first released, as a number), "film" (the film the track is best known from — add "film":"Home Alone" — only for genuine film songs and themes), or "lyric" (add "cueLine": a very famous line from the song, shown on screen, and "lyricLine": the line that follows it; only for lyrics most people know). Use the exact official track title and the artist credit as on streaming services, well-known recordings only, and mix the asks across a set. "answers" holds the accepted answers for the ask (title, artist, year, film or line first). No pictures.
- "dingbat": {"type":"dingbat","answers":["Man overboard"],"elements":[{"t":"MAN","x":50,"y":30,"s":5},{"t":"BOARD","x":50,"y":70,"s":5}]}
  Dingbats (say what you see): a well-known phrase, saying, title or word hidden in how words sit on a 16:9 white board. Each element is a word or letters with its centre at x,y (0–100, per cent of the board), size s (1 tiny … 6 huge, 4 normal), optional "rot" (degrees, e.g. 90 or -90 for a word on its side, 180 upside down), optional "flip" ("h" mirrored/backwards, "v" upside down) and optional "style" ("strike" crossed out, "underline", "box" for a word in a box, "outline" for hollow letters). Use classic devices: one word over another (over/under/on), inside a box (in/inside), repeated (e.g. "aid aid aid" = first aid), split or missing letters, tiny and huge (little/big), backwards, a word at the far left or right edge (left/right/end), high or low on the board. 1 to 6 elements; keep it fair, solvable and British. The answer is the phrase. No pictures.
- "rhyme": {"type":"rhyme","text":"Sherlock Holmes's companion","answer1":"Watson","text2":"A large, loud gathering after dark","answer2":"Party"}
  Rhyme Time: two clues whose answers rhyme (the endings sound the same when said aloud). Players type both answers. Keep each answer to one or two words.
- "smash": {"type":"smash","picture":"Emma Watson","pictureAnswer":"Emma Watson","text":"Sega's blue hedgehog","clueAnswer":"Sonic the Hedgehog"}
  Answer Smash, as on House of Games: the picture shows a well-known person, place or thing ("picture" is its English Wikipedia title, "pictureAnswer" the name players would say); "text" is a clue whose answer starts with the same letters that end the picture's answer — Emma WatSON + SONic the Hedgehog → "Emma Watsonic the Hedgehog"; Judi DenCH + CHina → "Judi Denchina". The overlap must be at least two letters and genuine. Keep the clue short and the answers well known.

Pictures: add "picture":"<exact English Wikipedia article title>" to any question where a picture makes it better or is the question itself ("Which city is this?", "Name this bird"). The title must be the article whose LEAD IMAGE IS THE THING ASKED ABOUT: for a flag question that is "Flag of Bhutan", never "Bhutan"; for a logo "Logo of …" or the company; for a coat of arms "Coat of arms of …"; for a landmark the landmark's own article, not the city's; for a person, their article. Use only titles you are confident exist, whose lead image shows the thing and does not contain its name as a caption in the image. Do not add a picture that gives the answer away when the question is not about identifying the picture.

Times are in seconds: 15–45. Harder or longer questions get longer.

Reply with JSON only: {"questions":[ ... ]}`;

interface GenOpts { topic: string; brief: string; count: number; difficulty: string; types: string[]; pictures: boolean; web: boolean; avoid: string[]; usedPictures: string[]; premium: boolean; }

/** Turns the writer's raw JSON (or a bank file in the same shape) into finished questions: pictures, maps, clips, ids. */
async function finishRaw(raw: any[], count: number, usedPictures: string[], wantPictures: boolean): Promise<{ questions: any[]; warnings: string[] }> {
  const uid = (p: string) => p + "_" + crypto.randomUUID().replace(/-/g, "").slice(0, 8);
  const warnings: string[] = [];
  const used = new Set<string>(usedPictures);
  const world = raw.some((q) => q?.type === "pin") ? await locationMap("World") : null;

  const questions = await Promise.all(raw.slice(0, count).map(async (r) => {
    const time = Math.min(90, Math.max(10, Math.round(+r.time || 25)));
    const base: any = { id: uid("q"), type: r.type, text: String(r.text || r.phrase || (r.type === "tune" ? r.track : r.type === "dingbat" ? "Say what you see" : r.type === "draw" ? "Draw It" : r.type === "twenty" ? "20 Questions: who or what am I?" : "") || "").trim(), time, media: { kind: "none" }, partial: false };
    if (["easy", "medium", "hard"].includes(r.difficulty)) base.difficulty = r.difficulty; // easy / medium / hard, from the writer or the bank file
    if (!base.text) return null;

    if (wantPictures && typeof r.picture === "string" && r.picture.trim() && r.type !== "pin") {
      const pic = await wikiPicture(r.picture.trim(), used);
      if (pic) base.media = { kind: "image", url: pic.url, source: pic.source, credit: `Wikipedia / Wikimedia Commons: ${r.picture.trim()}` };
      else warnings.push(`No picture found for “${r.picture}” (question kept without one).`);
    }

    if (r.type === "choice") {
      const opts = (Array.isArray(r.options) ? r.options : []).map((s: unknown) => String(s ?? "").trim()).filter(Boolean).slice(0, 4);
      if (opts.length < 2) return null;
      base.options = opts.map((text: string) => ({ id: uid("o"), text }));
      const ans = norm(String(r.answer || ""));
      const hit = base.options.find((op: any) => norm(op.text) === ans) || base.options[0];
      base.correct = hit.id;
      return base;
    }
    if (r.type === "text") {
      const answers = (Array.isArray(r.answers) ? r.answers : [r.answer]).map((s: unknown) => String(s ?? "").trim()).filter(Boolean);
      if (!answers.length) return null;
      base.answers = answers; base.ai = true;
      return base;
    }
    if (r.type === "order") {
      const items = (Array.isArray(r.items) ? r.items : []).map((s: unknown) => String(s ?? "").trim()).filter(Boolean).slice(0, 6);
      if (items.length < 3) return null;
      base.items = items.map((text: string) => ({ id: uid("i"), text }));
      base.hint = String(r.hint || "").trim();
      return base;
    }
    if (r.type === "match") {
      const pairs = await Promise.all((Array.isArray(r.pairs) ? r.pairs : []).slice(0, 4).map(async (p: any) => {
        const left = String(p?.left ?? "").trim();
        if (!left) return null;
        if (wantPictures && typeof p?.rightPicture === "string" && p.rightPicture.trim()) {
          const pic = await wikiPicture(p.rightPicture.trim(), used);
          if (pic) return { id: uid("p"), left, right: { kind: "image", value: pic.url, source: pic.source } };
          warnings.push(`No picture for “${p.rightPicture}” in a match question.`);
        }
        const right = String(p?.right ?? "").trim();
        return right ? { id: uid("p"), left, right: { kind: "text", value: right } } : null;
      }));
      base.pairs = pairs.filter(Boolean);
      if (base.pairs.length < 2) return null;
      return base;
    }
    if (r.type === "tf") {
      if (typeof r.answer !== "boolean") return null;
      base.answer = r.answer;
      return base;
    }
    if (r.type === "nearest") {
      const n = typeof r.answer === "number" ? r.answer : parseFloat(String(r.answer ?? "").replace(/[,£$€\s]/g, ""));
      if (!Number.isFinite(n)) return null;
      base.answer = String(n); base.unit = String(r.unit ?? "").trim().slice(0, 20);
      const sp = +r.spread; base.spread = Number.isFinite(sp) && sp > 0 ? sp : null; base.time = 25; base.media = { kind: "none" };
      return base;
    }
    if (r.type === "cards") {
      // Play Your Cards Right: a row of cards, each a label, what it shows when it flips, and the number compared.
      const cards = (Array.isArray(r.cards) ? r.cards : []).map((c: any) => {
        const label = String(c?.label ?? "").trim(), value = String(c?.value ?? c?.show ?? "").trim();
        const n = typeof c?.n === "number" ? c.n : parseFloat(String(c?.n ?? value).replace(/[^0-9.\-]/g, ""));
        return label && Number.isFinite(n) ? { label: label.slice(0, 80), value: (value || String(n)).slice(0, 40), n } : null;
      }).filter(Boolean).slice(0, 10) as any[];
      if (cards.length < 4 || cards.some((c, i) => i && c.n === cards[i - 1].n)) return null;
      if (!/^play your cards right/i.test(base.text)) base.text = "Play Your Cards Right: " + base.text;
      Object.assign(base, { cards, perCard: 200, prize: 500, time: 12, media: { kind: "none" } });
      return base;
    }
    if (r.type === "twenty") {
      const what = String(r.what || r.kind || ""), ids = TWENTY_TREE[what];
      const answers = [...new Set((Array.isArray(r.answers) ? r.answers : [r.answer]).map((a: unknown) => String(a ?? "").trim()).filter(Boolean))].slice(0, 8);
      if (!ids || !answers.length) return null;
      const f = r.facts && typeof r.facts === "object" ? r.facts : {}; for (const id of Array.isArray(r.yes) ? r.yes : []) f[String(id)] = true;
      Object.assign(base, { what, answers, facts: Object.fromEntries(ids.map(([id]) => [id, f[id] === true])), maxQ: 20, prize: 1000, prize2: 500, prize3: 100, penalty: 200, time: 180, ai: true, media: { kind: "none" } });
      return base;
    }
    if (r.type === "draw") {
      const words = [...new Set((Array.isArray(r.words) ? r.words : []).map((w: unknown) => String(w ?? "").trim()).filter((w: string) => w && w.length <= 30))].slice(0, 30);
      if (words.length < 6) return null;
      base.text = String(r.text || "Draw It").trim() || "Draw It"; base.words = words; base.turns = 3; base.guessPoints = 500; base.drawerPoints = 100; base.time = 60; base.media = { kind: "none" };
      return base;
    }
    if (r.type === "sort") {
      const cats = (Array.isArray(r.categories) ? r.categories : []).map((s: unknown) => String(s ?? "").trim()).filter(Boolean).slice(0, 4);
      if (cats.length < 2) return null;
      base.categories = cats.map((name: string) => ({ id: uid("c"), name }));
      base.items = (Array.isArray(r.items) ? r.items : []).slice(0, 12).map((it: any) => {
        const text = String(it?.text ?? "").trim(); const cat = base.categories.find((c: any) => norm(c.name) === norm(String(it?.category ?? "")));
        return text && cat ? { id: uid("i"), text, category: cat.id } : null;
      }).filter(Boolean);
      if (base.items.length < 2) return null;
      return base;
    }
    if (r.type === "wipeout") {
      const list = (a: unknown) => (Array.isArray(a) ? a : []).map((s: unknown) => String(s ?? "").trim()).filter(Boolean);
      const right = list(r.right).slice(0, 15), wrong = list(r.wrong).slice(0, Math.max(1, 20 - Math.min(15, list(r.right).length)));
      if (right.length < 3 || !wrong.length) return null;
      base.right = right.map((text: string) => ({ id: uid("w"), text }));
      base.wrong = wrong.map((text: string) => ({ id: uid("w"), text }));
      base.pickPoints = 200; base.penalty = 500; base.time = 5;
      return base;
    }
    if (r.type === "race") {
      const bank = (Array.isArray(r.bank) ? r.bank : []).map((b: any) => {
        const text = String(b?.q ?? b?.text ?? "").trim(), right = String(b?.right ?? "").trim();
        const wrong = (Array.isArray(b?.wrong) ? b.wrong : []).map((s: unknown) => String(s ?? "").trim()).filter(Boolean).slice(0, 3);
        return text && right && wrong.length ? { id: uid("b"), text, options: [right, wrong[0] || "", wrong[1] || "", wrong[2] || ""] } : null;
      }).filter(Boolean);
      // Always 20 questions and a target of 10, so a player can get ten wrong and still finish.
      if (bank.length < 20) return null;
      base.bank = bank.slice(0, 20); base.target = 10; base.perCorrect = 100; base.prize = 500; base.prize2 = 200; base.prize3 = 100; base.forfeit = 200; base.time = 120;
      return base;
    }
    if (r.type === "highlow") {
      const lowText = String(r.lowText || "").trim();
      const answers = (Array.isArray(r.answers) ? r.answers : [r.answer]).map((s: unknown) => String(s ?? "").trim()).filter(Boolean);
      if (!lowText || !answers.length) return null;
      base.lowText = lowText; base.answers = answers; base.highPoints = 1000; base.lowPoints = 500; base.ai = true; base.time = Math.max(base.time, 40);
      return base;
    }
    if (r.type === "tune") {
      const ask = ["song", "artist", "year", "film", "lyric"].includes(r.ask) ? r.ask : "song";
      const track = String(r.track || "").trim(), artist = String(r.artist || "").trim();
      if (!track || !artist) return null;
      const hit = await tuneLookup(`${track} ${artist}`, track, artist);
      if (!hit) { warnings.push(`No preview found for “${track}” by ${artist} (question dropped).`); return null; }
      let answers = (Array.isArray(r.answers) ? r.answers : [r.answer]).map((s: unknown) => String(s ?? "").trim()).filter(Boolean);
      const film = String(r.film || "").trim(), lyric = String(r.lyricLine || "").trim(), cue = String(r.cueLine || "").trim();
      if (ask === "song") { const clean = cleanTitle(hit.track); answers = [clean, ...answers.filter((a) => norm(a) !== norm(clean)), ...(norm(hit.track) !== norm(clean) ? [hit.track] : [])]; }
      if (ask === "artist") answers = [hit.artist, ...answers.filter((a) => norm(a) !== norm(hit.artist))];
      if (ask === "year") answers = [String(hit.year || r.year || "")].filter(Boolean);
      if (ask === "film") { if (!film) return null; answers = [film, ...answers.filter((a) => norm(a) !== norm(film))]; }
      if (ask === "lyric") { if (!lyric || !cue) return null; answers = [lyric, ...answers.filter((a) => norm(a) !== norm(lyric))]; base.cue = cue; }
      if (!answers.length) return null;
      base.text = ""; base.ask = ask; base.track = hit.track; base.artist = hit.artist; base.year = hit.year; base.film = film; base.answers = answers; base.tolerance = 1; base.ai = true; base.time = 30;
      base.media = { kind: "audio", url: hit.previewUrl, artwork: hit.artwork, start: 0, length: 15, credit: "Preview via Apple Music" };
      return base;
    }
    if (r.type === "club") {
      const answers = (Array.isArray(r.answers) ? r.answers : [r.answer]).map((s: unknown) => String(s ?? "").trim()).filter(Boolean);
      if (!answers.length) return null;
      base.answers = answers; base.pct = Math.min(99, Math.max(1, Math.round(+r.pct || 50))); base.ai = true; base.time = 30; base.media = { kind: "none" };
      const why = String(r.why ?? "").trim(); if (why) base.why = why.slice(0, 300); // one line of working, shown with the answer
      return base;
    }
    if (r.type === "conundrum") {
      // A Countdown Conundrum rides on the typed-answer question: nine scrambled letters, one word, marked exactly (no AI).
      const word = String((Array.isArray(r.answers) ? r.answers[0] : r.answer) ?? "").toUpperCase().replace(/[^A-Z]/g, "");
      const sorted = (x: string) => x.split("").sort().join("");
      let letters = String(r.letters ?? "").toUpperCase().replace(/[^A-Z]/g, "");
      if (word.length < 5 || word.length > 12) return null;
      if (!letters || letters === word || sorted(letters) !== sorted(word)) {
        letters = word;
        for (let tries = 0; tries < 50 && letters === word; tries++) letters = word.split("").map((c) => [Math.random(), c] as [number, string]).sort((x, y) => x[0] - y[0]).map((x) => x[1]).join("");
      }
      base.type = "text"; base.kind = "conundrum"; base.text = "Countdown Conundrum"; base.letters = letters; base.answers = [word]; base.ai = false; base.time = 60; base.media = { kind: "none" };
      const clue = String(r.clue ?? "").replace(/\s+/g, " ").trim().slice(0, 80); if (clue) base.clue = clue; // a small hint at the word, shown under the letters
      return base;
    }
    if (r.type === "dingbat") {
      const answers = (Array.isArray(r.answers) ? r.answers : [r.answer]).map((s: unknown) => String(s ?? "").trim()).filter(Boolean);
      const elements = (Array.isArray(r.elements) ? r.elements : []).slice(0, 8).map((e: any) => {
        const t = String(e?.t ?? e?.text ?? "").trim(); if (!t) return null;
        const num = (v: any, d: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number.isFinite(+v) ? +v : d));
        const out: any = { t: t.slice(0, 40), x: num(e?.x, 50, 0, 100), y: num(e?.y, 50, 0, 100), s: num(e?.s, 4, 1, 6) };
        if (e?.rot) out.rot = num(e.rot, 0, -180, 180);
        if (e?.flip === "h" || e?.flip === "v") out.flip = e.flip;
        if (["strike", "underline", "box", "outline"].includes(e?.style)) out.style = e.style;
        return out;
      }).filter(Boolean);
      if (!answers.length || !elements.length) return null;
      base.text = String(r.text || "Say what you see").trim(); base.answers = answers; base.elements = elements; base.ai = true; base.time = 45; base.media = { kind: "none" };
      return base;
    }
    if (r.type === "rhyme") {
      const text2 = String(r.text2 || "").trim(), answer1 = String(r.answer1 || "").trim(), answer2 = String(r.answer2 || "").trim();
      if (!text2 || !answer1 || !answer2) return null;
      base.text2 = text2; base.answer1 = answer1; base.answer2 = answer2; base.ai = true;
      return base;
    }
    if (r.type === "wheel") {
      const phrase = String(r.phrase || "").toUpperCase().replace(/[^A-Z0-9' &-]/g, "").replace(/\s+/g, " ").trim();
      const words = phrase.split(" ").filter(Boolean);
      if (!phrase || phrase.replace(/[^A-Z]/g, "").length < 4 || words.some((w) => w.length > 14) || phrase.length > 52) { warnings.push(`Dropped a Wheel of Fortune phrase that would not fit the board (${r.phrase}).`); return null; }
      base.text = phrase; base.phrase = phrase; base.category = String(r.category || "Phrase").trim().slice(0, 40); base.revealEvery = 4; base.startLetters = ""; base.ai = true; base.media = { kind: "none" };
      return base;
    }
    if (r.type === "smash") {
      const pictureAnswer = String(r.pictureAnswer || r.picture || "").trim(), clueAnswer = String(r.clueAnswer || "").trim();
      const sm = smashOf(pictureAnswer, clueAnswer);
      if (!pictureAnswer || !clueAnswer || sm.overlap < 2) { warnings.push(`Dropped an Answer Smash whose answers did not overlap (${pictureAnswer} + ${clueAnswer}).`); return null; }
      const pic = await wikiPicture(String(r.picture || pictureAnswer).trim(), used, true);
      if (!pic) { warnings.push(`No picture found for “${r.picture || pictureAnswer}”, so that Answer Smash was left out.`); return null; }
      base.media = { kind: "image", url: pic.url, source: pic.source, credit: `Wikipedia / Wikimedia Commons: ${r.picture || pictureAnswer}` };
      base.pictureAnswer = pictureAnswer; base.clueAnswer = clueAnswer; base.smash = sm.smash; base.ai = true;
      return base;
    }
    if (r.type === "pin" && r.mode === "area") {
      const tiles = (Array.isArray(r.tiles) ? r.tiles : []).map((s: unknown) => String(s ?? "").trim()).filter(Boolean).slice(0, 6);
      const answer = String(r.answer || "").trim();
      const ai = tiles.findIndex((t) => norm(t) === norm(answer));
      if (tiles.length < 3 || ai < 0) return null;
      const pics = await Promise.all(tiles.map((t) => wikiPicture(t, used)));
      const collage = tiles.map((title, i) => pics[i] ? { title, url: pics[i]!.url, credit: `Wikipedia / Wikimedia Commons: ${title}` } : null);
      if (!collage[ai]) { warnings.push(`No picture found for “${answer}”, so that spot-the-thing question was left out.`); return null; }
      const kept = collage.filter(Boolean) as any[];
      if (kept.length < 3) { warnings.push(`Too few pictures found for “${base.text}”, so it was left out.`); return null; }
      base.mode = "area"; base.collage = kept; base.answerIndex = kept.findIndex((t: any) => t.title === tiles[ai]); base.place = tiles[ai];
      base.media = { kind: "none" }; // the portal tiles the pictures into one and uploads it
      return base;
    }
    if (r.type === "pin") {
      const lat = +r.lat, lon = +r.lon;
      if (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
      // The map the question asked for, falling back to the world when it has none or the place is off its edge.
      let map = typeof r.region === "string" && r.region.trim() ? await locationMap(r.region.trim()) : null;
      let pt = map ? map.project(lat, lon) : null;
      if (!map || !pt || pt.x < 0.02 || pt.x > 0.98 || pt.y < 0.02 || pt.y > 0.98) {
        if (map) warnings.push(`“${r.place}” is off the edge of the ${map.name} map, so it is on the world map instead.`);
        else if (r.region) warnings.push(`No blank map of “${r.region}” could be found, so “${r.place}” is on the world map.`);
        map = world; pt = map ? map.project(lat, lon) : null;
      }
      if (!map || !pt) { warnings.push(`Could not fetch a map for “${r.place}”, so that question was left out.`); return null; }
      pinOnMap(base, map, pt, lat, +r.sizeKm || 300);
      base.place = String(r.place || "").trim();
      if (typeof r.info === "string" && r.info.trim()) base.info = r.info.trim().slice(0, 200);
      return base;
    }
    return null;
  }));

  const kept = questions.filter(Boolean);
  return { questions: kept, warnings };
}

async function generate(o: GenOpts) {
  const client = anthropic();
  const wantPictures = o.pictures;
  const typeList = o.types.length ? o.types : ["choice", "text"];
  // The portal asks for a big round in batches; this is what earlier batches already wrote.
  const avoid = o.avoid.length ? `Already used, in this quiz or in earlier quizzes the same host has run — do not repeat these facts, ask them another way, or reuse their answers as the answer to something else:\n${o.avoid.map((t) => "- " + t).join("\n")}` : "";
  // The host's own brief for the round outranks the topic line: "a sports round, but every
  // question about Harry Kane" means every question about Harry Kane.
  const brief = o.brief ? `\nThe host's brief for this round — follow it closely, it decides what every question is about:\n${o.brief}` : "";
  const prompt = `Write ${o.count} pub quiz questions.
Round: ${o.topic || "general knowledge"}${brief}
Difficulty: ${o.difficulty}${o.difficulty === "mixed" ? " (about 25% easy, 45% medium, 30% hard)" : ""}
Question types to use (mix them across the set): ${typeList.join(", ")}${typeList.includes("twenty") ? "\n\n" + twentyGuide() : ""}
Pictures round: ${wantPictures ? "yes — give roughly half the questions a picture, and use rightPicture for match questions" : "no pictures"}`;

  const plan = writerPlan(typeList, o.premium);
  // The long system prompt and the do-not-repeat list are the same for every batch of a
  // round, so they are marked cacheable: later batches read them at a fraction of the price.
  const params: Anthropic.MessageCreateParamsNonStreaming = {
    model: plan.model,
    max_tokens: 16000,
    system: [{ type: "text", text: WRITER_SYSTEM, cache_control: { type: "ephemeral" } }],
    output_config: { effort: "medium" },
    messages: [{ role: "user", content: avoid ? [{ type: "text", text: avoid, cache_control: { type: "ephemeral" } }, { type: "text", text: prompt }] : prompt }],
  };
  if (o.web && plan.web) params.tools = [{ type: "web_search_20260209", name: "web_search", max_uses: plan.searches }];

  const msg = await ask(client, params);
  const usage = usageOf(msg, plan.model);
  const out = extractJson(textOf(msg));
  const raw: any[] = Array.isArray(out?.questions) ? out.questions : [];
  if (!raw.length) throw new Error("The AI did not write any questions. Try a broader topic.");

  const { questions: kept, warnings } = await finishRaw(raw, o.count, o.usedPictures, wantPictures);
  if (!kept.length) throw new Error("None of the AI's questions were usable. Try again.");
  return { questions: kept, warnings, searched: !!(o.web && plan.web), usage };
}

// ---------------------------------------------------------------- fact-checking
const CHECK_SYSTEM = `You are the independent fact-checker for a pub quiz. The questions were written by someone else, possibly by an AI. For each question, decide whether the marked answer is correct and the question is fair to ask a room of players who answer quickly on their phones.

Use web search to confirm anything you are not completely certain of — especially numbers, dates, records, "first", "most", "current" and anything that may have changed recently. Do not take the quiz's answer on trust; check it.

Verdicts:
- "ok": the marked answer is correct and it is the one clear answer.
- "doubt": probably fine, but something is worth the host's look — a second defensible answer, a wrong option that is arguably right, a fact that sources disagree on or that may be out of date, wording that could be read two ways, or an item in an order/match set you could not confirm.
- "wrong": the marked answer is incorrect, the order or a pairing is wrong, an item is in the wrong category, a Wipeout "right" answer does not fit or a "wrong" one does, or the question cannot be answered as written.

Be exacting but not pedantic: a pub quiz accepts common knowledge and ordinary rounding. For each question write a note of one or two plain sentences saying what you checked and, if there is a problem, what is wrong and what it should be. When you know the correct answer, give it in "fix".

Reply with JSON only: {"checks":[{"id":"...","verdict":"ok|doubt|wrong","note":"...","fix":"optional corrected answer"}]}`;

async function verifyQuestions(items: { id: string; summary: string }[], premium = false) {
  const model = premium ? OPUS : SONNET;
  const msg = await ask(anthropic(), {
    model,
    max_tokens: 8000,
    system: [{ type: "text", text: CHECK_SYSTEM, cache_control: { type: "ephemeral" } }],
    output_config: { effort: "medium" },
    tools: [{ type: "web_search_20260209", name: "web_search", max_uses: premium ? 10 : 6 }],
    messages: [{ role: "user", content: "Check these questions:\n\n" + items.map((i) => `[id ${i.id}]\n${i.summary}`).join("\n\n") }],
  });
  const out = extractJson(textOf(msg));
  const checks: Record<string, { verdict: string; note: string; fix?: string }> = {};
  for (const c of out?.checks || []) {
    if (typeof c?.id !== "string" || !items.some((i) => i.id === c.id)) continue;
    const verdict = ["ok", "doubt", "wrong"].includes(c.verdict) ? c.verdict : "doubt";
    checks[c.id] = { verdict, note: String(c.note || "").slice(0, 600), ...(c.fix ? { fix: String(c.fix).slice(0, 200) } : {}) };
  }
  return { usage: usageOf(msg, model), checks };
}

const REVIEW_SYSTEM = `You are the quiz editor for a live pub quiz night in the North East of England (Newcastle and Sunderland; football banter favours Newcastle). The host hand-writes Kahoot quiz nights and is picky. You review one round of a quiz built automatically and say, question by question, what is wrong, so bad questions can be replaced before the night.

The host's standards:
- It is a test of knowledge and thinking, not of how fast you can click the obviously right answer. When people get one wrong it should usually be because they didn't know it. Nursery-level or instantly obvious questions (how many legs a spider has, what animal Peppa is, what you win for second place, what cheese is on a Margherita, who makes the iPhone) are too easy.
- The range is: easy if you know it, challenging but guessable, and "wow, how did you get that?". Across the night about a third easy-if-you-know-it, just under half challenging but guessable, and a fifth hard.
- At least 15% of questions should make people say "Well I never knew that!" or "Is that really true?": a surprising, counter-intuitive, funny or delightful fact that is fun to reveal. Examples: Bob Dylan won the Nobel Prize in Literature; Love Is All Around was originally by The Troggs; Olympic gold medals are mostly silver; Cleopatra lived closer to the Moon landings than to the building of the pyramids; Sir Nils Olav is a penguin.
- Clues never give the answer away: not the answer, part of it, or an obvious alias of it in the question ("1997: two enemies swap faces" gives away Face/Off; "Which board game? Ladders" gives away Snakes and Ladders).
- Wrong options are plausible: the same kind of thing, similar-sounding or about a similar subject (for Hot Fuzz: Hot Pursuit, Let's Be Cops, Beverly Hills Cop III; for Zulu: 300, Hacksaw Ridge, Starship Troopers). Within a quick-fire game the same answers must not keep coming back as options, or later rows become a clicking contest.
- A mixed round is truly mixed: never several questions of the same shape (which flag, which organ, which company makes it, what currency, capital of, which monarch) or on the same subject.
- Questions are full, natural sentences ("What currency is used in India?", not "Which currency? India").
- North East facts every local knows (Geordie words, the Great North Run, the Angel of the North) are giveaways for this crowd.
- Music rounds are about songs, singers, bands, albums, release dates, chart records, covers, real names. Not musicals.
- Facts must be right and current. If the marked answer is wrong, disputed, out of date, or another answer is defensible, say so.
- Every question stands on its own: flag "wording" when it leans on context the player hasn't got ("Who scored the winner in the 2010 final?" — which final? "Which school did Catherine attend?" — which Catherine?).
- Two items that overlap (one row's question names another row's answer, two questions on the same person or event) are "repetitive".
- Blockbusters rows are answered by typing, with no options shown: flag "wording" on any Blockbusters row that only works with its options ("Which of these…"), and "weak_options" on one whose answer is a number or too long to type quickly.

For EVERY item, give:
- "level": your honest difficulty for this room: "easy", "medium" or "hard".
- "wow": true only for a genuine "well I never knew that" item.
- "flags": any of "too_easy", "giveaway", "repetitive" (same shape, subject or answer as another question in this round or in the other rounds listed), "weak_options", "wording", "fact", "off_topic", "local". Empty if it is good.
- "note": one short plain sentence when flagged, saying what is wrong.
- "rewrite": it must ask for EXACTLY the same answer, with the same options, and never change what the question is asking; give one only when the question is good but its wording is the problem (terse, clumsy, or a giveaway that rewording removes): the improved question text, same answer, same options. Otherwise omit.

Rows of The Chase, King of the Hill, Hot Potato and Blockbusters are quick-fire questions read out one after another: they are general knowledge in a general round, or on the round's subject when the game sits inside a subject round, so judge each row on its own merits and only flag "off_topic" when a row inside a subject round is plainly off that subject.

Only One lists are a different game: every player still in must give a DIFFERENT answer from the list, so the challenge is being unique, not knowing the answer. Well-known closed lists are ideal (signs of the zodiac, members of Take That, Premier League clubs, the host's own examples), and so is local knowledge like Newcastle managers. Flag a list only if it is wrong or incomplete (check against the full list given), open-ended, or so obscure that most of the room cannot name even one.

Game-show items (Wheel of Fortune phrases, Catchphrase clips, Draw It, 20 Questions, Answer Smash, Rhyme Time, Dingbats, Name That Tune, Picture Reveal) are judged on whether they are fun and fair for the room, not on "wow".

Then judge the round as a whole: "score" 1 to 5 (5 = the host would be proud of it), and a "summary" of 2 or 3 plain sentences on its quality, difficulty and variety.

Reply with JSON only: {"round":{"score":4,"summary":"..."},"items":[{"id":"...","level":"medium","wow":false,"flags":[],"note":"","rewrite":""}]}`;

async function reviewRound(round: any, items: any[], others: string[]) {
  const model = OPUS;
  const lines = items.map((i) => `[${i.id}] (${i.type}${i.game ? ", row of " + i.game : ""}${i.rated ? ", rated " + i.rated : ""}) ${i.text} => ${i.answer}${i.other ? "  | " + i.other : ""}`);
  // The verdicts come back through a tool call, so they are always well-formed JSON (free text broke on a stray quote).
  const REPORT_TOOL = {
    name: "report", description: "Report the review of this round.",
    input_schema: { type: "object", required: ["round", "items"], properties: {
      round: { type: "object", required: ["score", "summary"], properties: { score: { type: "integer" }, summary: { type: "string" } } },
      items: { type: "array", items: { type: "object", required: ["id", "level", "wow", "flags"], properties: {
        id: { type: "string" }, level: { type: "string", enum: ["easy", "medium", "hard"] }, wow: { type: "boolean" },
        flags: { type: "array", items: { type: "string" } }, note: { type: "string" }, rewrite: { type: "string" } } } },
    } },
  };
  const msg = await ask(anthropic(), {
    model, max_tokens: 16000,
    system: [{ type: "text", text: REVIEW_SYSTEM, cache_control: { type: "ephemeral" } }],
    tools: [REPORT_TOOL as any], tool_choice: { type: "tool", name: "report" },
    messages: [{ role: "user", content: `Round: ${String(round.title || "").slice(0, 80)}\nWhat the round is about: ${String(round.about || "").slice(0, 400)}\n\nQuestions already in the OTHER rounds of this quiz (for repetition):\n${others.join("\n") || "(none)"}\n\nReview these items:\n${lines.join("\n")}` }],
  });
  const call = (msg.content as any[]).find((b) => b.type === "tool_use");
  let out: any = call?.input || null;
  if (!out) { try { out = extractJson(textOf(msg)); } catch { out = {}; } }
  out = out || {};
  const FLAGS = ["too_easy", "giveaway", "repetitive", "weak_options", "wording", "fact", "off_topic", "local"];
  const verdicts: Record<string, any> = {};
  for (const v of Array.isArray(out.items) ? out.items : []) {
    const id = String(v?.id || ""); if (!items.some((i) => i.id === id)) continue;
    verdicts[id] = { level: ["easy", "medium", "hard"].includes(v.level) ? v.level : "medium", wow: v.wow === true, flags: (Array.isArray(v.flags) ? v.flags : []).map(String).filter((x: string) => FLAGS.includes(x)), note: String(v.note || "").slice(0, 300), ...(v.rewrite ? { rewrite: String(v.rewrite).slice(0, 300) } : {}) };
  }
  return { usage: usageOf(msg, model), round: { score: Math.max(1, Math.min(5, Math.round(+out.round?.score || 3))), summary: String(out.round?.summary || "").slice(0, 800) }, verdicts };
}

// ---------------------------------------------------------------- handler
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  try {
    const body = await req.json().catch(() => ({}));
    const { action, password } = body;

    if (action === "demo_sample") {
      // The public demo (no sign-in): a few random bank questions of each type asked for, { types: { choice: 3, … } }.
      // Read-only: nothing is stamped used, so a demo never takes a question out of stock.
      const want = body.types && typeof body.types === "object" ? body.types : {};
      const out: any[] = [];
      for (const [t, n0] of Object.entries(want).slice(0, 30)) {
        const n = Math.max(0, Math.min(5, Math.floor(+(n0 as number) || 0)));
        const game = RACE_GAMES[t] ? t : "", from = game ? "race" : t;
        if (!n || !/^[a-z]+$/.test(from)) continue;
        const rows: any[] = (await rest(`rpc/quiz_bank_random`, { method: "POST", body: JSON.stringify({ t: from, n }) })) || [];
        for (const r of rows) {
          const q = r && typeof r === "object" && "quiz_bank_random" in r ? r.quiz_bank_random : r;
          if (!q || typeof q !== "object") continue;
          const c = game ? raceToGame(q, game) : JSON.parse(JSON.stringify(q));
          delete c.used; delete c.passed;
          if (c.type === "race") Object.assign(c, { perCorrect: 100, prize: 500, prize2: 200, prize3: 100, forfeit: 200 });
          c.id = "q_" + crypto.randomUUID().replace(/-/g, "").slice(0, 8);
          out.push({ type: t, question: c });
        }
      }
      return json({ questions: out });
    }

    // Natural voice (no sign-in): { text, voice } -> { url } of an MP3 read by Cloudflare Workers AI (Deepgram Aura-2). Every line is kept in the public
    // quiz-media bucket under tts/<hash>.mp3, so the same sentence is only ever generated once; the browser works out the same hash and goes straight
    // to the file when it is already there. No CF_AI_TOKEN set yet -> 501 and the pages fall back to the device's own voice.
    if (action === "tts") {
      const text = String(body.text || "").replace(/\s+/g, " ").trim().slice(0, 400), voice = String(body.voice || "pandora");
      if (!text || !TTS_VOICES.includes(voice)) return json({ error: "Nothing to say." }, 400);
      try {
        const path = `tts/${await sha16(`a2|${voice}|${text}`)}.mp3`, have = await storageExists(path); if (have) return json({ url: have, cached: true });
        const now = Date.now(); ttsRecent = ttsRecent.filter((t) => now - t < 60_000); if (ttsRecent.length >= 40) return json({ error: "Too many new lines at once." }, 429); ttsRecent.push(now);
        // lines made while playing have a budget of their own, so the month's spend cannot run past what was agreed
        const sf = `${SUPA_URL}/storage/v1/object/${BUCKET}/tts/_bank.json`, sh = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` };
        let sst: any = {}; try { const rr = await fetch(sf, { headers: sh }); if (rr.ok) sst = await rr.json(); } catch {}
        if ((sst.live || 0) + text.length > LIVE_TOTAL) return json({ error: "The voice budget is used up." }, 402);
        const made = await ttsMake(text, voice);
        if (!made.cached) { sst.live = (sst.live || 0) + text.length; try { await storagePut("tts/_bank.json", new TextEncoder().encode(JSON.stringify(sst)), "audio/mpeg"); } catch {} }
        return json({ url: made.url });
      } catch (e: any) { return json({ error: String(e?.message || e) }, e?.status || 502); }
    }
    // The speech bank (no sign-in; it only ever makes the games' own lines, in the plan's order, within a budget, so calling it often costs nothing extra): { } -> makes up to 36 lines that are
    // not kept yet and says where it stands. A scheduled job calls it until it says done. The counts live in tts/_bank.json (today's characters, all characters since the start, the stages finished,
    // the cursors into the bank's questions). Done: "budget" (today's or the total budget is used), "complete" (everything is kept), "quota"/"busy" (Cloudflare refused for now; not remembered).
    if (action === "tts_bank") {
      const day = new Date().toISOString().slice(0, 10), file = `${SUPA_URL}/storage/v1/object/${BUCKET}/tts/_bank.json`, hdr = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` };
      let st: any = { day, chars: 0, made: 0, stopped: "", total: 0, totalMade: 0, done: {}, cur: {} };
      try { const r = await fetch(file, { headers: hdr }); if (r.ok) { const j = await r.json(); st = { ...st, ...j, done: j.done || {}, cur: j.cur || {} }; if (j.day !== day) { st.day = day; st.chars = 0; st.made = 0; st.stopped = ""; } } } catch {}
      let saveErr = ""; const save = async () => { try { await storagePut("tts/_bank.json", new TextEncoder().encode(JSON.stringify(st)), "audio/mpeg"); } catch (e: any) { saveErr = String(e?.message || e).slice(0, 200); } };
      const reply = (done: string, made = 0) => json({ done, made, saveErr, chars: st.chars, madeToday: st.made, cap: BANK_DAY, total: st.total, totalCap: BANK_TOTAL, stagesDone: Object.keys(st.done).length });
      if (st.stopped) return reply(st.stopped);
      if (st.chars >= BANK_DAY || st.total >= BANK_TOTAL) { st.stopped = "budget"; await save(); return reply("budget"); }
      const kept = await keptNames(), todo: string[] = [], seen = new Set<string>(), commit: Array<() => void> = []; let exhausted = true;
      const want = async (lines: string[]) => { let n = 0; for (const l of lines) { const text = lineNorm(l); if (!text || seen.has(text)) continue; seen.add(text); if (kept.has(await lineKey(text))) continue; todo.push(text); n++; } return n; };
      for (const sg of await planStages()) {
        if (st.done[sg.id]) continue;
        if (sg.page) {
          const ck = sg.ck || sg.id; let cur = st.cur[ck] || null;
          if (cur?.end) { st.done[sg.id] = true; continue; }
          const p = await sg.page(cur); await want(p.lines);
          const id = sg.id, once = !!sg.once, c2 = p.cur; commit.push(() => { st.cur[ck] = c2; if (c2.end || once) st.done[id] = true; });
          if (todo.length >= 36) { exhausted = false; break; } continue;
        }
        const lines = await sg.lines!(); const n = await want(lines);
        if (!n) { st.done[sg.id] = true; continue; }
        if (todo.length >= 36) { exhausted = false; break; }
      }
      let made = 0, chars = 0, stop = ""; const t0 = Date.now(), batch = todo.slice(0, 36);
      for (let i = 0; i < batch.length && !stop && Date.now() - t0 < 100_000; i += 6) {
        await Promise.all(batch.slice(i, i + 6).map(async (text) => {
          if (stop || st.chars + chars + text.length > BANK_DAY || st.total + chars + text.length > BANK_TOTAL) { if (!stop) stop = "budget"; return; }
          try { const r = await ttsMake(text, "pandora"); if (!r.cached) { made++; chars += text.length; } kept.add(await lineKey(text)); }
          catch (e: any) { const m = String(e?.message || e); if (/daily free allocation|neurons|quota/i.test(m)) stop = "quota"; else if (e?.status === 501) stop = "off"; else if (/rate|too many|429|busy/i.test(m)) stop = "busy"; }
        }));
      }
      st.chars += chars; st.made += made; st.total += chars; st.totalMade += made;
      if (!stop && batch.length >= todo.length) for (const c of commit) c(); // the cursors move on only once everything from the pages was made
      const done = stop || (exhausted && !todo.length ? "complete" : "");
      if (done === "budget" || done === "complete") st.stopped = done; await save();
      return reply(done, made);
    }
    // Is a game's speech ready? { lines: [...] } -> how many of those lines are already kept (the pop-up before a quiz uses this), and whether the usual lines and the scores are done.
    if (action === "tts_ready") {
      const lines: string[] = (Array.isArray(body.lines) ? body.lines : []).slice(0, 3000).map((x: unknown) => lineNorm(String(x))).filter(Boolean);
      const kept = await keptNames(body.fresh === true), uniq = [...new Set(lines)], miss: string[] = [];
      for (const l of uniq) if (!kept.has(await lineKey(l))) miss.push(l);
      let basics = false; try { const r = await fetch(`${SUPA_URL}/storage/v1/object/${BUCKET}/tts/_bank.json`, { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } }); if (r.ok) { const j = await r.json(); basics = !!(j.done?.basics && j.done?.scores); } } catch {}
      return json({ total: uniq.length, have: uniq.length - miss.length, missing: miss.slice(0, 8), basics });
    }
    // Where the bank has got to (for the daily check): characters made, an estimate of what that costs, the stages finished.
    if (action === "tts_status") {
      let st: any = {}; try { const r = await fetch(`${SUPA_URL}/storage/v1/object/${BUCKET}/tts/_bank.json`, { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } }); if (r.ok) st = await r.json(); } catch {}
      const kept = await keptNames(true), plan = await planStages();
      return json({ day: st.day, today: st.chars || 0, total: st.total || 0, totalCap: BANK_TOTAL, dayCap: BANK_DAY, estCostUSD: Math.round(((st.total || 0) * 0.03) ) / 1000, kept: kept.size, bytes: bankKept?.bytes || 0, stagesDone: Object.keys(st.done || {}).length, stagesTotal: plan.length, nextStages: plan.filter((s) => !(st.done || {})[s.id]).slice(0, 6).map((s) => s.label), stopped: st.stopped || "" });
    }

    // Taskmaster: a phone sends its photo for a task (no sign-in). code is the game's code (or a warm-up's), key the
    // task's question id. A JPEG of at most 1.2 MB; the phone shrinks it first. A retake replaces the earlier one.
    if (action === "task_photo") {
      const code = String(body.code || "").toUpperCase(), key = String(body.key || ""), pid = String(body.pid || "");
      if (!TASK_CODE.test(code) || !TASK_KEY.test(key) || !/^p_[a-z0-9]{6,12}$/.test(pid)) return json({ error: "Bad photo." }, 400);
      const m = String(body.image || "").match(/^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/);
      if (!m) return json({ error: "The photo needs to be a JPEG." }, 400);
      const bin = atob(m[1]); if (bin.length > 1_200_000) return json({ error: "That photo is too big." }, 413);
      const bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return json({ error: "That isn't a JPEG photo." }, 400);
      const r = await fetch(`${SUPA_URL}/storage/v1/object/${TASK_BUCKET}/${code}/${key}/${pid}.jpg`, { method: "POST", headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "image/jpeg", "x-upsert": "true", "cache-control": "no-cache" }, body: bytes });
      if (!r.ok) return json({ error: "The photo could not be saved: " + (await r.text()).slice(0, 200) }, 500);
      return json({ ok: true });
    }

    // Warm-up games (no sign-in): a quiz with settings.warmup = { code, open, until, season, forQuiz } is played by
    // anyone with the code, on their own device, against three bots, until the `until` time. One row per device
    // (its player id) per season goes into quiz_warmup_plays when the game ends, so each device plays once a season;
    // refreshing the warm-up for a later quiz starts a new season (a fresh scoreboard). Bots are never written.
    if (action === "play_open") {
      // "Play on my phone" for anyone with the link: a quiz its owner has shared (settings.share) is handed over so a phone can run it
      // warm-up style, against bots, with nothing saved. Not shared, or an unknown id, gets nothing.
      const id = String(body.id || "");
      if (!UUID_RE.test(id)) return json({ error: "That isn't a quiz link." }, 400);
      const q = (await rest(`quiz_quizzes?id=eq.${id}&select=id,title,settings,questions`))?.[0];
      if (!q || q.settings?.share !== true) return json({ error: "This quiz isn't shared for play. Ask whoever sent the link to share it again." }, 403);
      return json({ quiz: { id: q.id, title: q.title, settings: q.settings, questions: q.questions } });
    }
    // Best of 15 and the Music quiz (best15.html): every question is multiple choice (A, B, C, D), drawn from the bank on the spot. No sign-in.
    // b15_cats lists the categories that still have enough unused multiple-choice questions; b15_draw hands back 15 for a category (or, with mode "music",
    // a mix of music clips (name the song, the artist or the film) and music questions), a few spares for "swap the question", each with its options already
    // shuffled and the right one marked; b15_retire stamps a question used when it is SHOWN, so it never comes up again in this game or in a quiz.
    const MUSIC_CATS = ["Pop music", "Song lyrics", "Boy bands and girl groups", "Musicals", "Classical music", "Christmas songs", "UK number ones", "The Beatles", "One-hit wonders", "Eurovision", "Rock music", "Valentine's Day and love songs", "Halloween music"];
    const mcShuf = <T,>(a: T[]): T[] => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    const mcBad = (x: any) => !x || x.used || x.tooEasy || x.giveaway || x.doubt || x.passed || (x.media && x.media.kind && x.media.kind !== "none");
    const mcChoice = (x: any) => { // a bank multiple-choice item as { id, t, o, c }
      const opts: any[] = (x.options || []).filter((o: any) => o && String(o.text || "").trim());
      if (opts.length < 3 || opts.length > 5 || !x.text || String(x.text).length > 240) return null;
      const right = opts.find((o: any) => o.id === x.correct); if (!right) return null;
      const o = mcShuf(opts).slice(0, 4); if (!o.includes(right)) o[Math.floor(Math.random() * o.length)] = right;
      return { id: x.id, type: "choice", t: String(x.text), o: o.map((v: any) => String(v.text)), c: o.indexOf(right), lv: x.difficulty || "" };
    };
    const mcClean = (t: string) => String(t || "").replace(/\s*[\(\[][^\)\]]*[\)\]]/g, "").replace(/\s+-\s+.*$/, "").replace(/\s+/g, " ").trim();
    const mcMix = (pool: any[], want: number) => { // a mix of easy, medium and hard
      const p = mcShuf(pool), pick: any[] = [], take = (lv: string, n: number) => { for (const x of p) { if (n <= 0) break; if (x.lv === lv && !pick.includes(x)) { pick.push(x); n--; } } };
      const e = Math.round(want / 3), h = Math.round(want * 0.27); take("easy", e); take("hard", h); take("medium", want - e - h);
      for (const x of p) { if (pick.length >= want) break; if (!pick.includes(x)) pick.push(x); }
      return pick;
    };
    if (action === "b15_cats") {
      const counts: any[] = await restAll("quiz_bank_counts?select=type,category,used,n&type=eq.choice&used=eq.false&order=category");
      const by: Record<string, number> = {}; for (const c of counts) if (c.category) by[c.category] = (by[c.category] || 0) + c.n;
      return json({ categories: Object.entries(by).filter(([, n]) => n >= 30).map(([name, n]) => ({ name, n })).sort((a, b) => a.name.localeCompare(b.name)) });
    }
    if (action === "b15_draw") {
      const music = body.mode === "music", want = Math.min(Math.max(+body.n || 15, 1), 20), spares = Math.min(Math.max(body.spares === undefined ? 6 : +body.spares || 0, 0), 10);
      const cat = String(body.category || "").slice(0, 80);
      if (!music && !cat) return json({ error: "Which category?" }, 400);
      const quote = (x: string) => '"' + x.split("\\").join("\\\\").split('"').join('\\"') + '"';
      const cats = music ? MUSIC_CATS : [cat];
      const rows: any[] = (await rest("quiz_bank?type=eq.choice&used=is.false&category=in.(" + encodeURIComponent(cats.map(quote).join(",")) + ")&select=q&limit=500")) || [];
      let ch = rows.map((r) => r.q).filter((x) => !mcBad(x)).map(mcChoice).filter(Boolean) as any[];
      let out: any[] = [];
      // Speech already saved comes first: questions whose every line is kept play with no wait, so draw from those whenever there are enough of them.
      const kept = await keptNames();
      const isV = async (lines: string[]) => { for (const l of lines) if (!kept.has(await lineKey(lineNorm(l)))) return false; return true; };
      const qLines = (x: any) => [x.t, ...x.o.map((o: string) => `${o}.`), `The answer was ${x.o[x.c]}.`];
      { const vo: any[] = []; for (const x of ch) if (await isV(qLines(x))) vo.push(x); if (vo.length >= (music ? 14 : want + spares)) ch = vo; }
      if (music) {
        // clips: name the song, the artist, the film. The wrong options are the answers of other clips of the same kind.
        const SEL = "select=id,lv:difficulty,ask:q->>ask,ans:q->answers->>0,url:q->media->>url,len:q->media->>length&order=pos";
        const parts = await Promise.all([["song", 396], ["artist", 607], ["film", 174]].map(async ([k, n]) => (await rest("quiz_bank?type=eq.tune&used=is.false&q->>ask=eq." + k + "&" + SEL + "&limit=200&offset=" + Math.floor(Math.random() * Math.max(1, (n as number) - 200))) ) || []));
        let tr: any[] = parts.flat();
        tr = tr.filter((x) => x.url && x.ans && ["song", "artist", "film"].includes(x.ask) && mcClean(x.ans).length >= 2 && mcClean(x.ans).length <= 40);
        const TXT: Record<string, string> = { song: "Name this song.", artist: "Who is the artist?", film: "Which film is this music from?" };
        const clips: any[] = [];
        for (const kind of ["song", "artist", "film"]) {
          const pool = tr.filter((x) => x.ask === kind), n = Math.round((want + spares) * 0.6 / 3);
          for (const x of mcMix(pool.map((p) => ({ ...p, lv: p.lv })), n)) {
            const right = mcClean(x.ans), wrong = mcShuf(pool.filter((y) => y.id !== x.id && mcClean(y.ans).toLowerCase() !== right.toLowerCase()).map((y) => mcClean(y.ans))).filter((v, i, a) => a.indexOf(v) === i).slice(0, 3);
            if (wrong.length < 3) continue;
            const o = mcShuf([right, ...wrong]);
            clips.push({ id: x.id, type: "tune", kind, t: TXT[kind], o, c: o.indexOf(right), lv: x.lv || "", url: x.url, len: +x.len || 15 });
          }
        }
        const vc: any[] = []; for (const x of clips) if (await isV(qLines(x))) vc.push(x);
        const useClips = vc.length >= Math.round(want * 0.6) + Math.round(spares * 0.6) ? vc : clips;
        const nClips = Math.min(useClips.length, Math.round(want * 0.6)), nCh = want - nClips;
        const mainClips = mcShuf(useClips).slice(0, nClips + Math.round(spares * 0.6)), mainCh = mcMix(ch, nCh + spares - Math.round(spares * 0.6));
        const all = mcShuf([...mainClips.slice(0, nClips), ...mainCh.slice(0, nCh)]);
        const sp = [...mainClips.slice(nClips), ...mainCh.slice(nCh)];
        if (all.length < want) return json({ error: "Not enough music questions left." }, 409);
        return json({ category: "Music quiz", questions: all, spares: mcShuf(sp).slice(0, spares) });
      }
      if (ch.length < want + spares) return json({ error: "Not many questions left in " + cat + ". Try another category." }, 409);
      const pick = mcMix(ch, want + spares);
      return json({ category: cat, questions: mcShuf(pick.slice(0, want)), spares: pick.slice(want) });
    }
    if (action === "b15_retire") {
      const ids = (Array.isArray(body.ids) ? body.ids : []).map((x: unknown) => String(x)).filter((x: string) => /^[A-Za-z0-9_-]{3,40}$/.test(x)).slice(0, 25);
      if (!ids.length || body.test === true) return json({ ok: true, retired: 0 });
      const hits: any[] = (await rest("quiz_bank?type=in.(choice,tune)&used=is.false&id=in.(" + ids.map((x: string) => '"' + x + '"').join(",") + ")&select=id,type,category,difficulty,q")) || [];
      const now = new Date().toISOString();
      for (const r of hits) r.q.used = { game: "best15", at: now };
      if (hits.length) await rest("quiz_bank?on_conflict=id", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(hits.map((r) => ({ id: r.id, type: r.type, category: String(r.category || ""), difficulty: String(r.difficulty || ""), used: true, q: r.q, updated_at: now }))) });
      return json({ ok: true, retired: hits.length });
    }
    // The Box Clever game pool (tvbox/games, played on the Fire TV by Box2p and in the phone app): no sign-in. A device claims a game when it
    // starts it and marks it played when it ends; every device then skips games claimed or played anywhere else. Nothing about the players is kept.
    if (action === "pool_state" || action === "pool_claim" || action === "pool_done" || action === "pool_reset") {
      const pool = String(body.pool || "BOX2P").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12) || "BOX2P";
      const game = String(body.game || "").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 12), dev = String(body.dev || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40);
      if (action === "pool_claim" || action === "pool_done") {
        if (!/^g\d{2,3}$/.test(game) || !dev) return json({ error: "Which game, and which device?" }, 400);
        const mine = (await rest("quiz_box_pool?pool=eq." + pool + "&game=eq." + game + "&select=dev,state"))?.[0];
        if (action === "pool_claim") {
          if (mine && mine.dev !== dev) return json({ ok: false, taken: true, state: mine.state }); // another device has it: choose another
          if (!mine) await rest("quiz_box_pool", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ pool, game, dev, state: "claimed" }) });
          return json({ ok: true });
        }
        // done: played (or dropped). Whoever finishes it, the game is used up.
        const row = { pool, game, dev: mine?.dev || dev, state: "played", played_at: new Date().toISOString() };
        await rest("quiz_box_pool?on_conflict=pool,game", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(row) });
        return json({ ok: true });
      }
      if (action === "pool_reset") { // the host starts the pool again (needs the host password)
        if (!HOST_PW || body.password !== HOST_PW) return json({ error: "Wrong password." }, 401);
        await rest("quiz_box_pool?pool=eq." + pool + (body.claimsOnly === true ? "&state=eq.claimed" : ""), { method: "DELETE" }); // claimsOnly: let go of games started but not played (the ones played stay played)
        return json({ ok: true });
      }
      const rows: any[] = (await rest("quiz_box_pool?pool=eq." + pool + "&select=game,dev,state&limit=1000")) || [];
      return json({ played: rows.filter((r) => r.state === "played").map((r) => r.game), claimed: rows.filter((r) => r.state === "claimed").map((r) => ({ game: r.game, dev: r.dev })) });
    }
    if (action === "warmup_open" || action === "warmup_check" || action === "warmup_save" || action === "warmup_start") {
      const code = String(body.code || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 16); // a code is up to 12, TEST in front makes 16
      if (code.length < 3) return json({ error: "That's not a warm-up code." }, 400);
      // TEST in front of a warm-up's code (TESTWARMUP): the host trying it. Play as often as you like, nothing is saved,
      // it never closes. TESTWARMUP with no warm-up coded WARMUP tries the latest warm-up.
      const TEST = code.startsWith("TEST") && code.length > 4, real = TEST ? code.slice(4) : code;
      let found: any[] = (await rest(`quiz_quizzes?settings->warmup->>code=eq.${real}&select=id,title,settings,questions&order=updated_at.desc&limit=12`)) || [];
      if (!found[0] && TEST && real === "WARMUP") found = (await rest(`quiz_quizzes?settings->warmup=not.is.null&select=id,title,settings,questions&order=updated_at.desc&limit=1`)) || [];
      // Several warm-ups can share a code, one a week (settings.warmup.from … until). Take the one whose window holds now;
      // for a late save, the one the game was played in; between weeks, the one that has just closed; else the next to open.
      const msOf = (s: unknown) => typeof s === "string" && !isNaN(Date.parse(s)) ? Date.parse(s) : null;
      const fromOf = (q: any) => msOf(q?.settings?.warmup?.from), untilOf = (q: any) => msOf(q?.settings?.warmup?.until), nowMs = Date.now();
      const inWindow = found.filter((q) => (fromOf(q) ?? -Infinity) <= nowMs && nowMs < (untilOf(q) ?? Infinity));
      const closedOnes = found.filter((q) => untilOf(q) != null && untilOf(q)! <= nowMs).sort((x, y) => untilOf(y)! - untilOf(x)!);
      const toCome = found.filter((q) => (fromOf(q) ?? -Infinity) > nowMs).sort((x, y) => fromOf(x)! - fromOf(y)!);
      const byId = action === "warmup_save" && UUID_RE.test(String(body.quizId || "")) ? found.find((q) => q.id === body.quizId) : null;
      // a TEST code can ask for one week of a weekly series (?wk=4 on the warm-up link), to try it before it opens
      const wantWeek = TEST && +body.week ? found.find((q: any) => +q?.settings?.warmup?.week === +body.week) : null;
      const quiz = byId || wantWeek || inWindow[0] || (TEST ? toCome[0] : null) || closedOnes[0] || toCome[0] || found[0];
      if (!quiz?.settings?.warmup) return json({ error: "No warm-up game has that code." }, 404);
      const wu = quiz.settings.warmup, until = wu.until && !isNaN(Date.parse(wu.until)) ? Date.parse(wu.until) : null;
      const season = String(wu.season || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40);
      const opensAt = fromOf(quiz), notYet = !!opensAt && nowMs < opensAt;
      const ended = !!until && Date.now() >= until;
      const nextOpens = ended && toCome[0] ? new Date(fromOf(toCome[0])!).toISOString() : null; // between weeks: when the next one opens
      const open = TEST || (wu.open !== false && !ended && !notYet);
      const boardCode = TEST ? String(wu.code || "").toUpperCase().replace(/[^A-Z0-9]/g, "") : code; // a test game reads the real scoreboard
      const pidOk = (p: unknown) => typeof p === "string" && /^p_[a-z0-9]{6,12}$/.test(p) && !p.startsWith("p_bot");
      if (action === "warmup_start") {
        // A phone says a go has begun (fresh: true) or is still going (a ping every ~20 s). Only the host ever reads it (warmup_live).
        // A test game, a closed warm-up and bots write nothing; a bad ping is dropped quietly (it must never trouble the game).
        const pl = body.player && typeof body.player === "object" ? body.player : {}, pg = body.progress && typeof body.progress === "object" ? body.progress : {};
        if (TEST || !open || !pidOk(pl.pid)) return json({ ok: true, skipped: true });
        const now = new Date().toISOString();
        const row: Record<string, unknown> = {
          code, season, quiz_id: quiz.id, pid: pl.pid, game_code: String(body.game?.code || "").replace(/[^A-Z0-9]/g, "").slice(0, 12),
          name: String(pl.name || "Player").replace(/\s+/g, " ").trim().slice(0, 20) || "Player", emoji: String(pl.emoji || "").slice(0, 8),
          seen_at: now, progress: String(pg.text || "").slice(0, 80), step: Math.max(0, Math.min(999, Math.round(+pg.step || 0))), total: Math.max(0, Math.min(999, Math.round(+pg.total || 0))),
        };
        if (body.fresh) row.started_at = now; // a new go: the row keeps its start time otherwise
        await rest(`quiz_warmup_live?on_conflict=code,season,pid`, { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(row) });
        return json({ ok: true });
      }
      const board =`quiz_warmup_plays?code=eq.${boardCode}&season=eq.${season}&select=pid,name,emoji,score,played_at,test_go,goes&order=score.desc,played_at.asc&limit=5000`;
      const all: any[] = (await rest(board)) || [];
      const placeOf = (score: number) => all.filter((r) => r.score > score).length + 1;
      const top = all.slice(0, 10).map((r) => ({ name: r.name, emoji: r.emoji, score: r.score }));
      // Everyone who has played this run, best first (names and scores only), so a player sees where they rank.
      const boardOf = (rows: any[]) => rows.slice(0, 500).map((r) => ({ name: r.name, emoji: r.emoji, score: r.score }));
      // settings.warmup.replay: play as often as you like; the board keeps each phone's best go
      const REPLAY = !!wu.replay;
      if (action === "warmup_check") {
        if (TEST || REPLAY) return json({ played: [] });
        const pids = new Set((Array.isArray(body.pids) ? body.pids : []).filter(pidOk).slice(0, 50));
        // a device the host has allowed a practice go (test_go) may join again
        return json({ played: all.filter((r) => pids.has(r.pid) && !r.test_go).map((r) => r.pid) });
      }
      if (action === "warmup_open") {
        const mine = pidOk(body.pid) ? all.find((r) => r.pid === body.pid) : null;
        const played = !TEST && !REPLAY && mine && !mine.test_go ? { name: mine.name, emoji: mine.emoji, score: mine.score, played_at: mine.played_at, place: placeOf(mine.score) } : null;
        // a practice go: the device plays again, its score on the board stays as it is
        const practice = !TEST && !REPLAY && mine?.test_go ? { score: mine.score, place: placeOf(mine.score) } : null;
        const s = { ...quiz.settings }; delete s.report; delete s.buildLog; delete s.aiUsage; delete s.planRounds;
        // standalone (settings.warmup.fun): a game just for fun, played warm-up style, with no quiz night and no bonus points
        const qs = (Array.isArray(quiz.questions) ? quiz.questions : []).filter((q: any) => q?.type !== "slide");
        return json({ code, open, ended, until: until ? new Date(until).toISOString() : null, title: quiz.title, count: all.length, top, board: boardOf(all), played, practice, test: TEST,
          notYet, opens: notYet ? new Date(opensAt!).toISOString() : null, nextOpens, bonus: wu.bonus && typeof wu.bonus === "object" ? { play: Math.round(+wu.bonus.play || 0), top: Math.round(+wu.bonus.top || 0) } : null, week: +wu.week || null, weeks: +wu.weeks || null,
          replay: REPLAY, best: REPLAY && !TEST && mine ? { score: mine.score, place: placeOf(mine.score), goes: mine.goes || 1 } : null,
          standalone: !!wu.fun, questions: qs.reduce((n: number, q: any) => n + (q.type === "behind" ? Math.max(1, (q.items || []).filter((i: any) => i?.q && i?.a).length) : 1), 0), // One Behind is ten questions in one bots: Math.max(0, Math.min(20, Math.round(+wu.bots || 3))), types: Array.from(new Set(qs.map((q: any) => q.type === "text" && q.kind ? q.kind : q.type))),
          ...(body.peek ? {} : { quiz: { id: quiz.id, title: quiz.title, settings: s, questions: quiz.questions } }) });
      }
      // warmup_save: the end of a game
      if (TEST) {
        // a test game: nothing is written; each player is told where they would have come
        const places: Record<string, any> = {};
        for (const p of (Array.isArray(body.players) ? body.players : []).filter((x: any) => pidOk(x?.pid))) { const sc = Math.round(+p.score || 0); places[p.pid] = { score: sc, place: all.filter((r) => r.score > sc).length + 1, test: true }; }
        return json({ ok: true, test: true, places, count: all.length, top, board: boardOf(all) });
      }
      const g = body.game && typeof body.game === "object" ? body.game : {};
      // A game that started before the end time still counts if it finishes within two hours of it.
      const startedMs = g.started_at && !isNaN(Date.parse(g.started_at)) ? Date.parse(g.started_at) : 0;
      const late = ended && !!startedMs && startedMs < until! && Date.now() < until! + 2 * 3600e3;
      if (wu.open === false || notYet || (ended && !late)) return json({ error: "This warm-up has closed, so the score can't go on the scoreboard." }, 403);
      const seen = new Set<string>();
      const ps = (Array.isArray(body.players) ? body.players : []).filter((p: any) => pidOk(p?.pid) && !seen.has(p.pid) && seen.add(p.pid)).slice(0, 40);
      const started = g.started_at && !isNaN(Date.parse(g.started_at)) ? new Date(g.started_at).toISOString() : null;
      const rows = ps.map((p: any) => ({
        code, quiz_id: quiz.id, game_code: String(g.code || "").replace(/[^A-Z0-9]/g, "").slice(0, 12), pid: p.pid,
        name: String(p.name || "Player").replace(/\s+/g, " ").trim().slice(0, 20) || "Player", emoji: String(p.emoji || "").slice(0, 8),
        score: Math.max(-20000, Math.min(200000, Math.round(+p.score || 0))), rank: Math.max(0, Math.min(99, Math.round(+p.rank || 0))),
        players: ps.length, bots: Math.max(0, Math.min(40, Math.round(+g.bots || 0))), started_at: started, season,
        // what they answered, question by question, for the host to look through (warmup_answers)
        answers: Array.isArray(p.answers) ? p.answers.slice(0, 80).map((a: any) => ({ n: +a?.n || 0, type: String(a?.type || "").slice(0, 20), text: String(a?.text || "").slice(0, 240), right: String(a?.right ?? "").slice(0, 240), given: String(a?.given ?? "").slice(0, 240), correct: !!a?.correct, points: Math.round(+a?.points || 0) })) : null,
      }));
      if (REPLAY) {
        // Another go: the row keeps this phone's best go (score, answers and when), and counts the goes.
        for (const row of rows) {
          const had = all.find((r) => r.pid === row.pid);
          if (!had) { await rest(`quiz_warmup_plays`, { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify(row) }); continue; }
          const better = row.score > had.score;
          await rest(`quiz_warmup_plays?code=eq.${code}&season=eq.${season}&pid=eq.${row.pid}`, { method: "PATCH", headers: { Prefer: "return=minimal" },
            body: JSON.stringify(better ? { ...row, goes: (had.goes || 1) + 1, played_at: new Date().toISOString() } : { goes: (had.goes || 1) + 1, name: row.name, emoji: row.emoji }) });
        }
      }
      // A device that has played already keeps its first score (on conflict: ignore).
      else if (rows.length) await rest(`quiz_warmup_plays?on_conflict=code,season,pid`, { method: "POST", headers: { Prefer: "resolution=ignore-duplicates,return=minimal" }, body: JSON.stringify(rows) });
      // a practice go is used up: the first score stood (above), and next time that device has had its go again
      const practiced = ps.filter((p: any) => all.some((r) => r.pid === p.pid && r.test_go)).map((p: any) => p.pid);
      if (practiced.length) await rest(`quiz_warmup_plays?code=eq.${code}&season=eq.${season}&pid=in.(${practiced.join(",")})`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ test_go: false }) });
      // the go is finished: it is no longer "started" (a failure here must not lose the score that was just saved)
      try { if (ps.length) await rest(`quiz_warmup_live?code=eq.${code}&season=eq.${season}&pid=in.(${ps.map((p: any) => p.pid).join(",")})`, { method: "DELETE" }); } catch (e) { console.warn("warmup_live cleanup", e); }
      const after: any[] = (await rest(board)) || [];
      const places: Record<string, any> = {};
      for (const p of ps) { const r = after.find((x) => x.pid === p.pid); if (r) places[p.pid] = { score: r.score, place: after.filter((x) => x.score > r.score).length + 1, kept: r.score !== Math.round(+p.score || 0) }; }
      return json({ ok: true, replay: REPLAY, places, count: after.length, top: after.slice(0, 10).map((r) => ({ name: r.name, emoji: r.emoji, score: r.score })), board: boardOf(after) });
    }

    if (!HOST_PW) return json({ error: "The server has no QUIZ_HOST_PASSWORD set." }, 500);
    if (typeof password !== "string" || password !== HOST_PW) return json({ error: "Wrong password." }, 401);

    if (action === "login") return json({ ok: true, ai: !!ANTHROPIC_KEY });

    if (action === "list") {
      const rows = await rest(`quiz_quizzes?or=(settings->>bank.is.null,settings->>bank.neq.true)&select=id,title,settings,questions,created_at,updated_at&order=updated_at.desc`);
      // goes started and not finished, for the badge on a game's card (host only: this whole action needs the password)
      let liveRows: any[] = [];
      try { liveRows = (await rest(`quiz_warmup_live?seen_at=gte.${new Date(Date.now() - 14 * 864e5).toISOString()}&select=quiz_id,code,season,seen_at&limit=2000`)) || []; } catch { /* the table may not exist yet */ }
      const warmFor = new Map<string, number>(); // how many warm-ups lead up to each quiz (for its bonus summary)
      for (const r of rows || []) { const wu = r.settings?.warmup; if (wu?.forQuiz && wu.fun !== true) warmFor.set(wu.forQuiz, (warmFor.get(wu.forQuiz) || 0) + 1); }
      return json({ quizzes: (rows || []).map((r: any) => ({
        id: r.id, title: r.title, updated_at: r.updated_at, created_at: r.created_at,
        template: !!(r.settings && r.settings.template),
        bank: !!(r.settings && r.settings.bank),
        share: r.settings?.share === true, // the play link is on
        hidden: r.settings?.hidden === true, // hidden from the builder's list (and the TV's) until unhidden
        status: QUIZ_STATUSES.includes(r.settings?.status) ? r.settings.status : "", // the builder's own workflow tag: test, editing, ready or done
        warmups: warmFor.get(r.id) || 0,
        traitors: r.settings?.traitors?.on === true, // Traitors mode is switched on
        gameCode: r.settings?.gameCode?.auto === false ? String(r.settings.gameCode.code || "") : "", // a game code made in advance (empty: a new one each time it is hosted)
        boxes: Array.isArray(r.questions) && r.questions.some((q: any) => q?.type === "boxes"), // a Box Clever game
        live: r.settings?.live?.code && Date.now() - Date.parse(r.settings.live.at || "") < 14 * 3600e3 ? String(r.settings.live.code) : "", // the code of the game being hosted now (the Traitors control on the builder finds it)
        // a warm-up or a just-for-fun game: people open it by its code, so it has an on/off switch in the builder
        play: r.settings?.warmup ? { code: String(r.settings.warmup.code || ""), on: r.settings.warmup.open !== false, fun: !!r.settings.warmup.fun, ended: !!(r.settings.warmup.until && Date.parse(r.settings.warmup.until) <= Date.now()), ...(() => { const mine = liveRows.filter((l) => l.quiz_id === r.id && String(l.season || "") === String(r.settings.warmup.season || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40)); const playing = mine.filter((l) => Date.now() - Date.parse(l.seen_at) < 3 * 60e3).length; return { playing, unfinished: mine.length - playing }; })() } : null,
        rounds: Array.isArray(r.settings?.rounds) ? r.settings.rounds.map((x: any) => ({ title: x?.title || "", count: Object.values(x?.mix || {}).reduce((a: number, b: any) => a + (+b || 0), 0) || +x?.count || 0, types: Object.keys(x?.mix || {}) })) : [],
        count: Array.isArray(r.questions) ? r.questions.filter((q: any) => q?.type !== "slide").length : 0,
        types: Array.isArray(r.questions) ? Array.from(new Set(r.questions.filter((q: any) => q?.type !== "slide").map((q: any) => q.type))) : [],
      })) });
    }

    if (action === "history") {
      // Every question ever saved, newest quiz first, so the writer can avoid repeating any of them.
      const rows = await rest(`quiz_quizzes?or=(settings->>bank.is.null,settings->>bank.neq.true)&select=id,title,questions,updated_at&order=updated_at.desc&limit=200`);
      const out: { quiz: string; text: string }[] = [];
      for (const r of rows || []) {
        if (body.exclude && r.id === body.exclude) continue;
        for (const q of (Array.isArray(r.questions) ? r.questions : [])) {
          const text = q?.type === "smash" ? `${q.pictureAnswer} + ${q.clueAnswer}` : q?.type === "wheel" ? q.phrase : q?.type === "race" ? `Race: ${q.text}` : q?.text;
          if (typeof text === "string" && text.trim()) out.push({ quiz: r.title, text: text.trim().slice(0, 160) });
          if (q?.type === "race" && Array.isArray(q.bank)) for (const b of q.bank) if (b?.text) out.push({ quiz: r.title, text: String(b.text).trim().slice(0, 160) });
        }
        if (out.length > 1500) break;
      }
      return json({ questions: out.slice(0, 1500), quizzes: (rows || []).length });
    }

    if (action === "get") {
      if (!UUID_RE.test(String(body.id))) return json({ error: "Bad quiz id." }, 400);
      const rows = await rest(`quiz_quizzes?id=eq.${body.id}&select=*`);
      if (!rows?.[0]) return json({ error: "That quiz no longer exists." }, 404);
      return json({ quiz: rows[0] });
    }

    if (action === "save") {
      const q = body.quiz || {};
      const title = String(q.title || "").trim().slice(0, 120) || "Untitled quiz";
      const settings = typeof q.settings === "object" && q.settings ? q.settings : {};
      const questions = Array.isArray(q.questions) ? q.questions : [];
      if (JSON.stringify(questions).length > 2_000_000) return json({ error: "That quiz is too large to save." }, 413);
      // a game code made in advance belongs to one quiz, and is not a warm-up's code or a test code
      const gc = (settings as any).gameCode;
      if (gc && gc.auto === false) {
        const code = String(gc.code || "").toUpperCase();
        if (!/^[A-Z0-9]{4,10}$/.test(code) || /^(TEST|VIEW)/.test(code)) return json({ error: "A game code is 4 to 10 letters or numbers, and cannot start with TEST or VIEW." }, 400);
        const clash = ((await rest(`quiz_quizzes?settings->gameCode->>code=eq.${code}&select=id,title`)) || []).find((r: any) => r.id !== q.id);
        if (clash) return json({ error: `The code ${code} already belongs to "${clash.title}".` }, 409);
        const wu = ((await rest(`quiz_quizzes?settings->warmup->>code=eq.${code}&select=id,title`)) || []).find((r: any) => r.id !== q.id);
        if (wu) return json({ error: `The code ${code} is the warm-up code of "${wu.title}".` }, 409);
        (settings as any).gameCode = { auto: false, code };
      }
      const payload = { title, settings, questions, updated_at: new Date().toISOString() };
      let rows;
      if (q.id && UUID_RE.test(String(q.id))) {
        rows = await rest(`quiz_quizzes?id=eq.${q.id}`, { method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify(payload) });
        if (!rows?.[0]) rows = await rest(`quiz_quizzes`, { method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify({ id: q.id, ...payload }) });
      } else {
        rows = await rest(`quiz_quizzes`, { method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify(payload) });
      }
      return json({ quiz: rows[0] });
    }

    if (action === "delete") {
      if (!UUID_RE.test(String(body.id))) return json({ error: "Bad quiz id." }, 400);
      await rest(`quiz_quizzes?id=eq.${body.id}`, { method: "DELETE" });
      return json({ ok: true });
    }

    if (action === "upload") {
      const ct = String(body.contentType || "image/jpeg");
      if (!/^(image\/(jpeg|png|webp|gif)|audio\/mpeg|video\/mp4)$/.test(ct)) return json({ error: "Only JPEG, PNG, WebP or GIF pictures (or an MP3 or MP4 clip)." }, 400);
      let bytes: Uint8Array;
      try { bytes = Uint8Array.from(atob(String(body.data || "")), (c) => c.charCodeAt(0)); }
      catch { return json({ error: "The picture data was not readable." }, 400); }
      if (bytes.length < 100) return json({ error: "That picture is empty." }, 400);
      if (bytes.length > 6_000_000) return json({ error: "That picture is too big (6 MB max after resizing)." }, 413);
      const url = await storagePut(`uploads/${crypto.randomUUID()}.${extFor(ct)}`, bytes, ct);
      return json({ url });
    }

    if (action === "check_text") {
      const question = String(body.question || "");
      const accepted = (Array.isArray(body.accepted) ? body.accepted : []).map((s: unknown) => String(s ?? "")).filter(Boolean);
      const answers = (Array.isArray(body.answers) ? body.answers : [])
        .filter((a: any) => a && typeof a.id === "string" && typeof a.text === "string")
        .slice(0, 200)
        .map((a: any) => ({ id: a.id, text: a.text.slice(0, 200) }));
      if (!accepted.length) return json({ error: "No accepted answers to check against." }, 400);
      return json(await checkText(question, accepted, answers));
    }

    if (action === "generate") {
      // bankOnly asks for pre-written questions and nothing else, so it needs no AI key (and spends no credit).
      if (!ANTHROPIC_KEY && body.bankOnly !== true) return json({ error: "AI is not set up on the server yet — add ANTHROPIC_API_KEY as a Supabase secret." }, 503);
      const KNOWN = ["choice", "text", "order", "match", "pin", "tf", "sort", "wipeout", "race", "smash", "wheel", "highlow", "rhyme", "club", "dingbat", "tune", "catchphrase", "conundrum", "reveal", "survey", "unique", "nearest", "draw", "twenty", "cards", ...Object.keys(RACE_GAMES)];
      const asked = (Array.isArray(body.types) ? body.types : []).map(String);
      let types = asked.filter((t) => KNOWN.includes(t));
      // Hot Potato, King of the Hill and Blockbusters play on a race's bank of quick questions: take or write a race, then reshape it.
      const game = types.length === 1 && RACE_GAMES[types[0]] ? types[0] : "";
      if (game) {
        types = ["race"];
        if (game === "blockbusters") body.brief = `${String(body.brief || "")}\nThis bank is for Blockbusters: every right answer is a single word or short name, and the 20 right answers each start with a DIFFERENT letter of the alphabet (never Q, X or Z).`.trim();
      }
      // Hot Potato, King of the Hill and The Chase are general knowledge whatever the round is about, unless a topic is
      // asked for: in the title ("The Chase: 80s music") or the brief ("a chase on football").
      if (game === "potato" || game === "koth" || game === "chase") {
        const name = game === "potato" ? "(?:hot )?potato" : game === "koth" ? "(?:king of the hill|koth)" : "(?:the )?chase";
        const titled = String(body.title || body.topic || "").match(new RegExp(`^\\s*${name}\\s*[:\\-–—]\\s*(.{3,})`, "i"));
        const briefed = new RegExp(`\\b${name}\\b[^.]{0,40}\\b(on|about|of|themed)\\b`, "i").test(String(body.brief || ""));
        if (titled) { body.topic = body.title = titled[1].trim(); }
        else if (!briefed) { body.topic = body.title = "General knowledge"; body.brief = "General knowledge: a broad mix of subjects (history, geography, science, sport, music, film and TV, food and drink, nature, words), not tied to any one theme."; }
      }
      const reshape = (list: any[]) => game ? list.map((q: any) => q?.type === "race" ? raceToGame(q, game) : q) : list;
      const unknownTypes = asked.filter((t) => !KNOWN.includes(t));
      if (asked.length && !types.length) return json({ error: `This server does not know the question type${unknownTypes.length > 1 ? 's' : ''} ${unknownTypes.join(", ")} yet — redeploy the quiz-api function.` }, 400);
      // The bank first: anything pre-written that fits this round comes free, and only the shortfall is written by the AI.
      const wantCount = Math.min(8, Math.max(1, Math.round(+body.count || 5)));
      const quizId = UUID_RE.test(String(body.quizId || "")) ? String(body.quizId) : "";
      const ctx = pickCtx(body);
      let fromBank: any[] = []; const bankInfo: any = {};
      // A general-knowledge game is dealt row by row from the multiple-choice bank: every row a different subject and
      // shape of question, instead of one pre-made set that repeats itself ("Which organ?… Which organ?…").
      const generalGame = !!game && body.useBank !== false && !!quizId && (game !== "blockbusters" ? String(body.topic) === "General knowledge" : !String(body.brief || "").replace(/This bank is for Blockbusters:[\s\S]*$/, "").trim() && (!String(body.topic || "").trim() || GENERIC.test(String(body.topic || "")) || GAME_NAME.test(String(body.topic || "").trim().replace(/[.:\s]+$/, ""))));
      if (generalGame) {
        try { const dealt = await gameDeal(game, quizId, ctx, bankInfo, 0, Array.isArray(body.categories) ? body.categories.map(String).slice(0, 60) : [], String(body.subject || "").slice(0, 60)); if (dealt) return json({ questions: [dealt], warnings: [], searched: false, usage: null, unknownTypes, fromBank: 1, bankInfo }); } catch (e) { console.warn("game deal failed", String(e)); }
      }
      if (body.useBank !== false && quizId && types.length === 1) {
        try { fromBank = await bankTake(types[0], wantCount, String(body.topic || body.title || ""), String(body.brief || ""), quizId, ["easy", "medium", "hard"].includes(String(body.difficulty)) ? String(body.difficulty) : "mixed", bankInfo, ctx, { categories: Array.isArray(body.categories) ? body.categories.map(String).slice(0, 60) : [], wowOnly: body.wowOnly === true, preferWow: body.preferWow === true }); } catch (e) { console.warn("bank take failed", String(e)); }
      }
      if (fromBank.length >= wantCount) return json({ questions: reshape(fromBank), warnings: [], searched: false, usage: null, unknownTypes, fromBank: fromBank.length, bankInfo });
      if (body.bankOnly === true) return json({ questions: reshape(fromBank), warnings: [], searched: false, usage: null, unknownTypes, fromBank: fromBank.length, bankInfo });
      // Catchphrase clips only come from the bank: the AI cannot make a video.
      if (types[0] === "catchphrase" || types[0] === "conundrum" || types[0] === "reveal" || types[0] === "survey" || types[0] === "unique") return json({ questions: fromBank, warnings: fromBank.length < wantCount ? [types[0] === "reveal" ? "The Picture Reveal pictures in the bank have run out. Add more, or pick another type for the rest." : types[0] === "conundrum" ? "The Countdown Conundrums in the bank have run out. Add more, or pick another type for the rest." : "The Catchphrase clips in the bank have run out. Add more, or pick another type for the rest."] : [], searched: false, usage: null, unknownTypes, fromBank: fromBank.length, bankInfo });
      const genOpts = {
        topic: String(body.brief ? (body.title || body.topic || "") : (body.topic || "")).slice(0, 200),
        brief: String(body.brief || "").slice(0, 1500),
        count: wantCount - fromBank.length,
        avoid: [...fromBank.map((q: any) => String(q.text || "")), ...(Array.isArray(body.avoid) ? body.avoid : []).map((s: unknown) => String(s ?? "").slice(0, 160))].filter(Boolean).slice(0, 400),
        usedPictures: (Array.isArray(body.usedPictures) ? body.usedPictures : []).map((s: unknown) => String(s ?? "").slice(0, 300)).filter(Boolean).slice(-300),
        difficulty: ["easy", "medium", "hard", "mixed"].includes(String(body.difficulty)) ? String(body.difficulty) : "mixed",
        types,
        pictures: body.pictures !== false,
        web: body.web !== false,
        premium: body.premium === true,
      };
      let out = await generate(genOpts);
      if (types[0] === "race" && out.questions.some((q: any) => q?.type === "race" && !raceOk(q))) {
        const bad = out.questions.filter((q: any) => q?.type === "race" && !raceOk(q)).map(raceProblems).join("; ");
        const again = await generate({ ...genOpts, brief: `${genOpts.brief}\nYour last attempt failed these checks: ${bad}. Every row a full question ending in "?"; every row its own wrong answers; no row's answer used as another row's option; no wrong answer on more than 2 rows; never a closed set.`.slice(0, 1800) });
        const good = [...out.questions, ...again.questions].filter((q: any) => q?.type !== "race" || raceOk(q));
        out = { ...again, questions: good.slice(0, genOpts.count), warnings: [...(out.warnings || []), ...(again.warnings || []), ...(good.length ? [] : ["The quick-fire set the writer produced failed the quality checks twice, so none was added."])] };
      }
      return json({ ...out, questions: reshape([...fromBank, ...out.questions]), unknownTypes, fromBank: fromBank.length, bankInfo });
    }

    if (action === "game_rows") {
      // Fresh rows for a dealt general-knowledge game, to replace ones the quality check threw out.
      const game = String(body.game || "");
      const quizId = UUID_RE.test(String(body.quizId || "")) ? String(body.quizId) : "";
      if (!RACE_GAMES[game] || !quizId) return json({ error: "Which game, in which quiz?" }, 400);
      const n = Math.max(1, Math.min(12, Math.round(+body.count || 1)));
      const dealt = await gameDeal(game, quizId, pickCtx(body), {}, n, Array.isArray(body.categories) ? body.categories.map(String).slice(0, 60) : []);
      return json({ rows: dealt ? dealt.bank : [] });
    }
    if (action === "review_round") {
      if (!ANTHROPIC_KEY) return json({ error: "AI is not set up on the server yet — add ANTHROPIC_API_KEY as a Supabase secret." }, 503);
      const items = (Array.isArray(body.items) ? body.items : []).slice(0, 60).map((i: any) => ({
        id: String(i?.id || "").slice(0, 40), type: String(i?.type || "").slice(0, 20), text: String(i?.text || "").slice(0, 400),
        answer: String(i?.answer || "").slice(0, 1200), other: String(i?.other || "").slice(0, 400), rated: String(i?.difficulty || ""), game: String(i?.game || ""),
      })).filter((i: any) => i.id);
      if (!items.length) return json({ error: "Nothing to review." }, 400);
      return json(await reviewRound(body.round || {}, items, (Array.isArray(body.others) ? body.others : []).map((x: unknown) => String(x ?? "").slice(0, 160)).slice(0, 300)));
    }
    if (action === "kahoot_import") {
      // A Kahoot, from its link (Kahoot's own public data: exact wording, answers, timers and pictures) or from a printout
      // of its page. A printout is read by Claude; the link printed in its footer is then tried first, so a public
      // Kahoot still comes through exactly, and only a private one falls back to what was read off the page.
      let uuid = kahootId(String(body.url || ""));
      let read: any = null;
      if (!uuid && Array.isArray(body.pages) && body.pages.length) {
        if (!ANTHROPIC_KEY) return json({ error: "Reading a PDF needs the AI, and ANTHROPIC_API_KEY is not set on the server." }, 503);
        read = await kahootRead(body.pages.slice(0, 15).map(String));
        read.offset = Math.max(0, Math.round(+body.offset || 0));
        uuid = kahootId(String(read.url || ""));
      }
      if (uuid) {
        const k = await kahootFetch(uuid);
        if (k && (!read || Math.abs(k.questions.length + k.skipped - (read.questions || []).length) <= 2)) return json({ source: "kahoot", uuid, usage: read?.usage || null, ...k });
        if (!read) return json({ error: "Kahoot would not share that quiz. Set its visibility to Public in Kahoot, or upload a PDF of it instead." }, 404);
      }
      if (!read) return json({ error: "Upload a PDF of the Kahoot, or paste its link." }, 400);
      return json({ source: "pdf", ...(await kahootFromRead(read)), usage: read.usage || null });
    }
    if (action === "boxes_pool") {
      // The questions for a Box Clever game made in the builder: for each category chosen, a mixed-difficulty pool from the bank
      // (multiple choice, plus typed questions whose answer is a year or number, which can be given a believable wrong answer),
      // spares for Swap, questions the host has never seen, and (for a hosted game) the bonus rounds' banks. Reads only.
      const norm = (s: unknown) => String(s ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
      const shuffle = <T,>(a: T[]): T[] => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
      const cats = (Array.isArray(body.cats) ? body.cats : []).slice(0, 7).map((c: any) => ({ name: String(c?.name || "").trim().slice(0, 24), emoji: String(c?.emoji || "").slice(0, 8), banks: (Array.isArray(c?.banks) ? c.banks : []).map((x: unknown) => String(x).slice(0, 60)).filter(Boolean).slice(0, 8) })).filter((c: any) => c.name && c.banks.length);
      if (cats.length < 2) return json({ error: "Pick at least two categories." }, 400);
      const cols = Math.max(3, Math.min(15, Math.round(+body.cols || 10))), typedShare = Math.max(0, Math.min(0.4, body.typed == null ? 0.2 : +body.typed || 0));
      const want = Math.ceil(cols * 1.6); // the board plus a few of its own spares for Swap
      // what earlier Box Clever games have already asked is left out
      const seen = new Set<string>();
      try {
        for (const r of (await rest(`quiz_quizzes?title=ilike.*box%20clever*&select=questions`)) || []) for (const q of (Array.isArray(r.questions) ? r.questions : [])) if (q?.type === "boxes") {
          for (const c of q.cats || []) for (const x of c.qs || []) seen.add(norm(x.t));
          for (const x of [...(q.reserve || []), ...(q.hostq || [])]) seen.add(norm(x.t));
        }
      } catch (e) { console.warn("boxes_pool history", e); }
      const BAD = /\b(this picture|the picture|this image|the image|this clip|photo|shown|pictured|on screen|these)\b/i;
      const STEMSKIP = /^(which|where|called|named|their|there|these|those|about|system|other|first|after|before|number|world)$/;
      const toks = (s: unknown) => norm(s).split(" ").filter((w) => w.length >= 5 && !STEMSKIP.test(w));
      const leaks = (text: string, ans: string) => { const qt = toks(text).map((w) => w.slice(0, 5)); return toks(ans).some((w) => qt.includes(w.slice(0, 5))); }; // the answer's long word is already in the question
      const isNum = (a: string) => /^\d{4}$/.test(a) || /^[\d,.]+$/.test(a);
      const decoy = (a: string) => {
        if (/^\d{4}$/.test(a)) { const y = +a, c = [y - 4, y - 3, y - 2, y - 1, y + 1, y + 2, y + 3, y + 5].filter((v) => v > 1000 && v <= 2026); return String(c[Math.floor(Math.random() * c.length)]); }
        const n = parseFloat(a.replace(/,/g, "")), f = [0.5, 0.75, 1.25, 1.5, 2][Math.floor(Math.random() * 5)]; return String(Math.round(n * f));
      };
      const fine = (q: any) => q && typeof q.text === "string" && q.text.length <= 170 && !BAD.test(q.text) && !seen.has(norm(q.text)) && (!q.media || !q.media.kind || q.media.kind === "none") && !q.used && !q.giveaway && !q.doubt;
      type Shaped = { s: any; id: string; type: string; d: string; text: string };
      const shape = (q: any, type: string): Shaped | null => {
        if (!fine(q)) return null;
        const d = ["easy", "medium", "hard"].includes(q.difficulty) ? q.difficulty : "medium";
        if (type === "choice") {
          const opts: string[] = (q.options || []).map((o: any) => String(o?.text ?? ""));
          const right = (q.options || []).find((o: any) => o.id === q.correct)?.text;
          if (!right || opts.length !== 4 || new Set(opts.map(norm)).size !== 4 || opts.some((o) => o.length > 40) || leaks(q.text, String(right))) return null;
          return { s: { t: q.text, o: [String(right), ...opts.filter((o) => o !== String(right))], d }, id: q.id, type, d, text: q.text };
        }
        const a = String((q.answers || [])[0] ?? "");
        if (!a || !isNum(a) || a.length > 32 || leaks(q.text, a)) return null;
        return { s: { t: q.text, a: (q.answers || []).map(String).slice(0, 4), w: decoy(a), d }, id: q.id, type, d, text: q.text };
      };
      const mix = (pool: Shaped[], n: number): Shaped[] => {
        const w: Record<string, number> = { easy: Math.round(n * 0.25), medium: Math.round(n * 0.45) }; w.hard = n - w.easy - w.medium;
        const rest0 = shuffle(pool), out: Shaped[] = [];
        for (const d of ["easy", "medium", "hard"]) for (const q of rest0.filter((x) => x.d === d).slice(0, Math.max(0, w[d]))) out.push(q);
        for (const q of rest0) { if (out.length >= n) break; if (!out.includes(q)) out.push(q); }
        return shuffle(out.slice(0, n));
      };
      const taken = new Set<string>();
      const out: any[] = [], spare: Shaped[] = [], ids: { type: string; id: string }[] = [], warnings: string[] = [];
      for (const c of cats as any[]) {
        const pools: Record<string, Shaped[]> = { choice: [], text: [] };
        for (const type of ["choice", "text"]) {
          const row = await bankPool(type, { categories: c.banks });
          const have = new Set<string>(); // a Set, not a scan of the pool for every question: the scan was quadratic and hit the worker's CPU limit as the bank grew
          for (const q of row.questions) { const sh = shape(q, type); if (!sh) continue; const k = norm(sh.text); if (have.has(k)) continue; have.add(k); pools[type].push(sh); }
        }
        pools.choice = pools.choice.filter((x) => !taken.has(norm(x.text))); pools.text = pools.text.filter((x) => !taken.has(norm(x.text)));
        const nT = Math.min(pools.text.length, Math.round(want * typedShare)), nC = Math.min(pools.choice.length, want - nT);
        const chosen = [...mix(pools.choice, nC), ...mix(pools.text, nT)];
        chosen.forEach((x) => { taken.add(norm(x.text)); ids.push({ type: x.type, id: x.id }); });
        spare.push(...[...pools.choice, ...pools.text].filter((x) => !chosen.includes(x)));
        if (chosen.length < cols) warnings.push(`${c.name}: only ${chosen.length} questions are free in the bank for ${cols} boxes. The gaps are filled from the spares.`);
        out.push({ name: c.name, emoji: c.emoji, qs: shuffle(chosen).map((x) => x.s), typed: chosen.filter((x) => x.type === "text").length });
      }
      const spares = shuffle(spare).filter((x) => !taken.has(norm(x.text)));
      const reserve: any[] = [], hostq: any[] = [], nRes = Math.max(10, Math.round(cols * 2.4));
      for (const x of spares) {
        if (taken.has(norm(x.text))) continue;
        if (reserve.length < nRes && x.d !== "hard") reserve.push(x); else if (hostq.length < 10) hostq.push(x); else continue;
        taken.add(norm(x.text)); ids.push({ type: x.type, id: x.id });
        if (reserve.length >= nRes && hostq.length >= 10) break;
      }
      let bonus: any = null;
      if (body.bonus) {
        const pickChoice = async (banks: string[], n: number) => {
          const row = await bankPool("choice", { categories: banks }), pool: Shaped[] = [];
          for (const q of row.questions) { const sh = shape(q, "choice"); if (sh && sh.d !== "hard" && !taken.has(norm(sh.text))) pool.push(sh); }
          const got = mix(pool, n); got.forEach((x) => { taken.add(norm(x.text)); ids.push({ type: x.type, id: x.id }); });
          return got.map((x) => ({ text: x.s.t, options: x.s.o, difficulty: x.d }));
        };
        const bb = await pickChoice(["General knowledge", "British history", "World geography", "Science and technology", "Food and drink", "Animals", "Pop music", "British sitcoms", "Football", "The 1990s"], 26);
        const race = await pickChoice(["General knowledge", "UK geography", "Space and astronomy", "The 1980s", "Film quotes", "Famous landmarks", "The human body", "Pop music", "The Olympics", "Brands and logos"], 22);
        const sm = await bankPool("smash", { sample: 80 });
        const smash = shuffle(sm.questions.filter((q: any) => q && q.media?.url && q.pictureAnswer && q.clueAnswer && !q.used && !seen.has(norm(q.text)))).slice(0, 5).map((q: any) => {
          const c = JSON.parse(JSON.stringify(q)); for (const k of ["used", "passed", "tooEasy", "giveaway", "doubt", "recycled", "local"]) delete c[k];
          ids.push({ type: "smash", id: q.id }); c.bankId = q.id; c.id = "q_" + crypto.randomUUID().replace(/-/g, "").slice(0, 8); c.fromBank = true; return c;
        });
        bonus = { bb, race, smash };
        if (bb.length < 10 || race.length < 10 || smash.length < 3) warnings.push("The bank is short of questions for the bonus rounds, so they are smaller than usual.");
      }
      return json({ cats: out, reserve: reserve.map((x) => x.s), hostq: hostq.map((x) => x.s), bonus, ids, warnings });
    }
    if (action === "boxes_mark") {
      // Questions that went into a saved Box Clever game are stamped used for it, so the writer and other games leave them alone.
      const quizId = UUID_RE.test(String(body.quizId || "")) ? String(body.quizId) : "";
      if (!quizId) return json({ error: "Save the game first." }, 400);
      const list: { type: string; id: string }[] = (Array.isArray(body.ids) ? body.ids : []).filter((x: any) => x && typeof x.type === "string" && typeof x.id === "string").slice(0, 800);
      const byType = new Map<string, string[]>();
      for (const x of list) byType.set(x.type, [...(byType.get(x.type) || []), x.id]);
      let marked = 0; const now = new Date().toISOString();
      for (const [type, idList] of byType) for (let i = 0; i < idList.length; i += 100) {
        const chunk = idList.slice(i, i + 100);
        const rows: any[] = (await rest(`quiz_bank?type=eq.${encodeURIComponent(type)}&id=in.(${chunk.map((id) => `"${id.replace(/"/g, "")}"`).join(",")})&select=q`)) || [];
        const up = rows.map((r) => r.q).filter((q) => q && !q.used).map((q) => { q.used = { quiz: quizId, at: now }; return { id: q.id, type, category: String(q.category || ""), difficulty: String(q.difficulty || ""), used: true, q, updated_at: now }; });
        if (up.length) { await rest(`quiz_bank?on_conflict=id`, { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(up) }); marked += up.length; }
      }
      return json({ ok: true, marked });
    }
    if (action === "bank_status") {
      const counts: any[] = [];
      for (const [type, category, used, ...unused] of (await rpc("quiz_bank_tally", {})) || []) {
        if (used) counts.push({ type, category, difficulty: "", used: true, n: used });
        ["easy", "medium", "hard", ""].forEach((difficulty, i) => { if (unused[i]) counts.push({ type, category, difficulty, used: false, n: unused[i] }); });
      }
      return json({ bank: bankStatus(counts), categories: bankCategories(counts), low: BANK_LOW });
    }
    if (action === "bank_list") {
      const type = String(body.type || "");
      const summary = (q: any) => ({ id: q.id, text: q.text || q.phrase || q.place || "", answer: q.type === "choice" ? (q.options || []).find((o: any) => o.id === q.correct)?.text : q.type === "tf" ? String(q.answer) : q.type === "wheel" ? q.phrase : q.type === "pin" ? q.place : q.type === "order" ? (q.items || []).map((i: any) => i.text).join(" → ") : q.type === "rhyme" ? [q.answer1, q.answer2].filter(Boolean).join(" / ") : q.type === "smash" ? q.smash || "" : q.type === "tune" ? `${q.track || ""} — ${q.artist || ""}` : (q.answers || [])[0] || "", category: q.category || "", tags: q.tags || [], used: q.used || null, pct: q.pct, rejected: !!q.used?.rejected, difficulty: q.difficulty || "", media: q.media?.kind && q.media.kind !== "none" ? q.media.kind : "" });
      if (!body.limit) return json({ questions: (await bankRow(type)).questions.map(summary) });
      const page = await rpc("quiz_bank_page", { t: type, cat: typeof body.category === "string" ? body.category : null, show: String(body.show || "all"), diff: String(body.difficulty || "all"), find: String(body.find || "").slice(0, 80), lim: Math.max(1, Math.min(200, Math.round(+body.limit) || 100)), off: Math.max(0, Math.round(+body.offset || 0)) });
      return json({ questions: (page.rows || []).map(summary), total: page.total, unused: page.unused, rejected: page.rejected, matched: page.matched });
    }
    if (action === "bank_patch") {
      // Sets difficulty (and optionally category / tags) on bank items, matched by id or, failing that, by what
      // makes them the same question (bankKey), so a topic file with ratings can rate what it already imported.
      const type = String(body.type || "");
      const patches = (Array.isArray(body.patches) ? body.patches : []).slice(0, 500);
      if (!patches.length) return json({ error: "Nothing to change." }, 400);
      const named = await bankByIds(type, patches.map((p: any) => p.id));
      const others = patches.filter((p: any) => !(p.id && named.some((x) => x.id === p.id))).map((p: any) => ({ ...p, type }));
      const row = bankRowOf(type, onceEach([...named, ...(await bankAlike(type, others, true))]));
      const byKey = new Map<string, any>(); for (const q of row.questions) byKey.set(bankKey(q), q);
      let changed = 0, missing = 0;
      for (const p of patches) {
        const q = (p.id && row.questions.find((x: any) => x.id === p.id)) || byKey.get(bankKey({ ...p, type }));
        if (!q) { missing++; continue; }
        if (["easy", "medium", "hard"].includes(p.difficulty)) q.difficulty = p.difficulty;
        if (typeof p.newText === "string" && p.newText.trim()) q.text = p.newText.trim().slice(0, 200);
        if (typeof p.category === "string") q.category = p.category.slice(0, 60);
        if (typeof p.why === "string" && p.why.trim()) q.why = p.why.trim().slice(0, 300);
        if (Array.isArray(p.tags)) q.tags = p.tags.map((t: unknown) => String(t).slice(0, 40)).slice(0, 12);
        if (p.set && typeof p.set === "object") for (const k of ["perCorrect", "prize", "prize2", "prize3", "forfeit", "study", "time", "target"]) if (typeof p.set[k] === "number" && isFinite(p.set[k])) q[k] = Math.max(0, Math.min(50000, p.set[k]));
        changed++;
      }
      if (changed) await bankSave(row);
      return json({ ok: true, changed, missing });
    }
    if (action === "bank_repin") {
      // Moves drop-the-pin bank items onto another map ({id, region, lat, lon, sizeKm}), e.g. from a country
      // players might not recognise to its continent. An item whose place would be off the new map is left alone.
      const patches = (Array.isArray(body.patches) ? body.patches : []).slice(0, 400);
      if (!patches.length) return json({ error: "Nothing to change." }, 400);
      const row = bankRowOf("pin", await bankByIds("pin", patches.map((p: any) => p.id)));
      const byId = new Map<string, any>(row.questions.map((q: any) => [q.id, q]));
      let changed = 0; const skipped: string[] = [];
      for (const p of patches) {
        const q = byId.get(String(p.id || "")), lat = +p.lat, lon = +p.lon;
        if (!q || q.mode === "area" || !isFinite(lat) || !isFinite(lon)) { skipped.push(String(p.id)); continue; }
        const map = await locationMap(String(p.region || ""));
        const pt = map ? map.project(lat, lon) : null;
        if (!map || !pt || pt.x < 0.02 || pt.x > 0.98 || pt.y < 0.02 || pt.y > 0.98) { skipped.push(`${q.place} (${p.region})`); continue; }
        pinOnMap(q, map, pt, lat, +p.sizeKm || 300);
        changed++;
      }
      if (changed) await bankSave(row);
      return json({ ok: true, changed, skipped });
    }
    if (action === "bank_move") {
      // Moves a category of items from one bank row to another (e.g. Catchphrase clips out of Type the answer).
      const cat = String(body.category || ""), fromType = String(body.from || ""), to = bankRowOf(String(body.to || ""), []);
      if (!cat || fromType === String(body.to || "")) return json({ error: "Nothing to move." }, 400);
      const from = bankRowOf(fromType, (await restAll(`quiz_bank?type=eq.${encodeURIComponent(fromType)}&category=eq.${encodeURIComponent(cat)}&select=q&order=pos`)).map((r) => r.q));
      const moving = from.questions.filter((q: any) => q.category === cat);
      if (!moving.length) return json({ moved: 0 });
      from.questions = from.questions.filter((q: any) => q.category !== cat);
      for (const q of moving) { if (body.kind) q.kind = String(body.kind).slice(0, 30); to.questions.push(q); }
      await bankSave(to); await bankSave(from);
      return json({ moved: moving.length });
    }
    if (action === "bank_use") {
      // Hand-picking from the bank: the one item (by id) goes into a quiz exactly as a bank draw would hand it over, and is
      // stamped used for that quiz so the writer will not deal it again. Reads and writes just this row.
      const type = String(body.type || ""), id = String(body.id || "");
      const quizId = UUID_RE.test(String(body.quizId || "")) ? String(body.quizId) : "";
      const hit = ((await rest(`quiz_bank?type=eq.${encodeURIComponent(type)}&id=eq.${encodeURIComponent(id)}&select=q`)) || [])[0]?.q;
      if (!hit) return json({ error: "That bank item no longer exists." }, 404);
      if (quizId && !hit.used?.rejected) {
        hit.used = { quiz: quizId, at: new Date().toISOString() };
        await rest(`quiz_bank?on_conflict=id`, { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify([{ id, type, category: String(hit.category || ""), difficulty: String(hit.difficulty || ""), used: true, q: hit, updated_at: new Date().toISOString() }]) });
      }
      const c = JSON.parse(JSON.stringify(hit)); delete c.used; delete c.passed; delete c.tooEasy; delete c.giveaway; delete c.doubt; delete c.recycled; delete c.local;
      c.bankId = hit.id; c.id = "q_" + crypto.randomUUID().replace(/-/g, "").slice(0, 8); c.fromBank = true;
      if (c.type === "race") Object.assign(c, { perCorrect: 100, prize: 500, prize2: 200, prize3: 100, forfeit: 200 });
      return json({ question: c });
    }
    if (action === "bank_get") {
      const type = String(body.type || ""), id = String(body.id || "");
      const q = ((await rest(`quiz_bank?type=eq.${encodeURIComponent(type)}&id=eq.${encodeURIComponent(id)}&select=q`)) || [])[0]?.q;
      if (!q) return json({ error: "That bank item no longer exists." }, 404);
      return json({ question: q });
    }
    if (action === "bank_restore") {
      // Back to fresh: clears the used stamp (rejected or not) so the item can go into a quiz again.
      const type = String(body.type || ""), id = String(body.id || "");
      const row = bankRowOf(type, await bankByIds(type, [id]));
      const q = row.questions.find((x: any) => x.id === id);
      if (!q) return json({ error: "That bank item no longer exists." }, 404);
      delete q.used; await bankSave(row);
      return json({ ok: true });
    }
    if (action === "bank_edit") {
      // Replaces a bank item's wording and answers (same id and category), for fixing rejected ones. An Answer Smash
      // gets a fresh picture when its picture answer changes; a tune gets a fresh clip when its song or artist changes.
      // "fresh" puts the item back into stock.
      const type = String(body.type || ""), id = String(body.id || "");
      const row = bankRowOf(type, await bankByIds(type, [id]));
      const i = row.questions.findIndex((x: any) => x.id === id);
      if (i < 0) return json({ error: "That bank item no longer exists." }, 404);
      const nq = body.question && typeof body.question === "object" ? body.question : null;
      if (!nq || (nq.type !== type && nq.kind !== type)) return json({ error: "Nothing to save." }, 400);
      const keep = row.questions[i];
      if (!String(nq.text || nq.phrase || nq.track || "").trim()) return json({ error: "The question needs some words." }, 400);
      if (nq.type === "race") {
        if (!Array.isArray(nq.bank) || nq.bank.length !== 20) return json({ error: "A race needs exactly 20 questions, so a player can get ten wrong and still finish." }, 400);
        nq.target = 10;
      }
      if (nq.type === "smash") {
        const pa = String(nq.pictureAnswer || "").trim(), ca = String(nq.clueAnswer || "").trim(), sm = smashOf(pa, ca);
        if (!pa || !ca || sm.overlap < 2) return json({ error: `“${pa}” and “${ca}” need to share at least two letters where they join.` }, 400);
        nq.pictureAnswer = pa; nq.clueAnswer = ca; nq.smash = sm.smash;
        if (norm(pa) !== norm(keep.pictureAnswer || "") || !nq.media?.url) {
          const pic = await wikiPicture(pa, new Set(), true);
          if (!pic) return json({ error: `No picture of “${pa}” on Wikipedia. Try the article's exact name.` }, 404);
          nq.media = { kind: "image", url: pic.url, source: pic.source, credit: `Wikipedia / Wikimedia Commons: ${pa}` };
        }
      }
      if (nq.type === "tune" && (norm(nq.track || "") !== norm(keep.track || "") || norm(nq.artist || "") !== norm(keep.artist || ""))) {
        const track = String(nq.track || "").trim(), artist = String(nq.artist || "").trim();
        const hit = track && artist ? await tuneLookup(`${track} ${artist}`, track, artist) : null;
        if (!hit) return json({ error: `No preview of “${track}” by ${artist} could be found. Check the spelling.` }, 404);
        nq.media = { ...(keep.media || {}), kind: "audio", url: hit.previewUrl, artwork: hit.artwork, start: 0, credit: "Preview via Apple Music" };
        if (hit.year) nq.year = hit.year;
        const lead = nq.ask === "artist" ? hit.artist : nq.ask === "song" ? cleanTitle(hit.track) : nq.ask === "year" && hit.year ? String(hit.year) : "";
        if (lead) nq.answers = [lead, ...(Array.isArray(nq.answers) ? nq.answers : []).filter((a: any) => norm(String(a)) !== norm(lead) && nq.ask !== "year")];
      }
      row.questions[i] = { ...nq, id, category: keep.category, tags: keep.tags, used: keep.used };
      if (body.fresh) delete row.questions[i].used;
      await bankSave(row);
      return json({ ok: true, question: row.questions[i] });
    }
    if (action === "bank_reject") {
      // "I don't like this question": the bank item it came from (or the question itself, added to the bank)
      // is stamped used + rejected, so it never comes round again but can be reviewed and improved later.
      const q = body.question && typeof body.question === "object" ? body.question : null;
      if (!q || !q.type) return json({ error: "Nothing to reject." }, 400);
      if (RACE_GAMES[String(q.type)] || q.type === "draw") return json({ ok: true, skipped: true }); // these games keep no bank rows of their own
      const quizId = UUID_RE.test(String(body.quizId || "")) ? String(body.quizId) : "";
      const row = await bankMatching(String(q.kind || q.type), [q]);
      const at = new Date().toISOString();
      let item = row.questions.find((x: any) => x.id === q.bankId) || row.questions.find((x: any) => nearDuplicate(x, q));
      let added = false;
      if (!item) {
        item = { ...q, id: "q_" + crypto.randomUUID().replace(/-/g, "").slice(0, 8), category: String(body.category || q.category || "").slice(0, 60), tags: (q.tags || []).slice(0, 12) };
        delete item.fromBank; delete item.round; delete item.bankId; delete item.check;
        row.questions.push(item); added = true;
      }
      item.used = { quiz: quizId, at, rejected: true, note: String(body.note || "").slice(0, 200) };
      await bankSave(row);
      return json({ ok: true, id: item.id, added });
    }
    if (action === "bank_pass") {
      // "Not the one I want" (as opposed to "bad question"): the question goes back into stock unused, or is added
      // as new stock if the AI wrote it, and is marked passed-over for this quiz so the swap brings a different one.
      const q = body.question && typeof body.question === "object" ? body.question : null;
      if (!q || !q.type) return json({ error: "Nothing to pass on." }, 400);
      if (RACE_GAMES[String(q.type)] || q.type === "draw") return json({ ok: true, skipped: true }); // these games keep no bank rows of their own
      const quizId = UUID_RE.test(String(body.quizId || "")) ? String(body.quizId) : "";
      const row = await bankMatching(String(q.kind || q.type), [q]);
      let item = row.questions.find((x: any) => x.id === q.bankId) || row.questions.find((x: any) => nearDuplicate(x, q));
      let added = false;
      if (!item) {
        // an unfinished question (a blank Cards row, nothing typed yet) is not stock
        const words = String(q.text || q.phrase || q.smash || "").replace(/^[^:]{0,40}:\s*/, "").trim();
        const badCards = q.type === "cards" && !(Array.isArray(q.cards) && q.cards.filter((c: any) => String(c?.label ?? "").trim() && c?.n !== null && c?.n !== "" && Number.isFinite(+c?.n)).length >= 4);
        if ((!words && !q.media?.url) || badCards) return json({ ok: true, skipped: true });
        const cat0 = String(body.category || q.category || "").trim();
        item = { ...q, id: "q_" + crypto.randomUUID().replace(/-/g, "").slice(0, 8), category: (junkCategory(cat0) ? "" : cat0).slice(0, 60), tags: (q.tags || []).slice(0, 12) };
        delete item.fromBank; delete item.round; delete item.bankId; delete item.check;
        if (item.type === "race") Object.assign(item, { perCorrect: 100, prize: 500, prize2: 200, prize3: 100, forfeit: 200 });
        row.questions.push(item); added = true;
      }
      if (!item.used?.rejected) delete item.used;
      if (quizId) item.passed = [...new Set([...(Array.isArray(item.passed) ? item.passed : []), quizId])].slice(-20);
      await bankSave(row);
      return json({ ok: true, id: item.id, added });
    }
    if (action === "bank_restock") {
      // Puts a finished quiz's questions back into stock and deletes the quiz: bank-sourced ones go back to
      // unused, AI-written ones are added (skipping anything that is already in the bank or near enough).
      const id = String(body.id || "");
      if (!UUID_RE.test(id)) return json({ error: "Bad quiz id." }, 400);
      const rows = await rest(`quiz_quizzes?id=eq.${id}&select=*`);
      const quiz = rows?.[0];
      if (!quiz) return json({ error: "That quiz no longer exists." }, 404);
      if (quiz.settings?.bank) return json({ error: "That is a bank row, not a quiz." }, 400);
      const roundTitle = (rid: string) => String((Array.isArray(quiz.settings?.rounds) ? quiz.settings.rounds : []).find((r: any) => r?.id === rid)?.title || "");
      const out: Record<string, { restored: number; added: number; skipped: number }> = {};
      // 1. anything this quiz took from the bank goes back to fresh (rejected stays rejected)
      for (const [t, n] of Object.entries((await rpc("quiz_bank_release", { quiz: id })) || {})) out[t] = { restored: +(n as number), added: 0, skipped: 0 };
      // 2. everything the writer made goes in as new stock, with a duplicate check against the whole bank of its type
      const written: Record<string, any[]> = {};
      for (const q of (Array.isArray(quiz.questions) ? quiz.questions : [])) {
        if (!q || !q.type || q.type === "slide" || q.type === "draw" || RACE_GAMES[q.type]) continue; // slides are not questions, and the race-bank games have no bank rows of their own
        const t = String(q.kind || q.type); out[t] = out[t] || { restored: 0, added: 0, skipped: 0 };
        if (q.fromBank || q.bankId) continue; // already counted under restored
        (written[t] = written[t] || []).push(q);
      }
      for (const [t, list] of Object.entries(written)) {
        const row = bankRowOf(t, await bankAlike(t, list));
        for (const q of list) {
          const key = bankKey(q);
          if (!key || row.questions.some((x: any) => nearDuplicate(x, q))) { out[t].skipped++; continue; }
          const cat0 = String(q.category || roundTitle(q.round) || "").trim();
          const c = { ...q, id: "q_" + crypto.randomUUID().replace(/-/g, "").slice(0, 8), category: (junkCategory(cat0) ? "" : cat0).slice(0, 60), tags: (q.tags || []).slice(0, 12) };
          if (c.type === "race") Object.assign(c, { perCorrect: 100, prize: 500, prize2: 200, prize3: 100, forfeit: 200 });
          delete c.used; delete c.fromBank; delete c.round; delete c.bankId; delete c.check;
          row.questions.push(c); out[t].added++;
        }
        await bankSave(row);
      }
      if (body.keep !== true) await rest(`quiz_quizzes?id=eq.${id}`, { method: "DELETE" });
      return json({ ok: true, title: quiz.title, deleted: body.keep !== true, result: out });
    }
    if (action === "bank_delete") {
      const type = String(body.type || ""), id = String(body.id || "");
      const gone = await rest(`quiz_bank?type=eq.${encodeURIComponent(type)}&id=eq.${encodeURIComponent(id)}&select=id`, { method: "DELETE", headers: { Prefer: "return=representation" } });
      return json({ ok: true, removed: gone?.length || 0 });
    }
    if (action === "bank_import") {
      // Raw items in the writer's JSON shape (plus category/tags); finished here so pictures, maps and clips are resolved once.
      const type = String(body.type || "");
      const items = (Array.isArray(body.items) ? body.items : []).slice(0, 60).map((r: any) => ({ ...r, type }));
      if (!items.length) return json({ error: "Nothing to import." }, 400);
      const { questions, warnings } = await finishRaw(items, items.length, [], true);
      const row = bankRowOf(type, await bankAlike(type, questions.filter(Boolean)));
      const keyOf = bankKey, rawKey = bankKey;
      const have = new Set(row.questions.map(keyOf));
      let added = 0;
      questions.forEach((q: any, n: number) => {
        const key = keyOf(q);
        if (!key || have.has(key) || row.questions.some((x: any) => nearDuplicate(x, q))) return;
        have.add(key);
        const src = items.find((r: any) => rawKey(r) === key) || items[n] || {};
        q.category = String(src.category || "").slice(0, 60); q.tags = (Array.isArray(src.tags) ? src.tags : []).map((t: unknown) => String(t).slice(0, 40)).slice(0, 12);
        row.questions.push(q); added++;
      });
      await bankSave(row);
      return json({ added, skipped: items.length - added, warnings, total: await bankCount(type) });
    }
    if (action === "bank_add") {
      // Already-finished questions (from the writer) go straight into the bank under a topic.
      const type = String(body.type || "");
      const category = String(body.category || "").slice(0, 60);
      const tags = (Array.isArray(body.tags) ? body.tags : []).map((t: unknown) => String(t).slice(0, 40)).slice(0, 12);
      const qs = (Array.isArray(body.questions) ? body.questions : []).filter((q: any) => q && (q.type === type || q.kind === type)).slice(0, 40);
      if (!qs.length) return json({ error: "Nothing to add." }, 400);
      const row = bankRowOf(type, await bankAlike(type, qs));
      const keyOf = bankKey;
      const have = new Set(row.questions.map(keyOf));
      let added = 0;
      for (const q of qs) {
        const key = keyOf(q); if (!key || have.has(key) || row.questions.some((x: any) => nearDuplicate(x, q))) continue;
        have.add(key);
        const c = { ...q, id: "q_" + crypto.randomUUID().replace(/-/g, "").slice(0, 8), category, tags: [...new Set([...(q.tags || []), ...tags])] };
        delete c.used; delete c.fromBank; delete c.round;
        row.questions.push(c); added++;
      }
      if (added) await bankSave(row);
      return json({ added, skipped: qs.length - added, total: await bankCount(type) });
    }
    if (action === "lyrics_first") {
      // Beat the Intro: when does the first sung line start? LRCLIB (free, no key) keeps time-synced lyrics; only the timestamp of the
      // first line with words goes back, never the words. It is a suggestion tied to one recording: the host checks it by ear.
      const artist = String(body.artist || "").trim().slice(0, 120), track = String(body.track || "").trim().slice(0, 160);
      if (!track) return json({ error: "Which song? Fill in the song title first." }, 400);
      const get = async (url: string) => { const r = await fetch(url, { headers: { "User-Agent": "LetsQuiz (letsquiz.uk)" }, signal: AbortSignal.timeout(12000) }); return r.ok ? await r.json() : null; };
      let hit: any = null;
      try { hit = await get(`https://lrclib.net/api/get?artist_name=${encodeURIComponent(artist)}&track_name=${encodeURIComponent(track)}`); } catch { /* fall through to the search */ }
      if (!hit?.syncedLyrics) {
        try { const list = await get(`https://lrclib.net/api/search?track_name=${encodeURIComponent(track)}${artist ? `&artist_name=${encodeURIComponent(artist)}` : ""}`); hit = (Array.isArray(list) ? list : []).find((x: any) => x?.syncedLyrics) || hit; } catch { /* none */ }
      }
      if (!hit) return json({ error: "LRCLIB has nothing for that song. Tap the first sung word in by hand instead." }, 404);
      if (hit.instrumental) return json({ instrumental: true, track: hit.trackName, artist: hit.artistName });
      let first: number | null = null;
      for (const line of String(hit.syncedLyrics || "").split("\n")) {
        const m = line.match(/^\[(\d+):(\d+(?:\.\d+)?)\]\s*(.*)$/); if (!m) continue;
        const words = m[3].replace(/[\u266a\u266b\u2669\[\]\(\)]/g, "").trim();
        if (!/[\p{L}\p{N}]/u.test(words) || /^(instrumental|intro|music)$/i.test(words)) continue;
        first = Math.round((+m[1] * 60 + +m[2]) * 100) / 100; break;
      }
      if (first === null) return json({ error: "Found the song but its lyrics have no timings. Tap the first sung word in by hand." }, 404);
      return json({ firstAt: first, duration: +hit.duration || null, track: hit.trackName || track, artist: hit.artistName || artist });
    }
    if (action === "tune_search") {
      const term = String(body.term || "").trim().slice(0, 120);
      if (!term) return json({ error: "What song?" }, 400);
      return json({ results: await tuneSearch(term, 8) });
    }

    if (action === "picture") {
      const title = String(body.title || "").trim().slice(0, 120);
      if (!title) return json({ error: "What should the picture be of?" }, 400);
      const used = new Set<string>((Array.isArray(body.usedPictures) ? body.usedPictures : []).map((s: unknown) => String(s ?? "")));
      const pic = await wikiPicture(title, used);
      if (!pic) return json({ error: `No usable picture of “${title}” on Wikipedia. Try the article's exact title, or upload one.` }, 404);
      return json({ url: pic.url, source: pic.source });
    }

    if (action === "map") {
      const region = String(body.region || "").slice(0, 80);
      if (!region.trim()) return json({ error: "Which place?" }, 400);
      const map = await locationMap(region);
      if (!map) return json({ error: `No blank map of “${region}” could be found. Try the country or continent's usual English name, or “World”.` }, 404);
      return json({ url: map.url, region: map.name, bounds: map.bounds || null });
    }

    if (action === "more_wipeout") {
      // A Wipeout board needs more right answers than there are players. Asked for at game time once the host knows how many joined.
      if (!ANTHROPIC_KEY) return json({ error: "AI is not set up on the server." }, 503);
      const text = String(body.text || "").slice(0, 300);
      const right = (Array.isArray(body.right) ? body.right : []).map((s: unknown) => String(s ?? "").trim()).filter(Boolean).slice(0, 60);
      const wrong = (Array.isArray(body.wrong) ? body.wrong : []).map((s: unknown) => String(s ?? "").trim()).filter(Boolean).slice(0, 30);
      const need = Math.min(25, Math.max(1, Math.round(+body.need || 5)));
      if (!text) return json({ error: "No question." }, 400);
      const msg = await ask(anthropic(), {
        model: SONNET, max_tokens: 4000, output_config: { effort: "medium" },
        system: `You add answers to a Wipeout quiz board. The board is a list question; every answer on it must be short (a name or a few words) and either definitely fit the question or definitely not. You are asked for MORE answers that definitely fit. Verify with web search when unsure — one that does not truly fit ruins the round. Never repeat anything already on the board, in any spelling. Reply with JSON only: {"right":["..."]}`,
        messages: [{ role: "user", content: `Question: ${text}\nAlready on the board as RIGHT: ${right.join(" | ")}\nAlready on the board as WRONG: ${wrong.join(" | ")}\nGive ${need} more answers that definitely fit, most famous first.` }],
      });
      const out = extractJson(textOf(msg));
      const have = new Set([...right, ...wrong].map(norm));
      const extra = (Array.isArray(out?.right) ? out.right : []).map((s: unknown) => String(s ?? "").trim().slice(0, 60)).filter((s: string) => s && !have.has(norm(s)) && have.add(norm(s))).slice(0, need);
      return json({ right: extra });
    }

    if (action === "verify") {
      if (!ANTHROPIC_KEY) return json({ error: "AI is not set up on the server yet — add ANTHROPIC_API_KEY as a Supabase secret." }, 503);
      const items = (Array.isArray(body.questions) ? body.questions : [])
        .filter((q: any) => q && typeof q.id === "string" && typeof q.summary === "string")
        .slice(0, 6)
        .map((q: any) => ({ id: q.id.slice(0, 40), summary: q.summary.slice(0, 6000) }));
      if (!items.length) return json({ error: "Nothing to check." }, 400);
      return json(await verifyQuestions(items, body.premium === true));
    }

    if (action === "save_game") {
      const g = body.game || {};
      const report = g.report && typeof g.report === "object" ? g.report : null;
      if (report && JSON.stringify(report).length > 4_000_000) return json({ error: "That game's report is too large to save." }, 413);
      const rows = await rest(`quiz_games`, { method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify({
        code: String(g.code || "").slice(0, 12),
        quiz_id: UUID_RE.test(String(g.quiz_id)) ? g.quiz_id : null,
        title: String(g.title || "").slice(0, 120),
        players: Array.isArray(g.players) ? g.players.slice(0, 500) : [],
        questions: Math.max(0, Math.round(+g.questions || 0)),
        started_at: g.started_at || null,
        report,
      }) });
      return json({ ok: true, id: rows?.[0]?.id || null });
    }

    if (action === "game_timing") {
      // The host's hidden stopwatch: first question to the end of the final scores, kept in the game's report.
      if (!UUID_RE.test(String(body.id))) return json({ error: "Bad game id." }, 400);
      const tm = body.timing && typeof body.timing === "object" ? body.timing : null;
      if (!tm || JSON.stringify(tm).length > 100_000) return json({ error: "No timing to save." }, 400);
      const rows = await rest(`quiz_games?id=eq.${body.id}&select=report`);
      if (!rows?.[0]) return json({ error: "That game record no longer exists." }, 404);
      await rest(`quiz_games?id=eq.${body.id}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ report: { ...(rows[0].report || {}), timing: tm } }) });
      return json({ ok: true });
    }

    if (action === "warmup_board") {
      // Every warm-up and every device's score, best first, with when each game was played.
      const quizzes: any[] = (await rest(`quiz_quizzes?settings->warmup=not.is.null&select=id,title,warmup:settings->warmup,updated_at&order=updated_at.desc`)) || [];
      const rows: any[] = (await rest(`quiz_warmup_plays?select=code,season,quiz_id,game_code,pid,name,emoji,score,rank,players,bots,started_at,played_at,test_go,goes,has_answers:answers->0->>n&order=score.desc,played_at.asc&limit=5000`)) || [];
      return json({ warmups: quizzes.map((q) => { const w = q.warmup || {}, until = w.until && !isNaN(Date.parse(w.until)) ? Date.parse(w.until) : null;
        return { id: q.id, title: q.title, code: w.code || "", season: w.season || "", until: until ? new Date(until).toISOString() : null, from: w.from || null, week: +w.week || null, bonus: w.bonus || null, forQuiz: w.forQuiz || null, fun: !!w.fun, replay: !!w.replay, bots: Math.round(+w.bots || 3), open: w.open !== false && !(until && Date.now() >= until), switchedOff: w.open === false }; }), plays: rows });
    }

    if (action === "warmup_live") {
      // Who has started a warm-up go and not finished it (host only: the builder's scoreboard). Rows leave when the score is saved.
      let rows: any[] = [];
      try { rows = (await rest(`quiz_warmup_live?seen_at=gte.${new Date(Date.now() - 14 * 864e5).toISOString()}&select=code,season,quiz_id,pid,name,emoji,game_code,started_at,seen_at,progress,step,total&order=seen_at.desc&limit=500`)) || []; } catch (e) { console.warn("warmup_live", e); }
      return json({ live: rows, now: new Date().toISOString() });
    }

    if (action === "task_photos") {
      // The host's view of a task: every photo sent so far, as links that work for a day.
      const code = String(body.code || "").toUpperCase(), key = String(body.key || "");
      if (!TASK_CODE.test(code) || !TASK_KEY.test(key)) return json({ error: "Bad task." }, 400);
      return json({ photos: await taskList(code, key) });
    }

    if (action === "warmup_about") {
      // Who Said That?: the About You answers from the warm-up that leads up to this quiz (its newest one), for the
      // host to play back on the night. Names, the question and the answer; skips and blanks left out.
      if (!UUID_RE.test(String(body.quizId))) return json({ error: "Bad quiz id." }, 400);
      // Every warm-up that leads up to this quiz (one a week, say), so About You answers from any of them come back.
      const wus: any[] = (await rest(`quiz_quizzes?settings->warmup->>forQuiz=eq.${body.quizId}&select=id,title,settings&order=updated_at.desc&limit=12`)) || [];
      // Names to put beside an answer from someone who is not playing tonight: everyone in the last hosted quiz and
      // everyone who has played any warm-up (name and emoji only).
      const names: { name: string; emoji: string }[] = [], seenName = new Set<string>();
      const addName = (n: unknown, e: unknown) => { const name = String(n ?? "").trim().slice(0, 30), k = name.toLowerCase().replace(/[^a-z0-9]/g, ""); if (!k || seenName.has(k)) return; seenName.add(k); names.push({ name, emoji: String(e ?? "").slice(0, 8) }); };
      try {
        const last: any[] = (await rest(`quiz_games?select=players&order=started_at.desc&limit=1`)) || [];
        for (const p of (Array.isArray(last[0]?.players) ? last[0].players : [])) addName(p?.name, p?.emoji);
        for (const r of ((await rest(`quiz_warmup_plays?select=name,emoji&order=played_at.desc&limit=3000`)) || []) as any[]) addName(r.name, r.emoji);
      } catch { /* the names are a bonus: the answers still play without them */ }
      const w = wus[0]?.settings?.warmup; if (!w) return json({ about: [], warmup: null, names });
      const code = String(w.code || "").toUpperCase().replace(/[^A-Z0-9]/g, ""), season = String(w.season || "").replace(/[^A-Za-z0-9_-]/g, "");
      const rows: any[] = [];
      for (const x of wus) {
        const ww = x.settings?.warmup || {}, c = String(ww.code || "").toUpperCase().replace(/[^A-Z0-9]/g, ""), s = String(ww.season || "").replace(/[^A-Za-z0-9_-]/g, "");
        if (c && s) rows.push(...(((await rest(`quiz_warmup_plays?code=eq.${c}&season=eq.${s}&select=pid,name,emoji,answers&limit=5000`)) || []) as any[]));
      }
      const about: any[] = [];
      for (const r of rows) for (const a of (Array.isArray(r.answers) ? r.answers : [])) {
        const given = String(a?.given ?? "").trim();
        if (a?.type === "about" && given && !/^(skipped|—|-)$/i.test(given)) about.push({ pid: r.pid, name: r.name, emoji: r.emoji || "", prompt: String(a.text || "").slice(0, 240), answer: given.slice(0, 200) });
      }
      return json({ about, names, warmup: { id: wus[0].id, title: wus[0].title, code, season } });
    }

    if (action === "warmup_task_award") {
      // The host judges a warm-up's Taskmaster photos: picks = { pid: "1" | "2" | "3" | "w" }. The points go on (or come
      // off) those players' warm-up scores; judging again only moves the difference, so it can be changed freely.
      if (!UUID_RE.test(String(body.id))) return json({ error: "Bad warm-up id." }, 400);
      const quiz = (await rest(`quiz_quizzes?id=eq.${body.id}&select=id,settings,questions`))?.[0];
      const w = quiz?.settings?.warmup; if (!w) return json({ error: "That is not a warm-up." }, 404);
      const key = String(body.key || ""), q = (quiz.questions || []).find((x: any) => x?.id === key && x?.type === "task");
      if (!q) return json({ error: "That task is not in the warm-up." }, 404);
      const prizes = Array.isArray(q.prizes) ? q.prizes.map((x: any) => Math.round(+x || 0)) : [1000, 600, 300], worst = Math.round(+(q.worst ?? 300));
      const fresh: Record<string, number> = {}, picks: Record<string, string> = {};
      for (const [pid, v] of Object.entries(body.picks && typeof body.picks === "object" ? body.picks : {})) {
        if (!/^p_[a-z0-9]{6,12}$/.test(pid) || !["1", "2", "3", "w"].includes(String(v))) continue;
        picks[pid] = String(v);
        const d = v === "w" ? -worst : (prizes[+String(v) - 1] || 0);
        if (d) fresh[pid] = d;
      }
      const awards = { ...(w.taskAwards || {}) }, before: Record<string, number> = awards[key]?.d || {};
      const code = String(w.code || "").toUpperCase().replace(/[^A-Z0-9]/g, ""), season = String(w.season || "").replace(/[^A-Za-z0-9_-]/g, "");
      const moved: Record<string, number> = {};
      for (const pid of new Set([...Object.keys(before), ...Object.keys(fresh)])) {
        const diff = (fresh[pid] || 0) - (before[pid] || 0); if (!diff) continue;
        const row = (await rest(`quiz_warmup_plays?code=eq.${code}&season=eq.${season}&pid=eq.${pid}&select=score`))?.[0];
        if (!row) continue;
        await rest(`quiz_warmup_plays?code=eq.${code}&season=eq.${season}&pid=eq.${pid}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ score: Math.round(+row.score || 0) + diff }) });
        moved[pid] = diff;
      }
      awards[key] = { picks, d: fresh };
      await rest(`quiz_quizzes?id=eq.${quiz.id}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ settings: { ...quiz.settings, warmup: { ...w, taskAwards: awards } } }) });
      return json({ ok: true, moved, awards: fresh });
    }

    if (action === "quiz_toggle") {
      // The builder's on/off switch for a game people open by code (a warm-up, or a just-for-fun game): off, the code
      // still finds it but nobody can play; on again, it carries on with the same scoreboard.
      if (!UUID_RE.test(String(body.id))) return json({ error: "Bad quiz id." }, 400);
      const q = (await rest(`quiz_quizzes?id=eq.${body.id}&select=id,settings`))?.[0];
      if (!q?.settings?.warmup) return json({ error: "Only warm-ups and games played by code can be switched on and off." }, 400);
      const settings = { ...q.settings, warmup: { ...q.settings.warmup, open: !!body.on } };
      await rest(`quiz_quizzes?id=eq.${q.id}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ settings }) });
      return json({ ok: true, on: !!body.on });
    }

    if (action === "live_set") {
      // The host screen tells the server which code it is running a quiz under (so the builder, including the Traitors
      // phone panel and the Host button's "already running?" check, can find it) — or clears it with an empty code once the game ends.
      if (!UUID_RE.test(String(body.id))) return json({ error: "Bad quiz id." }, 400);
      const code = String(body.code || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12);
      const q = (await rest(`quiz_quizzes?id=eq.${body.id}&select=id,settings`))?.[0];
      if (!q) return json({ error: "That quiz no longer exists." }, 404);
      const settings = { ...(q.settings || {}) };
      if (code) settings.live = { code, at: new Date().toISOString() }; else delete settings.live;
      await rest(`quiz_quizzes?id=eq.${q.id}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ settings }) });
      return json({ ok: true });
    }

    if (action === "quiz_hide") {
      // The builder's Hide button: the quiz stays exactly as it is (and can still be hosted by its link), it just leaves the list.
      if (!UUID_RE.test(String(body.id))) return json({ error: "Bad quiz id." }, 400);
      const q = (await rest(`quiz_quizzes?id=eq.${body.id}&select=id,settings`))?.[0];
      if (!q) return json({ error: "That quiz no longer exists." }, 404);
      const settings = { ...(q.settings || {}) }; if (body.on) settings.hidden = true; else delete settings.hidden;
      await rest(`quiz_quizzes?id=eq.${q.id}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ settings }) });
      return json({ ok: true, hidden: !!body.on });
    }

    if (action === "quiz_status") {
      // The builder's workflow tag on a quiz card: test, editing, ready to play, or completed (or cleared back to none).
      if (!UUID_RE.test(String(body.id))) return json({ error: "Bad quiz id." }, 400);
      const status = String(body.status || "");
      if (status && !QUIZ_STATUSES.includes(status)) return json({ error: "Not a valid status." }, 400);
      const q = (await rest(`quiz_quizzes?id=eq.${body.id}&select=id,settings`))?.[0];
      if (!q) return json({ error: "That quiz no longer exists." }, 404);
      const settings = { ...(q.settings || {}) }; if (status) settings.status = status; else delete settings.status;
      await rest(`quiz_quizzes?id=eq.${q.id}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ settings }) });
      return json({ ok: true, status });
    }

    if (action === "quiz_share") {
      // The builder's switch for the play link: on, anyone with warmup?q=<id> can play the quiz on a phone (play_open); off, nobody can.
      if (!UUID_RE.test(String(body.id))) return json({ error: "Bad quiz id." }, 400);
      const q = (await rest(`quiz_quizzes?id=eq.${body.id}&select=id,settings`))?.[0];
      if (!q) return json({ error: "That quiz no longer exists." }, 404);
      const settings = { ...(q.settings || {}) }; if (body.on) settings.share = true; else delete settings.share;
      await rest(`quiz_quizzes?id=eq.${q.id}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ settings }) });
      return json({ ok: true, on: !!body.on });
    }

    if (action === "warmup_answers") {
      // One player's go, question by question: what they answered, the right answer and the points.
      const code = String(body.code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
      if (!code || !/^p_[a-z0-9]{6,12}$/.test(String(body.pid))) return json({ error: "Bad request." }, 400);
      const season = String(body.season || "").replace(/[^A-Za-z0-9_-]/g, "");
      const rows: any[] = (await rest(`quiz_warmup_plays?code=eq.${code}&season=eq.${season}&pid=eq.${body.pid}&select=name,emoji,score,played_at,answers`)) || [];
      return json({ play: rows[0] || null });
    }

    if (action === "warmup_forget") {
      // The host lets a device play again. keep: a practice go (the row and its score stay; the device may play once
      // more and its first score stands). Otherwise the row goes, and the next go is the one that counts.
      const code = String(body.code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
      if (!code || !/^p_[a-z0-9]{6,12}$/.test(String(body.pid))) return json({ error: "Bad request." }, 400);
      const season = String(body.season || "").replace(/[^A-Za-z0-9_-]/g, "");
      if (body.keep) await rest(`quiz_warmup_plays?code=eq.${code}&season=eq.${season}&pid=eq.${body.pid}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ test_go: true }) });
      else await rest(`quiz_warmup_plays?code=eq.${code}&season=eq.${season}&pid=eq.${body.pid}`, { method: "DELETE" });
      return json({ ok: true, keep: !!body.keep });
    }

    if (action === "warmup_clash") {
      // Anything the warm-up shares with its quiz: the same question, a game row asking the same thing, or the same
      // answer to a question about the same thing. Both quizzes are read whole, game rows included.
      if (!UUID_RE.test(String(body.id))) return json({ error: "Bad warm-up id." }, 400);
      const w = (await rest(`quiz_quizzes?id=eq.${body.id}&select=id,title,settings,questions`))?.[0];
      if (!w) return json({ error: "That warm-up no longer exists." }, 404);
      const against = UUID_RE.test(String(body.against || "")) ? body.against : w.settings?.warmup?.forQuiz;
      if (!against || !UUID_RE.test(String(against))) return json({ clashes: [], against: null });
      const f = (await rest(`quiz_quizzes?id=eq.${against}&select=id,title,questions`))?.[0];
      if (!f) return json({ clashes: [], against: null });
      return json({ against: { id: f.id, title: f.title }, clashes: quizClashes(w.questions || [], f.questions || []) });
    }

    if (action === "games") {
      const rows = await rest(`quiz_games?select=id,code,quiz_id,title,players,questions,started_at,ended_at&order=ended_at.desc&limit=100`);
      return json({ games: rows || [] });
    }

    if (action === "game") {
      if (!UUID_RE.test(String(body.id))) return json({ error: "Bad game id." }, 400);
      const rows = await rest(`quiz_games?id=eq.${body.id}&select=*`);
      if (!rows?.[0]) return json({ error: "That game record no longer exists." }, 404);
      return json({ game: rows[0] });
    }

    return json({ error: "Unknown action." }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: friendly(String((e as Error)?.message || e)) }, 500);
  }
});

// ---------------------------------------------------------------- Blockbusters sides
/** The great debates, so everyone picks a side they believe in: [name, colour, name, colour]. Keep in step with assets/common.js. */
const BB_TEAM_PAIRS: [string, string, string, string][] = [
  ["Pineapple on Pizza", "#ffd23f", "No Pineapple, Thank You", "#e21b3c"],
  ["Marmite: Love It", "#ffd23f", "Marmite: Hate It!", "#6b3e1f"],
  ["MJ Did It!", "#c0c0c0", "MJ Is the King of Pop!", "#e21b3c"],
  ["Milk In First", "#f2f2f2", "Tea Bag In First", "#8b5a2b"],
  ["It's Called Dinner", "#26890c", "It's Called Tea", "#1368ce"],
  ["Die Hard's a Xmas Film", "#e21b3c", "It's an Action Film!", "#26890c"],
  ["We Were on a Break!", "#7b2ff7", "Not on a Break, Ross", "#ff7ab6"],
  ["Jaffa Cake: a Cake", "#ff8c1a", "Jaffa Cake: a Biscuit", "#5a3a1a"],
  ["Rose Had Room for Jack", "#1368ce", "The Door Was Too Small", "#ff7ab6"],
  ["Team Ant", "#ffd23f", "Team Dec", "#1368ce"],
  ["Oasis", "#e21b3c", "Blur", "#1368ce"],
  ["Toilet Roll Over", "#f2f2f2", "Toilet Roll Under", "#7fb3ff"],
  ["Crisps IN the Sarnie", "#ffd23f", "Crisps on the Side", "#26890c"],
  ["Ketchup in the Fridge", "#e21b3c", "Ketchup in the Cupboard", "#8b5a2b"],
  ["Cat People", "#ff7ab6", "Dog People", "#8b5a2b"],
  ["Scone Rhymes With Gone", "#ffd23f", "Scone Rhymes With Bone", "#e21b3c"],
  ["Socks With Sandals", "#26890c", "Absolutely Not", "#e21b3c"],
  ["Early Birds", "#ffd23f", "Night Owls", "#1b1544"],
  ["Christmas Starts Nov 1st", "#e21b3c", "Not Till December!", "#26890c"],
  ["Newcastle", "#f2f2f2", "Sunderland", "#e21b3c"],
];
function bbTeams() { const p = BB_TEAM_PAIRS[Math.floor(Math.random() * BB_TEAM_PAIRS.length)]; return [{ name: p[0], color: p[1] }, { name: p[2], color: p[3] }]; }

// ---------------------------------------------------------------- warm-up v quiz
const CLASH_STOP = new Set("which what where when whose does were that this with from have into about their there these those they them than then name named first most many much only also over under after before your called known order release earliest latest shortest longest smallest biggest".split(" "));
/** Every question and game row in a quiz, with its answer, for comparing two quizzes. */
function clashItems(qs: any[]) {
  const out: any[] = [];
  qs.forEach((q, i) => {
    if (!q || q.type === "slide") return;
    const right = q.type === "choice" ? (q.options || []).find((o: any) => o.id === q.correct)?.text : q.type === "smash" ? q.smash : q.type === "wheel" ? q.phrase : q.type === "pin" ? q.place : q.type === "rhyme" ? `${q.answer1} ${q.answer2}` : Array.isArray(q.answers) ? q.answers[0] : "";
    const text = q.type === "smash" ? `${q.text} ${q.pictureAnswer || ""}` : q.type === "wheel" ? q.phrase : q.type === "reveal" ? `${q.text} ${right}` : q.text;
    if (text) out.push({ i, row: -1, type: q.kind || q.type, text: String(text), answer: String(right || "") });
    (Array.isArray(q.bank) ? q.bank : []).forEach((b: any, j: number) => out.push({ i, row: j, type: q.type, text: String(b?.text || ""), answer: String(b?.options?.[0] ?? "") }));
    if (Array.isArray(q.prompts)) q.prompts.forEach((p: any, j: number) => out.push({ i, row: j, type: "unique", text: String(typeof p === "string" ? p : p?.p || ""), answer: "" }));
  });
  return out;
}
const clashWords = (s: string) => new Set(norm(s).split(" ").filter((w) => w.length > 3 && !CLASH_STOP.has(w)));
/** Pairs of items the two quizzes share. Picture Reveal and 20 Questions compare by answer only. */
function quizClashes(a: any[], b: any[]) {
  const A = clashItems(a), B = clashItems(b), out: any[] = [];
  for (const x of A) for (const y of B) {
    const wa = clashWords(x.text), wb = clashWords(y.text), common = [...wa].filter((t) => wb.has(t)).length;
    const ax = norm(x.answer), ay = norm(y.answer), sameAns = ax.length > 3 && ax === ay && !/^(true|false|yes|no)$/.test(ax);
    const textSame = common >= 3 && common / Math.max(1, Math.min(wa.size, wb.size)) >= 0.5;
    const generic = /^(picture reveal|20 questions|say what you see|catchphrase|draw it|only one|hot potato|king of the hill|the chase|blockbusters|play your cards right)/i.test(x.text);
    if ((textSame && !generic) || (sameAns && (common >= 1 || x.type === "reveal" || x.type === "twenty" || y.type === "reveal" || y.type === "twenty"))) {
      out.push({ warmup: x, quiz: y, why: textSame ? "same question" : "same answer" });
    }
  }
  return out.slice(0, 200);
}

// ---------------------------------------------------------------- Kahoot import
function kahootId(s: string): string { const m = String(s || "").match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i); return m ? m[0].toLowerCase() : ""; }
const unhtml = (s: unknown) => String(s ?? "").replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
/** One Kahoot slide in the writer's raw shape, or null for slides with no quiz equivalent (polls, word clouds, content). */
function kahootRaw(k: any): any | null {
  const text = unhtml(k.question || k.title), time = Math.max(5, Math.min(120, Math.round((+k.time || 20000) / 1000)));
  const ch = (Array.isArray(k.choices) ? k.choices : []).map((c: any) => ({ t: unhtml(c.answer), ok: !!c.correct })).filter((c: any) => c.t);
  if (!text) return null;
  if (k.type === "quiz" || k.type === "multiple_select_quiz") {
    if (ch.length < 2 || !ch.some((c: any) => c.ok)) return null;
    const right = ch.find((c: any) => c.ok).t, rest = ch.filter((c: any) => c.t !== right).map((c: any) => c.t);
    if (ch.length === 2 && ch.every((c: any) => /^(true|false)$/i.test(c.t))) return { type: "tf", text, answer: /^true$/i.test(right), time };
    return { type: "choice", text, options: [right, ...rest].slice(0, 4), answer: right, time };
  }
  if (k.type === "true_false") { const right = ch.find((c: any) => c.ok)?.t || ""; return /^(true|false)$/i.test(right) ? { type: "tf", text, answer: /^true$/i.test(right), time } : null; }
  if (k.type === "open_ended") return ch.length ? { type: "text", text, answers: ch.map((c: any) => c.t), time } : null;
  if (k.type === "jumble") return ch.length >= 2 ? { type: "order", text, items: ch.map((c: any) => c.t), hint: "", time } : null;
  return null;
}
async function kahootFinish(raws: { raw: any; image?: string }[]): Promise<any[]> {
  const out: any[] = [];
  for (const { raw, image } of raws) {
    const { questions } = await finishRaw([raw], 1, [], false);
    const q = questions[0]; if (!q) continue;
    q.time = raw.time; if (raw.kn) q.kn = raw.kn; if (raw.kpic) q.kpic = raw.kpic; if (raw.kvideo) q.kvideo = true;
    if (image) q.media = { kind: "image", url: image, credit: "Kahoot" };
    out.push(q);
  }
  return out;
}
async function kahootFetch(uuid: string): Promise<{ title: string; description: string; questions: any[]; skipped: number } | null> {
  try {
    const r = await fetch(`https://create.kahoot.it/rest/kahoots/${uuid}`, { headers: { accept: "application/json" } });
    if (!r.ok) return null;
    const d = await r.json();
    const slides = Array.isArray(d.questions) ? d.questions : [];
    const raws = slides.map((k: any) => ({ raw: kahootRaw(k), image: typeof k.image === "string" && /^https:\/\//.test(k.image) ? k.image : undefined })).filter((x: any) => x.raw);
    return { title: unhtml(d.title) || "Kahoot quiz", description: unhtml(d.description), questions: await kahootFinish(raws), skipped: slides.length - raws.length };
  } catch { return null; }
}
/** Claude reads printed Kahoot pages: every question, its answers in screen order, which are ticked, and the page link. */
async function kahootRead(pages: string[]): Promise<any> {
  const content: any[] = pages.map((p) => { const m = p.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/); return m ? { type: "image", source: { type: "base64", media_type: m[1], data: m[2] } } : null; }).filter(Boolean);
  if (!content.length) throw new Error("The PDF pages could not be read.");
  content.push({ type: "text", text: `These are the pages of a Kahoot quiz, printed from Kahoot's website. Read every question slide in order across all pages and reply with JSON only, no prose:
{"title":"the quiz title","url":"the create.kahoot.it link printed in the page header or footer, copied exactly character by character, or null","questions":[{"n":1,"type":"quiz | true_false | type_answer | puzzle | poll | other","question":"the question wording, exactly","answers":["answers in screen order: top-left, top-right, bottom-left, bottom-right"],"correct":[0-based indexes of the answers marked with a tick],"page":1,"picture":[0.1,0.2,0.3,0.4],"video":false}]}
"page" is which image the slide is on (1 = the first image). "picture" is the box around the photo or drawing inside that slide, as [left, top, right, bottom] fractions (0 to 1) of that whole image's width and height, drawn tightly round the picture itself and not the purple background, or null when the slide has no picture. "video" is true when the slide shows "Video no longer supported" in place of its media.
"n" is the slide number printed above each slide (as in "7 - Quiz"). Copy wording exactly as printed, including capitals. Skip nothing, except a slide cut off at the top or bottom edge of a page whose answers you cannot fully see.` });
  const msg = await anthropic().messages.create({ model: SONNET, max_tokens: 16000, messages: [{ role: "user", content }] });
  const t = textOf(msg); const j = t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1);
  let read: any; try { read = JSON.parse(j); } catch { throw new Error("The PDF could not be read as a Kahoot. Try a clearer printout, or paste the Kahoot's link."); }
  read.usage = usageOf(msg, SONNET);
  return read;
}
async function kahootFromRead(read: any): Promise<{ title: string; description: string; questions: any[]; skipped: number }> {
  const slides = Array.isArray(read.questions) ? read.questions : [];
  const raws = slides.map((q: any) => {
    const answers = (Array.isArray(q.answers) ? q.answers : []).map((a: unknown) => String(a ?? "").trim()).filter(Boolean);
    const correct = (Array.isArray(q.correct) ? q.correct : []).map((n: any) => +n).filter((n: number) => n >= 0 && n < answers.length);
    const type = q.type === "true_false" ? "true_false" : q.type === "type_answer" ? "open_ended" : q.type === "puzzle" ? "jumble" : q.type === "quiz" ? "quiz" : "other";
    const raw = kahootRaw({ type, question: q.question, time: 20000, choices: answers.map((a: string, i: number) => ({ answer: a, correct: type === "jumble" || type === "open_ended" || correct.includes(i) })) });
    if (raw && +q.n > 0) raw.kn = Math.round(+q.n); // the slide number, so pages read in batches can be stitched back together
    const box = Array.isArray(q.picture) && q.picture.length === 4 && q.picture.every((v: any) => isFinite(+v) && +v >= 0 && +v <= 1) ? q.picture.map(Number) : null;
    if (raw && box && box[2] - box[0] > 0.02 && box[3] - box[1] > 0.02 && +q.page >= 1) raw.kpic = { page: (read.offset || 0) + Math.round(+q.page) - 1, box };
    if (raw && q.video === true) raw.kvideo = true;
    return { raw };
  }).filter((x: any) => x.raw);
  return { title: String(read.title || "Kahoot quiz").trim(), description: "", questions: await kahootFinish(raws), skipped: slides.length - raws.length };
}

// ---------------------------------------------------------------- the question bank
//
// Pre-written questions, one quiz_bank row each (see bankRow below). Each item carries category/tags for matching
// a themed round and a "used" stamp once it has gone into a quiz, so it never comes round again.
const BANK_LOW = 25;
const EVERGREEN = ["club", "dingbat", "wheel", "pin", "tune", "catchphrase", "conundrum", "reveal", "survey", "unique", "twenty", "cards"]; // theme-free types: any unused item will do when the round has no matching one
/** What makes two items "the same": the phrase for dingbats and wheels, the place for pins, the track for tunes, the wording otherwise. */
function bankKey(q: any): string { if (q?.kind === "conundrum") return "cn:" + norm((q.answers || [])[0] || ""); if (q?.type === "unique") return "uq:" + norm((q.prompts || []).slice(0, 4).map((p: any) => typeof p === "string" ? p : p?.p || "").join(" ")); if (q?.kind === "reveal") return "rv:" + norm((q.answers || [])[0] || ""); if (q?.media?.kind === "youtube" && q.media.videoId) return "yt:" + q.media.videoId; if (q?.media?.kind === "image" && q.media.source && /which .*(flag|picture|this)/i.test(q.text || "")) return "img:" + q.media.source; return norm(q?.type === "dingbat" || q?.type === "twenty" ? (q.answers || [])[0] || "" : q?.type === "tune" ? `${q.track} ${q.artist}` : q?.type === "pin" ? q.place || q.text : q?.phrase || q?.text || ""); }
/** The right answer of a finished question, as plain text, for near-duplicate checks. */
function bankAnswer(q: any): string {
  if (!q) return "";
  if (q.type === "choice") return String((q.options || []).find((o: any) => o.id === q.correct)?.text || "");
  if (q.type === "tf") return String(q.answer);
  if (q.type === "wheel") return String(q.phrase || "");
  if (q.type === "pin") return String(q.place || "");
  if (q.type === "tune") return `${q.track} ${q.artist}`;
  if (q.type === "smash") return `${q.pictureAnswer} ${q.clueAnswer}`;
  if (q.type === "order" || q.type === "sort" || q.type === "match") return (q.items || q.pairs || []).map((i: any) => i.text || i.left || "").join(" ");
  if (q.type === "wipeout") return (q.right || []).map((i: any) => i.text || "").join(" ");
  if (q.type === "race") return (q.bank || []).map((b: any) => b.text || "").join(" ");
  if (q.type === "cards") return (q.cards || []).map((c: any) => c.label || "").join(" ");
  return String((q.answers || [])[0] || "");
}
const DUP_STOP = new Set(["which", "what", "who", "where", "when", "this", "that", "these", "those", "from", "with", "does", "were", "was", "the", "and", "for", "has", "have", "had", "his", "her", "their", "its", "into", "name", "called", "many", "much", "following"]);
const SURVEY_STOP = new Set(["asked", "room", "something", "someone", "people", "you", "youd", "your", "would", "might", "could", "find", "see", "take", "famous", "person", "thing", "things"]);
const tokens = (s: string) => new Set(norm(s).split(" ").filter((w) => w.length >= 3 && !DUP_STOP.has(w)));
/** True when two items ask the same thing another way: same answer and most of the same words, or nearly identical wording. */
function nearDuplicate(a: any, b: any): boolean {
  if (a.type !== b.type) return false;
  const ka = bankKey(a), kb = bankKey(b);
  if (ka && ka === kb) return true;
  if (a.kind === "conundrum" || b.kind === "conundrum") return false; // one word each: the same word already has the same key
  // Rounds made of lists all read alike ("Put these in order, earliest first"): what makes them the same is their items.
  if (a.type === "twenty" || a.type === "unique" || a.type === "dingbat") return false; // one answer each: the same answer already has the same key ("Big Bang" is not "Big")
  if (["order", "sort", "match", "wipeout", "race", "cards"].includes(a.type)) { const x = norm(bankAnswer(a)), y = norm(bankAnswer(b)); return !!x && x === y; }
  if (a.type === "pin") return false; // a pin is its place: Brighton Palace Pier is not Brighton, Washington Old Hall is not Washington, D.C.
  if (ka.startsWith("img:") || kb.startsWith("img:") || ka.startsWith("yt:") || kb.startsWith("yt:")) return false; // different picture or clip = different question
  // Family Fortunes prompts all share their wording ("We asked the room: name something people…"), so only the
  // words that say what is being asked count: "in a garden shed" is not "in a handbag".
  const survey = a.kind === "survey" || b.kind === "survey";
  const words = (s: string) => survey ? new Set([...tokens(s)].filter((w) => !SURVEY_STOP.has(w))) : tokens(s);
  const ta = words(ka), tb = words(kb);
  if (!ta.size || !tb.size) return false;
  let shared = 0; for (const w of ta) if (tb.has(w)) shared++;
  const overlap = shared / Math.min(ta.size, tb.size);
  const sameAnswer = a.type !== "tf" && ta.size >= 3 && tb.size >= 3 && norm(bankAnswer(a)) === norm(bankAnswer(b)) && norm(bankAnswer(a)).length > 1;
  return overlap >= 0.8 || (sameAnswer && overlap >= 0.5);
}
// The bank lives in quiz_bank, one row per question: q is the whole item, and type / category / difficulty /
// used sit beside it for counting and filtering. bankRow(type) hands back ONE object per type holding that type's
// questions in order, as the rest of the code expects, and remembers each item as it was loaded; bankSave() then
// writes only what changed: new or edited items are upserted, removed ones deleted. (It used to be a few
// quiz_quizzes rows of several MB each, so every small change rewrote megabytes and reads hit the statement timeout.)
const BANK_LABEL: Record<string, string> = { choice: "Multiple choice", text: "Type the answer", order: "Put in order", pin: "Drop the pin", match: "Match up", tf: "True or false", sort: "Categorise", wipeout: "Wipeout", race: "The Race", smash: "Answer Smash", wheel: "Wheel of Fortune", highlow: "Highbrow Lowbrow", rhyme: "Rhyme Time", club: "The 1% Club", catchphrase: "Catchphrase", conundrum: "Countdown Conundrum", reveal: "Picture Reveal", survey: "Family Fortunes", unique: "Only One", dingbat: "Dingbats", tune: "Name That Tune", nearest: "Nearest Wins", draw: "Draw It", twenty: "20 Questions", cards: "Play Your Cards Right" };
const BANK_PAGE = 1000; // PostgREST hands back at most this many rows a request
async function restAll(path: string): Promise<any[]> {
  const out: any[] = [];
  for (let from = 0; ; from += BANK_PAGE) {
    const page: any[] = (await rest(`${path}&limit=${BANK_PAGE}&offset=${from}`)) || [];
    out.push(...page);
    if (page.length < BANK_PAGE) return out;
  }
}
async function bankRow(type: string): Promise<any> {
  const questions = (await restAll(`quiz_bank?type=eq.${encodeURIComponent(type)}&select=q&order=pos`)).map((r) => r.q);
  return bankRowOf(type, questions);
}
function bankRowOf(type: string, questions: any[]): any {
  const orig = new Map<string, string>(); for (const q of questions) if (q?.id) orig.set(q.id, JSON.stringify(q));
  return { id: "bank:" + type, title: `Question bank: ${BANK_LABEL[type] || type}`, settings: { bank: true, type }, questions, _orig: orig };
}
/**
 * Only the part of a type's bank a pick can use: unused rows, and of those just the named categories, or just the
 * "well I never" facts, or (for the big types, when any question will do) a random sample plus every wow fact and the
 * signature categories. Reading whole types for every pick spent 22 GB of the Free plan's 5 GB monthly egress in one
 * day (26 Sept 2026). bankSave works on this as on a full row: it writes what changed and deletes nothing.
 */
async function bankPool(type: string, { categories = null as string[] | null, wowOnly = false, sample = 0 } = {}): Promise<any> {
  const base = `quiz_bank?type=eq.${encodeURIComponent(type)}&used=is.false&select=q`;
  const quote = (s: string) => '"' + String(s).split("\\").join("\\\\").split('"').join('\\"') + '"';
  let qs: any[] = [];
  if (categories && categories.length) {
    qs = (await restAll(`${base}&category=ilike(any).${encodeURIComponent("{" + categories.map(quote).join(",") + "}")}&order=pos`)).map((r) => r.q);
  } else if (wowOnly) {
    qs = (await restAll(`${base}&q->>wow=eq.true&order=pos`)).map((r) => r.q);
  } else if (sample > 0) {
    const rnd: any[] = (await rest(`rpc/quiz_bank_sample`, { method: "POST", body: JSON.stringify({ t: type, n: sample }) })) || [];
    const also = SIGNATURE.map((s) => quote(s.cat)).join(",");
    const extra = (await restAll(`${base}&or=${encodeURIComponent(`(q->>wow.eq.true,category.in.(${also}))`)}&order=pos`)).map((r) => r.q);
    const seen = new Set<string>();
    for (const r of [...extra, ...rnd]) { const q = r && typeof r === "object" && "quiz_bank_sample" in r ? r.quiz_bank_sample : r; if (q?.id && !seen.has(q.id)) { seen.add(q.id); qs.push(q); } }
  } else {
    qs = (await restAll(`${base}&order=pos`)).map((r) => r.q);
  }
  return bankRowOf(type, qs);
}
// The helpers below read just the rows one job needs, so the work stays in the database (see the
// 20270102150000_quiz_bank_lean migration). Each hands back a part-row that bankSave can write as usual.
const rpc = (fn: string, args: Record<string, unknown>) => rest(`rpc/${fn}`, { method: "POST", body: JSON.stringify(args) });
const LIST_TYPES = ["order", "sort", "match", "wipeout", "race", "cards"]; // two of these are the same when their lists are
/** What quiz_bank_alike needs to find the rows a question might repeat; nearDuplicate still makes the decision. */
function probeOf(q: any, keyOnly = false) {
  const key = bankKey(q), survey = q?.kind === "survey", list = !keyOnly && LIST_TYPES.includes(q?.type);
  const noWords = keyOnly || list || q?.kind === "conundrum" || ["twenty", "unique", "dingbat", "pin"].includes(q?.type) || /^(img|yt):/.test(key);
  const words = noWords ? [] : [...tokens(key)].filter((w) => !survey || !SURVEY_STOP.has(w));
  return { key, words, list, answer: keyOnly || q?.type === "tf" ? "" : norm(bankAnswer(q)) };
}
async function bankAlike(type: string, items: any[], keyOnly = false): Promise<any[]> {
  if (!items.length) return [];
  return (await rpc("quiz_bank_alike", { t: type, probes: items.map((q) => probeOf(q, keyOnly)), stop: [...DUP_STOP], survey_stop: [...SURVEY_STOP] })) || [];
}
async function bankByIds(type: string, ids: unknown[]): Promise<any[]> {
  const clean = [...new Set(ids.map((id) => String(id || "").replace(/["\\]/g, "")).filter(Boolean))], out: any[] = [];
  for (let i = 0; i < clean.length; i += 100) {
    const list = encodeURIComponent(clean.slice(i, i + 100).map((id) => `"${id}"`).join(","));
    out.push(...((await rest(`quiz_bank?type=eq.${encodeURIComponent(type)}&id=in.(${list})&select=q&order=pos`)) || []).map((r: any) => r.q));
  }
  return out;
}
const onceEach = (qs: any[]) => [...new Map(qs.map((q) => [q.id, q])).values()];
/** The bank rows these questions came from (by bankId) or, for the rest, might repeat. */
async function bankMatching(type: string, items: any[]): Promise<any> {
  const own = await bankByIds(type, items.map((q) => q.bankId));
  const rest_ = items.filter((q) => !own.some((x) => x.id === q.bankId));
  return bankRowOf(type, onceEach([...own, ...(await bankAlike(type, rest_))]));
}
const bankCount = async (type: string): Promise<number> => +(await rpc("quiz_bank_count", { t: type })) || 0;
/** A themed pick: the unused rows that share a telling word with the brief, and which words those were. */
async function bankThemed(type: string, about: string): Promise<any> {
  const words = [...WORD(about)].filter((w) => !THEME_STOP.has(w));
  const r = await rpc("quiz_bank_themed", { t: type, words, about: " " + norm(about) + " ", fallback: EVERGREEN.includes(type) ? 200 : 0 });
  return { ...bankRowOf(type, r?.rows || []), want: r?.words || [] };
}
async function bankSave(row: any) {
  const type = String(row.settings?.type || "");
  const orig: Map<string, string> = row._orig || new Map();
  const now = new Date().toISOString(), up: any[] = [], seen = new Set<string>();
  for (const q of row.questions) {
    if (!q || typeof q !== "object") continue;
    if (!q.id) q.id = "q_" + crypto.randomUUID().replace(/-/g, "").slice(0, 8);
    seen.add(q.id);
    const str = JSON.stringify(q);
    if (orig.get(q.id) === str) continue;
    up.push({ id: q.id, type, category: String(q.category || ""), difficulty: String(q.difficulty || ""), used: !!q.used, q, updated_at: now });
    orig.set(q.id, str);
  }
  for (let i = 0; i < up.length; i += 200) await rest(`quiz_bank?on_conflict=id`, { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(up.slice(i, i + 200)) });
  // Deletes are limited to this type, so an item bank_move has just saved under another type is left alone.
  const gone = [...orig.keys()].filter((id) => !seen.has(id));
  for (let i = 0; i < gone.length; i += 100) await rest(`quiz_bank?type=eq.${encodeURIComponent(type)}&id=in.(${gone.slice(i, i + 100).map((id) => `"${id}"`).join(",")})`, { method: "DELETE" });
  for (const id of gone) orig.delete(id);
  row._orig = orig;
}
const bankLevel = (d: string) => (["easy", "medium", "hard"].includes(d) ? d : "unrated") as "easy" | "medium" | "hard" | "unrated";
/** Per-type totals from the quiz_bank_counts view (one line per type, category, difficulty and used). */
function bankStatus(counts: any[]) {
  const out: Record<string, { total: number; unused: number; low: boolean; mix: Record<string, number> }> = {};
  for (const c of counts) {
    const s = out[c.type] ||= { total: 0, unused: 0, low: false, mix: { easy: 0, medium: 0, hard: 0, unrated: 0 } };
    s.total += c.n; if (!c.used) { s.unused += c.n; s.mix[bankLevel(c.difficulty)] += c.n; }
  }
  for (const s of Object.values(out)) s.low = s.unused < BANK_LOW;
  return out;
}
/** The same counts cut by category (the topic an item was written for), with how many of each type it holds. */
function bankCategories(counts: any[]) {
  const out: Record<string, { total: number; unused: number; mix: Record<string, number>; types: Record<string, { total: number; unused: number }> }> = {};
  for (const c of counts) {
    const cat = out[c.category || ""] ||= { total: 0, unused: 0, mix: { easy: 0, medium: 0, hard: 0, unrated: 0 }, types: {} };
    const t = cat.types[c.type] ||= { total: 0, unused: 0 };
    cat.total += c.n; t.total += c.n;
    if (c.used) continue;
    cat.unused += c.n; t.unused += c.n; cat.mix[bankLevel(c.difficulty)] += c.n;
  }
  return out;
}
const WORD = (s: string) => new Set(norm(s).split(" ").filter((w) => w.length >= 4));
/** Words in a round's title or brief that say nothing about its theme ("Round 1", "questions about the show"). */
const THEME_STOP = new Set(["round", "rounds", "quiz", "quizzes", "question", "questions", "about", "based", "show", "shows", "series", "programme", "program", "from", "with", "that", "this", "these", "those", "their", "there", "what", "which", "some", "more", "most", "only", "mixed", "general", "knowledge", "trivia", "easy", "hard", "medium", "difficult", "tricky", "family", "friendly", "answer", "answers", "each", "every", "make", "made", "write", "include", "including", "like", "also", "just", "plus", "other", "things", "stuff", "anything", "everything", "famous", "popular", "classic", "best", "good", "great", "topic", "theme", "themed", "fun", "please", "want", "should", "would", "could", "about", "into", "over", "under", "your", "them", "they", "have", "been", "will", "than", "then", "when", "where", "while", "people", "players", "player", "team", "teams", "night", "tonight", "week", "weekly", "new", "untitled", "incorrect", "correct", "wrong", "right", "often", "think", "thinks", "thought", "actually", "really", "commonly", "usually", "mistake", "mistaken", "mistakes", "confuse", "confused", "trick", "tricks", "trap", "traps", "option", "options", "similar", "include", "includes", "adding", "fake", "real", "list", "lists", "ones", "called", "sound", "sounds", "instead", "rather", "though", "wipeout", "race", "smash", "catchphrase", "dingbat", "dingbats"]);
const JUNK_CATEGORY = /^(round\s*\d*|new quiz|untitled.*|ai quiz|quiz|general|test.*)$/i;
/** The games' own names. A round called "Wipeout" says which game it is, not what it is about, so these never count as a theme. */
const GAME_NAME = /^(the\s+)?(wipeout|race|hot potato|king of the hill|blockbusters|the chase|chase|answer smash|smash|wheel of fortune|wheel|dingbats?|catchphrase|rhyme time|highbrow,? lowbrow|1% club|one per ?cent club|name that tune|multiple choice|true or false|true\/false|type the answer|put in order|drop the pin|match up|categorise|categorize|nearest wins|draw it|picture reveal|reveal|family fortunes|only one)( round)?$/i;
const junkCategory = (c: string) => JUNK_CATEGORY.test(c) || GAME_NAME.test(c.trim());
/** Games built on a race's bank of quick questions, with the settings each starts with. They never get bank rows of their own. */
const RACE_GAMES: Record<string, { label: string; set: () => Record<string, unknown> }> = {
  potato: { label: "Hot Potato", set: () => ({ fuseMin: 40, fuseMax: 90, perCorrect: 50, penalty: 300, time: 90 }) },
  koth: { label: "King of the Hill", set: () => ({ target: 3, prize: 1000, answerSecs: 3, perPoint: 100, maxRounds: 12, time: 15 }) },
  chase: { label: "The Chase", set: () => ({ headStart: 2, target: 5, teamPrize: 1000, chaserPrize: 200, time: 15 }) },
  blockbusters: { label: "Blockbusters", set: () => ({ teams: bbTeams(), hexPoints: 50, prize: 500, time: 20 }) },
};
/** A race (from the bank or freshly written) reshaped into one of those games: same questions, the game's own title and settings. */
function raceToGame(q: any, game: string) {
  const set = RACE_GAMES[game].set();
  const c = { ...q, type: game, ...set };
  for (const k of ["target", "maxWrong", "perCorrect", "prize", "prize2", "prize3", "forfeit"]) if (!(k in set)) delete c[k];
  c.text = `${RACE_GAMES[game].label}: ${String(q.text || "").replace(/^the race\s*[:\-–—]\s*/i, "").trim() || "quick-fire questions"}`;
  return c;
}
const GENERIC = /general knowledge|anything|mixed bag|pot ?luck|pub quiz|warm.?up|quick.?fire|random|bit of everything|a mix\b|mixed round/i;

// ---------------------------------------------------------------- what makes a quiz feel mixed
// The host's rules (Sept 2026 feedback): a mixed round is mixed in subject, difficulty AND the shape of question, so
// "Which flag…", "Which organ…", "Which company makes…" never pile up; far fewer easy questions; at least 15% "well I
// never knew that" facts; nothing a North East room gets for free; no two questions with the same answer.
/** Question shapes that feel samey when they repeat. One of each per mixed round; the first group at most twice a quiz. */
const PATTERNS: [string, RegExp][] = [
  ["flag", /\bflags?\b/i], ["capital", /\bcapital\b/i], ["body", /\b(organs?|bones?|glands?|muscles?)\b/i],
  ["maker", /\b(which|what) (company|brand|firm|manufacturer|car ?maker)\b|\bmade by\b|\bwho makes\b|\bmanufactur/i],
  ["currency", /\bcurrenc(y|ies)\b/i], ["monarch", /\b(king|queen|monarch|reigned|throne)\b/i], ["invent", /\binvent/i],
  ["planet", /\bplanets?\b/i], ["element", /\b(chemical (element|symbol)|element|periodic table)\b/i],
  ["collective", /\bcollective noun\b|\ba group of \w+ (is )?called\b|\bwhat is a group of\b/i], ["young", /\b(baby|young)\b.*\bcalled\b/i],
  ["translate", /\b(french|spanish|german|italian|latin|welsh|greek|japanese|dutch|cockney|geordie) (word |phrase )?(for|mean)|\bwhat does .{2,30} mean\b/i],
  ["anagram", /\banagram\b/i], ["olympic", /\bolympic/i], ["host", /\bhost(ed|s)? the\b/i],
  // shapes that may appear twice in a quiz but once a round
  ["year", /\b(which|what) year\b/i], ["decade", /\bdecade\b/i], ["river", /\brivers?\b/i], ["country", /^(in )?which country\b/i],
  ["city", /^(in )?which (city|town)\b/i], ["cast", /\bwho (played|plays|starred|voiced|voices)\b|\bwhich (actor|actress)\b/i],
  ["lyric", /\blyrics?\b|\bwhich song (contains|includes|opens|begins)\b/i], ["author", /^who wrote\b|\bwhich (author|writer|novelist)\b/i],
  ["nickname", /\bnickname/i], ["colour", /\b(what|which) colou?r\b/i], ["number-one", /\bnumber (one|1)\b/i], ["language", /\blanguage\b/i],
  ["animal", /\b(animal|mammal|creature)\b/i], ["bird", /\bbirds?\b/i], ["record", /\b(largest|biggest|tallest|longest|smallest|fastest|highest|deepest)\b/i],
];
const SAMEY = new Set(["flag", "capital", "body", "maker", "currency", "monarch", "invent", "planet", "element", "collective", "young", "translate", "anagram", "olympic", "host"]);
/** Opening words too common to count as a shape of their own. */
const PLAIN_STEM = new Set(["what is the", "what was the", "which is the", "who was the", "what is a", "what are the", "who is the", "in which year", "what does the", "which of these", "how many", "true or false"]);
const stemOf = (s: string) => { const w = norm(s).split(" ").filter(Boolean); const k3 = w.slice(0, 3).join(" "), k2 = w.slice(0, 2).join(" "); return PLAIN_STEM.has(k3) || PLAIN_STEM.has(k2) ? "" : k3; };
const patternsOf = (text: string) => PATTERNS.filter(([, re]) => re.test(text)).map(([k]) => k);
/** Topics every North East room knows, so their easy questions give points away. */
const LOCAL = /newcastle|sunderland|north east|geordie|mackem|tyne|wearside|gateshead|durham|northumberland|teesside|middlesbrough/i;
/** One-show and one-season topics: fine for a themed night, out of place in a general-knowledge round. */
const NICHE = /^(dexter|bridgerton|the handmaid's tale|breaking bad and better call saul|game of thrones|covid-19|halloween music|christmas songs|christmas films|christmas tv|christmas|easter and spring|valentine's day and love songs|bonfire night and autumn|new year|summer holidays|halloween|brighton|roger|alan shearer|song lyrics|connections and links|anagrams and wordplay|name the year)$/i;
/** Signature questions: every quiz has one whose answer is Alan Shearer and one whose answer is a Roger. */
const SIGNATURE: { cat: string; answer: RegExp }[] = [{ cat: "Alan Shearer", answer: /\balan shearer\b/i }, { cat: "Roger", answer: /\broger\b/i }];
/** What a subject round is about, so a signature question can be picked to suit it. */
const SIG_FIT: [RegExp, RegExp][] = [
  [/\bsport|football|olympic|tennis|cricket|rugby|boxing/i, /\b(scor|goal|match|cup|league|club|tennis|wimbledon|grand slam|olympi|race|racing|champion|cricket|rugby|boxing|world cup|england|captain|striker|played for)/i],
  [/\bfilm|tv|telly|television|movie|cinema|soap|sitcom/i, /\b(film|movie|actor|actress|played|plays|role|starred|star|tv|series|bond|directed|director|oscar|voice|sitcom|soap)/i],
  [/\bmusic|song|band|chart|pop/i, /\b(song|single|album|band|singer|sang|sings|hit|chart|number one|guitar|drummer|bass|vocal|queen|pink floyd|the who|beatles|musician)/i],
];
const MUSIC_ROUND = /\b(music|songs?|charts?|pop|singles?|albums?|bands?|hits?|number ones?)\b/i;
const NOT_MUSIC = /^(musicals|classical music|theatre)$/i;
const MUSIC_ASKED = /\b(musicals?|classical|opera|theatre|west end|broadway)\b/i;

/** What a quiz already holds, sent by the builder so a new pick fits around it. */
interface PickCtx { round: string; items: { same: boolean; text: string; category: string; answer: string; difficulty: string; wow: boolean; game: boolean; ask?: string }[] }
function pickCtx(body: any): PickCtx {
  const round = String(body.round || "");
  const items: PickCtx["items"] = [];
  for (const q of Array.isArray(body.context) ? body.context.slice(0, 400) : []) {
    if (!q || typeof q !== "object") continue;
    const same = !!round && String(q.round || "") === round;
    if (Array.isArray(q.bank) && q.bank.length) {
      for (const b of q.bank.slice(0, 30)) items.push({ same, text: String(b?.text || ""), category: "", answer: String(b?.options?.[0] ?? b?.right ?? ""), difficulty: "", wow: false, game: true });
      continue;
    }
    items.push({ same, text: String(q.text || ""), category: String(q.category || ""), answer: bankAnswer(q), difficulty: String(q.difficulty || ""), wow: !!q.wow, game: false, ...(q.type === "tune" ? { ask: String(q.ask || "song") } : {}) });
  }
  return { round, items };
}
/** Tracks shapes, subjects and answers as questions are chosen, and says whether the next one fits. */
function mixer(ctx: PickCtx, topic: string, opts: { perCategory: number; strict: boolean }) {
  const exempt = new Set(PATTERNS.filter(([, re]) => re.test(topic)).map(([k]) => k)); // a "Flags" round may ask about flags
  const roundPat = new Map<string, number>(), quizPat = new Map<string, number>(), stems = new Set<string>(), cats = new Map<string, number>(), answers = new Set<string>();
  const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) || 0) + 1);
  const add = (text: string, category: string, answer: string, same: boolean) => {
    for (const p of patternsOf(text)) { bump(quizPat, p); if (same) bump(roundPat, p); }
    if (same) { const s = stemOf(text); if (s) stems.add(s); if (category) bump(cats, category); }
    const a = norm(answer); if (a.length > 1 && !/^(true|false)$/.test(a)) answers.add(a);
  };
  for (const it of ctx.items) add(it.text, it.category, it.answer, it.same);
  return {
    fits(text: string, category: string, answer: string, relax = 0): boolean {
      const a = norm(answer); if (a.length > 1 && answers.has(a)) return false;
      if (relax >= 2) return true;
      for (const p of patternsOf(text)) {
        if (exempt.has(p)) continue;
        if ((roundPat.get(p) || 0) >= 1) return false;
        if (opts.strict && SAMEY.has(p) && (quizPat.get(p) || 0) >= 2) return false;
      }
      if (relax >= 1) return true;
      const s = stemOf(text); if (s && stems.has(s)) return false;
      if (category && (cats.get(category) || 0) >= opts.perCategory) return false;
      return true;
    },
    take(text: string, category: string, answer: string) { add(text, category, answer, true); },
    catUse: (c: string) => cats.get(c) || 0,
  };
}
/** Level quotas. Mixed now leans hard: the host wants people to get questions wrong because they didn't know them. */
function levelQuota(need: number, difficulty: string, shape = { easy: 0.15, hard: 0.35 }): Record<string, number> {
  if (difficulty !== "mixed") return { easy: 0, medium: 0, hard: 0, [difficulty]: need };
  const q: Record<string, number> = { easy: Math.round(need * shape.easy), hard: Math.round(need * shape.hard), medium: 0 };
  q.medium = need - q.easy - q.hard; return q;
}
const levelOf = (q: any) => (["easy", "medium", "hard"].includes(q.difficulty) ? q.difficulty : "medium");
/** Flags from the hand review of the bank: never picked. */
/** Why a Race fails raceOk, in words the writer can act on. Rows may be clues ("The unicorn") under a title that asks the question. */
function raceProblems(q: any): string {
  const rows = Array.isArray(q?.bank) ? q.bank : [], out: string[] = [];
  if (rows.length < 20) out.push(`only ${rows.length} rows`);
  const ans = rows.map((b: any) => norm(String(b?.options?.[0] ?? "")));
  if (rows.some((b: any) => !String(b?.text || "").trim())) out.push("some rows have no text");
  if (rows.some((b: any, i: number) => (b.options || []).slice(1).some((o: any) => { const j = ans.indexOf(norm(String(o))); return j >= 0 && j !== i; }))) out.push("answers reused as other rows' options");
  const wc: Record<string, number> = {}; rows.forEach((b: any) => (b.options || []).slice(1).forEach((o: any) => { const k = norm(String(o)); wc[k] = (wc[k] || 0) + 1; }));
  if (Object.values(wc).some((c) => c > 2)) out.push("the same wrong answers on many rows");
  return out.join(", ") || "ok";
}
/** A Race fit to play: 20+ rows, no row whose answer turns up among another row's options (the clicking-contest problem), no wrong answer on more than 2 rows. */
function raceOk(q: any): boolean {
  return raceProblems(q) === "ok";
}
const flagged = (q: any) => !!(q.tooEasy || q.giveaway || q.doubt || q.recycled);
/** Categories that are nothing but surprising facts. */
const WOW_CATS = /^(ripley's believe it or not|no such thing as a fish facts)$/i;
const isWow = (q: any) => !!q.wow; // marked by the hand review; a Ripley's or Fish-facts topic alone is not enough
interface TakeOpts { categories?: string[]; wowOnly?: boolean; preferWow?: boolean }

/** Takes up to `need` unused bank questions of a type for a quiz, preferring ones that match the round's topic and brief. */
async function bankTake(type: string, need: number, topic: string, brief: string, quizId: string, difficulty = "mixed", info: any = {}, ctx: PickCtx = { round: "", items: [] }, opts: TakeOpts = {}): Promise<any[]> {
  if (need <= 0) return [];
  // The builder sends "Round title. Brief": drop a title that is only a game's name, so the brief decides.
  const lead = topic.split(/[.:]/)[0].trim();
  if (GAME_NAME.test(lead)) topic = topic.slice(topic.indexOf(lead) + lead.length).replace(/^[\s.:–-]+/, "");
  const about = topic + " " + brief;
  // A round can name the bank categories it draws from ("Music": pop, rock, number ones… never musicals), or ask only
  // for the "well I never knew that" facts; either way it is spread across those categories, not matched by keyword.
  const cats = new Set((opts.categories || []).map((c) => c.toLowerCase()));
  const byCategory = cats.size > 0 && type !== "tune", wowOnly = !!opts.wowOnly && ["choice", "text", "tf"].includes(type);
  const themed = !byCategory && !wowOnly && !!about.trim() && !GENERIC.test(about) && about.trim().length > 3;
  const localRound = LOCAL.test(about);
  const musicRound = themed && MUSIC_ROUND.test(about) && !MUSIC_ASKED.test(about);
  // Load only what this pick can use (see bankPool): a mixed round of a big type draws on a random sample.
  const sample = byCategory || wowOnly || themed ? 0 : ["choice", "text", "tf"].includes(type) ? 900 : type === "race" ? 60 : 200;
  const row = themed ? await bankThemed(type, about) : await bankPool(type, { categories: byCategory ? [...cats] : null, wowOnly, sample });
  const qs: any[] = Array.isArray(row.questions) ? row.questions : [];
  const fresh = qs.filter((q) => !q.used && !flagged(q) && (type !== "race" || raceOk(q)) && !(quizId && Array.isArray(q.passed) && q.passed.includes(quizId))
    // North East questions only where the round is about the North East, and never the easy ones
    && (localRound ? true : !(q.local || (LOCAL.test(String(q.category || "")) && levelOf(q) === "easy")))
    && (themed || !NICHE.test(String(q.category || "")))
    && !(musicRound && NOT_MUSIC.test(String(q.category || "")))
    && (!byCategory || cats.has(String(q.category || "").toLowerCase()))
    && (!wowOnly || isWow(q))
    && !(type === "tune" && (!themed || musicRound) && NICHE.test(String(q.category || ""))));
  const haveOf = (q: any) => WORD([q.category, ...(q.tags || []), q.text, q.place, q.phrase, ...(q.answers || [])].filter(Boolean).join(" "));
  const haves = new Map(fresh.map((q) => [q, haveOf(q)]));
  // A word counts only when it is specific: not a filler word, and not one that turns up across a big slice of the
  // bank (so "Dexter" pulls Dexter questions, while "round" or "show" pull nothing).
  const common = Math.max(8, Math.round(fresh.length * 0.03));
  // (for a themed pick the database has already judged this against the whole type, not just the rows it sent)
  const want: Set<string> = row.want ? new Set<string>(row.want) : new Set([...WORD(about)].filter((w) => !THEME_STOP.has(w) && [...haves.values()].filter((h) => h.has(w)).length <= common));
  const text = " " + norm(about) + " ";
  const score = (q: any) => {
    let sc = 0; const cat = norm(q.category || "");
    if (cat.length >= 4 && !junkCategory(cat) && !THEME_STOP.has(cat) && text.includes(" " + cat + " ")) sc += 3;
    // The item's own wording inside the brief ("US states" in "US states, with some cities as traps") is the strongest sign.
    const own = norm(q.text || ""); if (own.length >= 6 && text.includes(" " + own + " ")) sc += 3;
    const have = haves.get(q) || haveOf(q); for (const w of want) if (have.has(w)) sc += 1; return sc;
  };
  let pool = fresh.map((q) => ({ q, sc: score(q) }));
  info.themed = themed; info.keywords = [...want]; info.matching = pool.filter((x) => x.sc > 0).length;
  // Themed rounds take only close matches: at least half as good as the best, so one stray shared word
  // ("places", "cities") does not pull in a question from another subject.
  const best = Math.max(0, ...pool.map((x) => x.sc)), floor = best >= 2 ? Math.max(2, Math.ceil(best / 2)) : 1;
  if (themed) { const matching = pool.filter((x) => x.sc >= floor); pool = matching.length || !EVERGREEN.includes(type) ? matching : pool; }
  // A true shuffle first, then best matches first; the sort is stable, so equals stay in their shuffled order.
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  pool.sort((a, b) => b.sc - a.sc);
  const facts = ["choice", "text", "tf"].includes(type) || (byCategory && ["order", "sort", "match", "wipeout", "race"].includes(type));
  const mix = mixer(ctx, byCategory ? "" : about, { perCategory: themed ? 99 : byCategory ? Math.max(2, Math.ceil(need / 3)) : 1, strict: !themed });
  // Mixed rounds spread across subjects: prefer categories this quiz has not used yet.
  if (!themed && facts && !byCategory) { const quizCats = new Map<string, number>(); for (const it of ctx.items) if (it.category) quizCats.set(it.category, (quizCats.get(it.category) || 0) + 1); pool.sort((a, b) => (quizCats.get(a.q.category) || 0) - (quizCats.get(b.q.category) || 0)); }
  const quota = levelQuota(need, difficulty);
  // At least 15% "well I never knew that" across the quiz: a quarter of every plain-fact batch where the bank has them.
  let wowLeft = facts ? Math.ceil(need * (opts.preferWow ? 0.6 : themed ? 0.2 : 0.25)) : 0;
  const picked: any[] = [];
  const answerOf = (q: any) => type === "choice" ? bankAnswer(q) : type === "tf" ? "" : type === "race" ? "" : bankAnswer(q);
  const askCount = (a: string) => ctx.items.filter((it) => it.same && it.ask === a).length + picked.filter((p) => p.type === "tune" && String(p.ask || "song") === a).length;
  const tryTake = (x: { q: any }, relax: number, needLevel: boolean) => {
    const q = x.q; if (picked.includes(q)) return false;
    if (needLevel && quota[levelOf(q)] <= 0) return false;
    if (type === "tune" && relax < 2 && askCount(String(q.ask || "song")) >= 2) return false;
    if (facts && !mix.fits(String(q.text || ""), String(q.category || ""), answerOf(q), relax)) return false;
    picked.push(q); quota[levelOf(q)]--; if (isWow(q)) wowLeft--; mix.take(String(q.text || ""), String(q.category || ""), answerOf(q));
    return true;
  };
  // Signature questions: when a general round is written and the quiz has no Shearer or Roger yet, one comes in.
  if (!themed && facts && type !== "tf" && !wowOnly) {
    const fit = byCategory ? SIG_FIT.find(([round]) => round.test(topic + " " + brief))?.[1] : null;
    const missing = SIGNATURE.find((sg) => !ctx.items.some((it) => sg.answer.test(it.answer)));
    if (missing && (!byCategory || fit)) {
      const sig = qs.filter((q) => !q.used && !flagged(q) && !q.local && q.category === missing.cat && levelOf(q) !== "easy" && missing.answer.test(bankAnswer(q)) && (!fit || fit.test(String(q.text || ""))) && mix.fits(String(q.text || ""), "", bankAnswer(q), 1));
      const sq = sig[Math.floor(Math.random() * sig.length)];
      if (sq && picked.length < need) { picked.push(sq); quota[levelOf(sq)] = Math.max(0, quota[levelOf(sq)] - 1); mix.take(String(sq.text || ""), String(sq.category || ""), bankAnswer(sq)); info.signature = missing.cat; }
    }
  }
  if (wowLeft > 0) for (const x of pool) { if (wowLeft <= 0 || picked.length >= need) break; if (isWow(x.q)) tryTake(x, 0, true); }
  for (const relax of [0, 1, 2]) {
    for (const x of pool) { if (picked.length >= need) break; tryTake(x, relax, true); }
    if (picked.length >= need) break;
  }
  // Once a level runs dry, whatever fits best from the rest.
  for (const relax of [0, 1, 2]) { for (const x of pool) { if (picked.length >= need) break; tryTake(x, relax, false); } if (picked.length >= need) break; }
  picked.length = Math.min(picked.length, need);
  info.wow = picked.filter(isWow).length; info.levels = picked.map(levelOf);
  if (!picked.length) return [];
  const at = new Date().toISOString();
  for (const q of picked) q.used = { quiz: quizId, at };
  await bankSave(row);
  return picked.map((q) => {
    const c = JSON.parse(JSON.stringify(q)); delete c.used; delete c.passed; delete c.tooEasy; delete c.giveaway; delete c.doubt; delete c.recycled; delete c.local; if (isWow(q)) c.wow = true; c.bankId = q.id; c.id = "q_" + crypto.randomUUID().replace(/-/g, "").slice(0, 8); c.fromBank = true;
    if (c.type === "race") Object.assign(c, { perCorrect: 100, prize: 500, prize2: 200, prize3: 100, forfeit: 200 }); // today's scoring, whatever an old item carried
    return c;
  });
}

/** Rows per game when a general-knowledge game is dealt from the multiple-choice bank. */
const GAME_ROWS: Record<string, number> = { potato: 20, koth: 24, chase: 24, blockbusters: 24 };
const GAME_LEVELS: Record<string, { easy: number; hard: number }> = { potato: { easy: 0.2, hard: 0.25 }, koth: { easy: 0.15, hard: 0.35 }, chase: { easy: 0.1, hard: 0.4 }, blockbusters: { easy: 0.2, hard: 0.3 } };
/** Needs its options to make sense ("Which of these…"), so it cannot be read aloud in a head-to-head. */
const NEEDS_OPTIONS = /\b(of these|the following|odd one out|which one|not\b|none of|all of|true or false|which is there more of|which is (bigger|larger|longer|older|taller|heavier))\b|, or [^?]*\?$/i;
/**
 * A general-knowledge Hot Potato, King of the Hill, Chase or Blockbusters, dealt from the multiple-choice bank: every
 * row a different subject and a different shape of question, full sentences, short answers, mostly medium and hard,
 * some "well I never knew that" facts, and no row whose answer turns up among another row's options.
 */
async function gameDeal(game: string, quizId: string, ctx: PickCtx, info: any = {}, rowsWanted = 0, categories: string[] = [], subject = ""): Promise<any | null> {
  const n = rowsWanted || GAME_ROWS[game] || 20;
  const cats = new Set(categories.map((c) => c.toLowerCase()));
  const row = await bankPool("choice", { categories: cats.size ? [...cats] : null, sample: cats.size ? 0 : 900 });
  const qs: any[] = Array.isArray(row.questions) ? row.questions : [];
  const optsOf = (q: any) => { const right = (q.options || []).find((o: any) => o.id === q.correct); const rest = (q.options || []).filter((o: any) => o.id !== q.correct); return right ? [right.text, ...rest.map((o: any) => o.text)].map(String) : null; };
  const words = (s: string) => s.trim().split(/\s+/).length;
  let pool = qs.filter((q) => {
    if (q.used || flagged(q) || q.local || (quizId && Array.isArray(q.passed) && q.passed.includes(quizId))) return false;
    if (cats.size ? !cats.has(String(q.category || "").toLowerCase()) : NICHE.test(String(q.category || ""))) return false;
    if (LOCAL.test(String(q.category || "")) && levelOf(q) === "easy") return false;
    if (q.media && q.media.kind && q.media.kind !== "none") return false;
    const t = String(q.text || ""); const o = optsOf(q);
    if (!o || o.length !== 4 || t.length > 110 || t.length < 18 || !/\?$/.test(t.trim())) return false;
    if (o.some((x) => x.length > 30)) return false;
    if ((game === "koth" || game === "chase" || game === "blockbusters") && NEEDS_OPTIONS.test(t)) return false;
    // Blockbusters is typed against the clock: a letter to start with, short, no numbers
    if (game === "blockbusters" && (words(o[0]) > 3 || o[0].length > 22 || /\d/.test(o[0]) || !/^[a-z]/i.test(o[0].replace(/^(the|a|an)\s+/i, "")) || /^[QXZ]/i.test(o[0].replace(/^(the|a|an)\s+/i, "")))) return false;
    return true;
  });
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  // wow facts first so they are not crowded out, then the rest in shuffled order
  pool.sort((a, b) => (b.wow ? 1 : 0) - (a.wow ? 1 : 0));
  const mix = mixer(ctx, "", { perCategory: cats.size ? Math.ceil(n / cats.size) + 1 : 1, strict: true });
  const quota = levelQuota(n, "mixed", GAME_LEVELS[game] || { easy: 0.15, hard: 0.35 });
  let wowLeft = Math.ceil(n * 0.2);
  const picked: any[] = [], optionWords = new Set<string>(), answersSoFar = new Set<string>(), letters = new Map<string, number>();
  const first = (s: string) => s.replace(/^the\s+/i, "").charAt(0).toUpperCase();
  const tryTake = (q: any, relax: number, needLevel: boolean) => {
    if (picked.includes(q)) return false;
    if (needLevel && quota[levelOf(q)] <= 0) return false;
    const o = optsOf(q)!; const a = norm(o[0]);
    // no row may carry an answer already shown as an option, or show an earlier row's answer among its own options
    if (optionWords.has(a) || o.slice(1).some((x) => answersSoFar.has(norm(x)))) return false;
    // and no row may name another row's answer in its question, either way round ("Hamilton joined Ferrari" / "Which Ferrari driver…")
    const txt = " " + norm(String(q.text)) + " ";
    if ([...answersSoFar].some((x) => x.length >= 4 && txt.includes(" " + x + " "))) return false;
    if (a.length >= 4 && picked.some((p) => (" " + norm(String(p.text)) + " ").includes(" " + a + " "))) return false;
    if (game === "blockbusters" && (letters.get(first(o[0])) || 0) >= (relax >= 1 ? 2 : 1)) return false;
    if (!mix.fits(String(q.text), String(q.category || ""), o[0], relax)) return false;
    picked.push(q); quota[levelOf(q)]--; if (q.wow) wowLeft--; mix.take(String(q.text), String(q.category || ""), o[0]);
    for (const x of o) optionWords.add(norm(x)); answersSoFar.add(a);
    letters.set(first(o[0]), (letters.get(first(o[0])) || 0) + 1);
    return true;
  };
  for (const q of pool) { if (wowLeft <= 0 || picked.length >= n) break; if (q.wow) tryTake(q, 0, true); }
  const rest = pool.filter((q) => !q.wow);
  for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
  for (const relax of [0, 1]) for (const needLevel of [true, false]) for (const q of [...rest, ...pool]) { if (picked.length >= n) break; tryTake(q, relax, needLevel); }
  if (!picked.length || picked.length < Math.min(n, 16)) return null;
  const at = new Date().toISOString();
  for (const q of picked) q.used = { quiz: quizId, at, game };
  await bankSave(row);
  // keep the night flowing: easy and medium first, the hard ones later, a surprise now and then
  const rank = { easy: 0, medium: 1, hard: 2 } as Record<string, number>;
  picked.sort((a, b) => rank[levelOf(a)] - rank[levelOf(b)] + (Math.random() - 0.5) * 1.2);
  info.dealt = picked.length; info.wow = picked.filter((q) => q.wow).length; info.levels = picked.map(levelOf);
  const set = RACE_GAMES[game].set();
  return {
    id: "q_" + crypto.randomUUID().replace(/-/g, "").slice(0, 8), type: game, text: `${RACE_GAMES[game].label}: ${subject || "General knowledge"}`,
    media: { kind: "none" }, partial: false, difficulty: "medium", category: subject || "General knowledge", fromBank: true, dealt: true, ...set,
    bank: picked.map((q) => ({ id: "b_" + crypto.randomUUID().replace(/-/g, "").slice(0, 8), text: String(q.text), options: optsOf(q)!, bankId: q.id, difficulty: levelOf(q), ...(q.wow ? { wow: true } : {}) })),
  };
}

// ---------------------------------------------------------------- Name That Tune: Apple's public search for 30-second previews
function cleanTitle(t: string): string { return String(t || "").replace(/\s*[\(\[][^)\]]*(feat\.|featuring|remaster|remastered|version|edit|mix|mono|stereo|live|radio)[^)\]]*[\)\]]/gi, "").replace(/\s+-\s+(remaster(ed)?|single version|radio edit|\d{4} remaster).*$/i, "").trim(); }
interface TuneHit { track: string; artist: string; album: string; year: number | null; previewUrl: string; artwork: string }
async function tuneSearch(term: string, limit = 8): Promise<TuneHit[]> {
  const r = await fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(term)}&entity=song&country=GB&limit=${limit}`);
  if (!r.ok) throw new Error("The music search is not answering right now.");
  const d = await r.json();
  return (d.results || []).filter((x: any) => x.previewUrl).map((x: any) => ({
    track: String(x.trackName || ""), artist: String(x.artistName || ""), album: String(x.collectionName || ""),
    year: x.releaseDate ? +String(x.releaseDate).slice(0, 4) : null, previewUrl: String(x.previewUrl), artwork: String(x.artworkUrl100 || ""),
  }));
}
/** The best match for a track the writer named: exact title first, then title-and-artist overlap; skips karaoke and tribute versions. */
async function tuneLookup(term: string, track: string, artist: string): Promise<TuneHit | null> {
  let hits: TuneHit[] = [];
  try { hits = await tuneSearch(term, 10); } catch { return null; }
  const bad = /karaoke|tribute|in the style of|cover|instrumental|made famous|originally performed|piano dreamers/i;
  const score = (h: TuneHit) => {
    if (bad.test(h.track + " " + h.artist + " " + h.album)) return -1;
    let sc = 0;
    if (norm(h.track) === norm(track)) sc += 4; else if (norm(h.track).startsWith(norm(track))) sc += 2; else if (norm(h.track).includes(norm(track))) sc += 1;
    if (norm(h.artist) === norm(artist)) sc += 3; else if (norm(h.artist).includes(norm(artist)) || norm(artist).includes(norm(h.artist))) sc += 2;
    return sc;
  };
  const best = hits.map((h) => ({ h, sc: score(h) })).filter((x) => x.sc >= 3).sort((a, b) => b.sc - a.sc)[0];
  return best ? best.h : null;
}

/** Turns the AI provider's raw errors into something a host can act on. */
function friendly(msg: string): string {
  if (/credit balance is too low/i.test(msg)) return "The AI account is out of credit, so nothing can be written or judged right now. Top it up at console.anthropic.com (Plans & Billing), then try again.";
  if (/invalid x-api-key|authentication_error/i.test(msg)) return "The AI key on the server is not valid. Check the ANTHROPIC_API_KEY secret.";
  if (/rate_limit|429/i.test(msg)) return "The AI is being rate-limited. Wait a minute and try again.";
  if (/overloaded|529/i.test(msg)) return "The AI is overloaded right now. Try again in a moment.";
  return msg;
}

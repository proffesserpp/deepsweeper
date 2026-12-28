// The player's own dive log. Pure except for the store it is given (localStorage-like).
// Dates are local calendar dates. Day counts come from calendar dates, never from milliseconds.

const STORE_KEY = 'deepsweep.log';
const DAILY_EPOCH = Date.UTC(2026, 11, 28) / 86400000; // day 1 of the daily
const LEVELS = [1, 2, 3, 4, 5];

const pad = (n) => String(n).padStart(2, '0');
const isCount = (n) => Number.isSafeInteger(n) && n >= 0;
const isLevel = (n) => Number.isInteger(n) && n >= 1 && n <= 5;
const isKeyDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const cnt = (o, k) => (Object.hasOwn(o, k) && isCount(o[k]) ? o[k] : 0);

const GHOST_KEY = 'deepsweep.ghost';
// `day.ms.body`, see ghost.js; only the time is read here.
const GHOST = /^[0-9a-z]{1,4}\.([0-9a-z]{1,6})\.[\w-]{1,1400}$/;

// Local calendar day as an integer (days since 1970-01-01), from the local y/m/d only.
function dayOf(date) {
  return Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000);
}

function keyOfDay(n) {
  const d = new Date(n * 86400000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

// FNV-1a, then the murmur3 finaliser so neighbouring days land far apart. Fixed for a given key.
function seedOf(key) {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return mix32(h);
}

// murmur3 finaliser: every input bit reaches every output bit.
function mix32(h) {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

// One race in three has a sighting, at a second from 12 to 40, or null. Mixed first so the
// seed's low bits do not decide it: consecutive seeds would otherwise follow a pattern.
export function sighting(seed) {
  if (!Number.isSafeInteger(seed)) return null;
  const a = mix32((seed >>> 0) ^ 0x9e3779b9);
  if (a % 3 !== 0) return null;
  return 12 + (mix32(a ^ 0x85ebca6b) % 29);
}

const validDate = (d) => (d instanceof Date && !Number.isNaN(d.getTime()) ? d : new Date());

// The date (local noon) of a daily number; null before day 1 and after tomorrow (a friend further east may be a day ahead).
export function dateOf(number) {
  if (!Number.isSafeInteger(number) || number < 1) return null;
  const n = DAILY_EPOCH + number - 1;
  if (!(n <= dayOf(new Date()) + 1)) return null;
  const d = new Date(n * 86400000);
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 12);
}

export function createLog(store) {
  // Junk, a missing key or a throwing store all read as empty. Unknown fields are dropped on write.
  const blank = () => ({ best: {}, daily: {}, sights: {}, totals: {} });

  function read() {
    let raw = null;
    try { raw = store.getItem(STORE_KEY); } catch { return blank(); }
    let data;
    try { data = JSON.parse(raw); } catch { data = null; }
    const o = obj(data);
    return { best: obj(o.best), daily: obj(o.daily), sights: obj(o.sights), totals: obj(o.totals) };
  }

  function write(next) {
    try { store.setItem(STORE_KEY, JSON.stringify(next)); } catch { /* a full or blocked store never breaks the game */ }
  }

  function entry(daily, key) {
    const e = Object.hasOwn(daily, key) ? daily[key] : null;
    return {
      tries: e && isCount(e.tries) ? e.tries : 0,
      ms: e && isCount(e.ms) ? e.ms : 0,
      done: e?.done === true,
    };
  }

  function dayInfo(date) {
    const d = validDate(date);
    const n = dayOf(d);
    const key = keyOfDay(n);
    const seed = seedOf(key);
    const dive = ((n - DAILY_EPOCH) % 5 + 5) % 5 + 1; // 1 to 5, cycles with the day number
    return { key, n, number: n - DAILY_EPOCH + 1, seed, dive };
  }

  function best(size) {
    const { best: b } = read();
    const ms = Object.hasOwn(b, String(size)) ? b[String(size)] : 0;
    return isCount(ms) ? ms : 0;
  }

  function cleared(size, ms) {
    if (!isCount(ms) || ms === 0) return false;
    const prev = best(size);
    if (prev && ms >= prev) return false;
    const data = read();
    data.best = { ...data.best, [String(size)]: ms };
    write(data);
    return true;
  }

  function daily(date) {
    const info = dayInfo(date);
    const { daily: d } = read();
    return { key: info.key, number: info.number, seed: info.seed, dive: info.dive, ...entry(d, info.key) };
  }

  function saveDaily(date, { tries, ms, done } = {}) {
    const info = dayInfo(date);
    const data = read();
    if (entry(data.daily, info.key).done) return; // a finished day never changes
    data.daily = {
      ...data.daily,
      [info.key]: { tries: isCount(tries) ? tries : 0, ms: isCount(ms) ? ms : 0, done: done === true },
    };
    write(data);
  }

  function streak(date) {
    const { daily: d } = read();
    const today = dayOf(validDate(date));
    const doneOn = (n) => entry(d, keyOfDay(n)).done;
    let start;
    if (doneOn(today)) start = today;
    else if (doneOn(today - 1)) start = today - 1;
    else return 0;
    let count = 0;
    while (doneOn(start - count)) count++;
    return count;
  }

  function shareText(date, link) {
    const info = dayInfo(date);
    const { tries, ms } = entry(read().daily, info.key);
    const secs = Math.floor(ms / 1000);
    const time = `${Math.floor(secs / 60)}:${pad(secs % 60)}`;
    const s = streak(date);
    return `Deep Sweep daily #${info.number}\n${time}, ${tries} ${tries === 1 ? 'try' : 'tries'}, ${s} day streak\n${link}`;
  }

  // First sighting ever of a level is true. Dates are the local day the sighting was seen.
  function sightOf(sights, level) {
    const e = obj(Object.hasOwn(sights, String(level)) ? sights[String(level)] : null);
    return { count: cnt(e, 'count'), first: isKeyDate(e.first) ? e.first : '' };
  }

  function saw(level, date) {
    if (!isLevel(level)) return false;
    const data = read();
    const prev = sightOf(data.sights, level);
    const first = prev.count ? prev.first : dayInfo(date).key;
    data.sights = { ...data.sights, [String(level)]: { count: prev.count + 1, first } };
    write(data);
    return prev.count === 0;
  }

  function sightings() {
    const s = read().sights;
    return LEVELS.map((l) => sightOf(s, l));
  }

  function totalsOf(t) {
    return { races: cnt(t, 'races'), wins: cnt(t, 'wins'), booms: cnt(t, 'booms'), clears: cnt(t, 'clears') };
  }

  function raced(r) {
    const { won, booms, cleared: cl } = obj(r);
    const data = read();
    const t = totalsOf(data.totals);
    data.totals = {
      races: t.races + 1,
      wins: t.wins + (won === true ? 1 : 0),
      booms: t.booms + (isCount(booms) ? booms : 0),
      clears: t.clears + (cl === true ? 1 : 0),
    };
    write(data);
  }

  function totals() {
    return totalsOf(read().totals);
  }

  // My best run of one daily board, under its own key. Only the newest day is kept.
  function ghostEntry() {
    let data = null;
    try { data = JSON.parse(store.getItem(GHOST_KEY)); } catch { /* reads as none */ }
    const m = typeof data?.text === 'string' && GHOST.exec(data.text);
    return m && isKeyDate(data.key) ? { key: data.key, text: data.text, ms: parseInt(m[1], 36) } : null;
  }

  function ghost(date) {
    const e = ghostEntry();
    return e && e.key === dayInfo(date).key ? e.text : null;
  }

  function saveGhost(date, text) {
    const m = typeof text === 'string' && GHOST.exec(text);
    if (!m) return false;
    const { key } = dayInfo(date);
    const old = ghostEntry();
    if (old && (old.key > key || (old.key === key && old.ms <= parseInt(m[1], 36)))) return false;
    try { store.setItem(GHOST_KEY, JSON.stringify({ key, text })); } catch { return false; }
    return true;
  }

  return { dateOf, ghost, saveGhost, best, cleared, daily, saveDaily, streak, shareText, saw, sightings, raced, totals };
}

// The player's own dive log. Pure except for the store it is given (localStorage-like).
// Dates are local calendar dates. Day counts come from calendar dates, never from milliseconds.

const STORE_KEY = 'deepsweep.log';
const DAILY_EPOCH = Date.UTC(2026, 11, 28) / 86400000; // day 1 of the daily

const pad = (n) => String(n).padStart(2, '0');
const isCount = (n) => Number.isSafeInteger(n) && n >= 0;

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
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

const validDate = (d) => (d instanceof Date && !Number.isNaN(d.getTime()) ? d : new Date());

export function createLog(store) {
  // Junk, a missing key or a throwing store all read as empty.
  function read() {
    let raw = null;
    try { raw = store.getItem(STORE_KEY); } catch { return { best: {}, daily: {} }; }
    let data;
    try { data = JSON.parse(raw); } catch { data = null; }
    const best = data && typeof data.best === 'object' && data.best ? data.best : {};
    const daily = data && typeof data.daily === 'object' && data.daily ? data.daily : {};
    return { best, daily };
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
    return { key, n, number: n - DAILY_EPOCH + 1, seed };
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
    return { key: info.key, number: info.number, seed: info.seed, ...entry(d, info.key) };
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

  return { best, cleared, daily, saveDaily, streak, shareText };
}

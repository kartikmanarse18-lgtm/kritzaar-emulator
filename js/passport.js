// KritZaar Play Passport: which games and genres were played, and on which days.
// Stays in this browser (localStorage). No account, nothing is sent anywhere.
const KEY = 'kz-passport';
const MAX = 500;

export const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const strings = (a) => (Array.isArray(a) ? a.filter((x) => typeof x === 'string') : []);

export function readPassport() {
  let p = {};
  try { p = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { /* blocked or damaged */ }
  return { days: strings(p.days), games: strings(p.games), genres: strings(p.genres) };
}

export function recordPlay(id, genres = []) {
  if (!id) return;
  const p = readPassport();
  const add = (list, items) => [...new Set([...list, ...items])].slice(-MAX);
  const next = { days: add(p.days, [dayKey()]), games: add(p.games, [String(id)]), genres: add(p.genres, strings(genres)) };
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* storage blocked: passport is optional */ }
}

/** Consecutive days played, ending today or yesterday (so a streak is not lost before today is over). */
export function streak(days, now = new Date()) {
  const have = new Set(days);
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  if (!have.has(dayKey(d))) d.setDate(d.getDate() - 1);
  let n = 0;
  while (have.has(dayKey(d))) { n++; d.setDate(d.getDate() - 1); }
  return n;
}

export const STAMPS = [
  ['First play', (p) => p.games.length >= 1],
  ['Explorer: 10 games', (p) => p.games.length >= 10],
  ['All-rounder: 5 genres', (p) => p.genres.length >= 5],
  ['3-day streak', (p) => streak(p.days) >= 3],
  ['7-day streak', (p) => streak(p.days) >= 7],
];

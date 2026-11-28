// Home page discovery: Today's Pick (same for everyone on a date), a mood picker and the Play Passport.
// All text is set with textContent.
import { dayKey, readPassport, streak, STAMPS } from '/js/passport.js';
import { shareButton } from '/js/shell.js';

const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
const hash = (s) => [...s].reduce((a, c) => Math.imul(a ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261);

const MOODS = [
  ['Quick break', ['arcade', 'puzzle', 'clicker', 'casual']],
  ['Brain workout', ['puzzle', 'strategy', 'logic', 'hidden-object']],
  ['Adrenaline', ['action', 'racing', 'shooting', 'survival']],
  ['Chill', ['cozy', 'simulation', 'idle', 'relaxing']],
  ['With a friend', ['2-player', 'two-player', 'multiplayer']],
];

/** The pick depends only on the date and the game ids, not on list order. */
export function todaysPick(games, day = dayKey()) {
  const pool = games.filter((g) => g.kind === 'web' || g.kind === 'original');
  return pool.reduce((best, g) => (!best || hash(day + g.id) > hash(day + best.id) ? g : best), null);
}

export function mountDiscover(host, games) {
  const box = el('section', 'kz-disc');
  box.setAttribute('aria-label', 'Discover');

  const pick = todaysPick(games);
  if (pick) {
    const card = el('div', 'kz-disc-card');
    const play = el('a', 'kz-btn kz-btn--primary', 'Play it'); play.href = pick.href;
    const share = shareButton("Today's pick: " + pick.title);
    const row = el('div', 'kz-disc-row'); row.append(play, share);
    // shareButton shares the current address (the home page, which shows the same pick all day).
    card.append(el('h2', '', "Today's pick"), el('p', 'kz-disc-big', pick.title), el('p', 'kz-disc-muted', 'Everyone gets the same game today. A new one at midnight.'), row);
    box.append(card);
  }

  const moods = el('div', 'kz-disc-card');
  const chips = el('div', 'kz-disc-row');
  const out = el('p', 'kz-disc-muted', 'Pick a mood and we pick the game.');
  out.setAttribute('aria-live', 'polite');
  let last = '';
  for (const [label, genres] of MOODS) {
    const pool = games.filter((g) => (g.genres || []).some((x) => genres.includes(x)));
    if (!pool.length) continue;
    const b = el('button', 'kz-chip', label); b.type = 'button';
    b.addEventListener('click', () => {
      const played = new Set(readPassport().games);
      let from = pool.filter((g) => !played.has(g.id) && g.id !== last);
      if (!from.length) from = pool;
      const g = from[Math.floor(Math.random() * from.length)];
      last = g.id;
      const a = el('a', 'kz-disc-result', 'Play ' + g.title); a.href = g.href;
      out.replaceChildren(a);
    });
    chips.append(b);
  }
  moods.append(el('h2', '', 'What are you in the mood for?'), chips, out);
  box.append(moods);

  const pass = el('div', 'kz-disc-card');
  const drawPassport = () => {
    const p = readPassport(), s = streak(p.days);
    const stamps = el('ul', 'kz-disc-stamps');
    for (const [name, earned] of STAMPS) {
      const ok = earned(p);
      const li = el('li', ok ? 'on' : '', (ok ? '✓ ' : '') + name);
      li.setAttribute('aria-label', name + (ok ? ', earned' : ', not earned yet'));
      stamps.append(li);
    }
    pass.replaceChildren(el('h2', '', 'Your Play Passport'),
      el('p', 'kz-disc-big', `${s}-day streak`),
      el('p', 'kz-disc-muted', `Games played: ${p.games.length} · Genres: ${p.genres.length}. No account: it stays in this browser.`),
      stamps);
  };
  drawPassport();
  window.addEventListener('pageshow', (e) => { if (e.persisted) drawPassport(); });
  box.append(pass);
  host.replaceChildren(box);
}

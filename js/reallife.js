// Highlighted section for games played out in the real world (data/arcade.json, "realLife": true).
import { loadAllGames } from '/js/arcade.js';

const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };

export async function mountRealLife(host) {
  if (!host) return;
  const games = (await loadAllGames().catch(() => [])).filter((g) => g.realLife);
  if (!games.length) return;
  const box = el('section', 'kz-rl');
  box.setAttribute('aria-label', 'Real-life games');
  for (const g of games) {
    const row = el('a', 'kz-rl-item'); row.href = g.href; row.target = '_blank'; row.rel = 'noopener';
    if (g.cover) { const img = el('img', 'kz-rl-art'); img.src = g.cover; img.alt = ''; row.append(img); }
    const body = el('span', 'kz-rl-body');
    body.append(el('span', 'kz-rl-kicker', 'Real-life game'), el('b', 'kz-rl-title', g.title), el('span', 'kz-rl-text', g.tagline));
    row.append(body, el('span', 'kz-btn kz-btn--primary kz-rl-play', 'Play')); box.append(row);
  }
  host.replaceChildren(box);
}

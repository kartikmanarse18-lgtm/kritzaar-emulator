// Converts a Playgama partner feed (games.json) into data/web-games.json.
// Usage: node scripts/import-playgama-feed.mjs path/to/games.json
// - Keeps games already in web-games.json first (their order = your hand-picked "trending"), then the feed's own ranking.
// - Only playgama.com games are kept (data/site-config.json embedHosts). Slugs must be safe for /play/?g=pg-<slug>.
// - Adds a short gameplay preview clip (h320 mp4) when the feed lists one. A missing/blocked clip just falls back to the cover image.
import { readFileSync, writeFileSync } from 'node:fs';

const src = process.argv[2];
if (!src) { console.error('Usage: node scripts/import-playgama-feed.mjs games.json'); process.exit(1); }
const feed = JSON.parse(readFileSync(src, 'utf8'));
const hits = (feed.segments || []).flatMap((s) => s.hits || []);
const prev = (() => { try { return JSON.parse(readFileSync('data/web-games.json', 'utf8')).games.map((g) => g.id); } catch { return []; } })();
const hosts = (() => { try { return JSON.parse(readFileSync('data/site-config.json', 'utf8')).embedHosts || []; } catch { return ['playgama.com']; } })();

const clip = (t, n) => {
  const s = String(t || '').replace(/\s+/g, ' ').trim();
  if (s.length <= n) return s;
  const cut = s.slice(0, n); const p = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  return (p > n * 0.5 ? cut.slice(0, p + 1) : cut.replace(/\s+\S*$/, '') + '…');
};
const firstPara = (t) => String(t || '').split(/\n\s*\n/)[0];
const https = (u) => typeof u === 'string' && /^https:\/\//.test(u);
const host = (u) => { try { return new URL(u).hostname; } catch { return ''; } };

const skipped = { host: 0, slug: 0, image: 0, dup: 0 };
const seen = new Set(); const out = [];
for (const h of hits) {
  const slug = String(h.slug || '');
  if (!/^[a-z0-9-]{1,97}$/.test(slug)) { skipped.slug++; continue; }
  if (!hosts.includes(host(h.gameURL))) { skipped.host++; continue; }
  const image = (h.images || [])[0], icon = (h.images || [])[1] || image;
  if (!https(image)) { skipped.image++; continue; }
  if (seen.has(slug)) { skipped.dup++; continue; }
  seen.add(slug);
  const vid = (h.videos || []).find((v) => v && v.type === 'gameplay' && /^[a-f0-9]{32}$/.test(v.playgama_id || ''));
  const o = (h.screenOrientation || {});
  const genres = [...new Set((h.genres || []).map((x) => String(x).toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')).filter(Boolean))].slice(0, 6);
  out.push({
    id: 'pg-' + slug, title: String(h.title || slug).trim(), genres, image, icon: https(icon) ? icon : image,
    url: h.gameURL,
    landscape: !!o.horizontal, portrait: !!o.vertical,
    description: clip(firstPara(h.description), 200), howTo: clip(h.howToPlayText, 200),
    ...(vid ? { video: vid.playgama_id } : {}), // 32-hex clip id; js/cards.js builds the h320 mp4 URL
  });
}
const rank = new Map(prev.map((id, i) => [id, i]));
out.sort((a, b) => (rank.has(a.id) ? rank.get(a.id) : 1e9) - (rank.has(b.id) ? rank.get(b.id) : 1e9)); // stable: feed order after the known ones
const json = { version: 3, source: 'Playgama partner feed', note: 'Third-party web games, embedded from their own host. KritZaar does not host these games or their preview clips. Hosts must also be listed in data/site-config.json embedHosts.', games: out };
writeFileSync('data/web-games.json', JSON.stringify(json));
console.log(`wrote ${out.length} games, ${out.filter((g) => g.video).length} with preview clips; skipped`, skipped);

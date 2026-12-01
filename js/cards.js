// KritZaar preview cards and hero slider (CrazyGames-style).
// Asset folder per game follows the KritZaar asset standard: /assets/games/<id>/
//   cover.webp 640x360 | banner.webp 1920x600 | icon.webp 256 | preview.webm + preview.mp4 | shots/1.webp...
// Every file is optional: a missing file falls back to the SVG cover, then to a generated colour card.
// All text is set with textContent.

export const asset = (id, file) => `/assets/games/${encodeURIComponent(id)}/${file}`;
export const hue = (s) => [...String(s)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);

import { isFav, toggleFav } from '/js/favs.js';
import { icon } from '/js/icons.js';

const el = (tag, props = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') n.className = v; else if (k === 'text') n.textContent = v; else if (v !== false && v != null) n.setAttribute(k, v);
  }
  n.append(...kids);
  return n;
};

/** Previews play only when the person has not asked for less motion or less data. */
export function previewsAllowed() {
  try {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
    const c = navigator.connection;
    if (c && (c.saveData || /(^|-)2g$/.test(c.effectiveType || ''))) return false;
  } catch { /* assume allowed */ }
  return true;
}

/** Picture box: webp asset first, then fallback image, then a generated colour card with the title. */
export function art(g, file, fallbackSrc) {
  const box = el('div', { class: 'kz-art' }, el('span', { class: 'kz-art-ph', text: g.title || g.id }));
  box.style.setProperty('--h', hue(g.id || g.title));
  const src = g.assets ? asset(g.id, file) : fallbackSrc;
  if (src) {
    const img = el('img', { src, alt: '', loading: 'lazy', decoding: 'async' });
    img.addEventListener('error', () => {
      if (fallbackSrc && img.getAttribute('src') !== fallbackSrc) img.src = fallbackSrc; else img.remove();
    }, { once: false });
    box.prepend(img);
  }
  return box;
}

/** A muted looping preview video that only starts loading when asked. */
export function previewVideo(g) {
  const v = el('video', { class: 'kz-pv', muted: '', loop: '', playsinline: '', preload: 'none', 'aria-hidden': 'true', tabindex: '-1' });
  v.muted = true;
  if (g.video) {
    for (const u of [].concat(g.video)) { if (/^https:\/\//.test(u) || u.startsWith('/')) v.append(el('source', { src: u, type: /\.webm(\?|$)/i.test(u) ? 'video/webm' : 'video/mp4' })); }
  } else for (const t of ['webm', 'mp4']) v.append(el('source', { src: asset(g.id, 'preview.' + t), type: 'video/' + t }));
  return v;
}

/** True when a game has a preview clip. */
export const hasPreview = (g) => !!((g.assets && g.preview) || g.video);

/** Start/stop a preview inside `box` (a card or hero slide). Safe to call repeatedly. */
export function attachPreview(box, g) {
  if (!((g.assets && g.preview) || g.video)) return { start() {}, stop() {} };
  let v = null;
  return {
    start(force) {
      if (v || !(force === true || previewsAllowed())) return;
      v = previewVideo(g);
      box.querySelector('.kz-art').append(v);
      box.classList.add('is-loading');
      v.addEventListener('playing', () => { box.classList.remove('is-loading'); box.classList.add('is-previewing'); }, { once: true });
      v.addEventListener('error', () => box.classList.remove('is-loading'), { once: true });
      v.play().catch(() => {});
    },
    stop() {
      box.classList.remove('is-previewing', 'is-loading');
      if (v) { v.pause(); v.remove(); v = null; }
    }
  };
}

// On touch screens there is no hover, so the card that is mostly on screen plays instead.
let io = null;
const visible = new Map();
function observeForTouch(card, ctl) {
  if (!matchMedia('(hover: none)').matches || !('IntersectionObserver' in window)) return;
  io = io || new IntersectionObserver((entries) => {
    for (const e of entries) { if (e.isIntersecting && e.intersectionRatio >= 0.8) visible.set(e.target, e.target.__kzp); else { visible.delete(e.target); e.target.__kzp.stop(); } }
    let n = 0;
    for (const [, c] of visible) { if (n++ < 1) c.start(); else c.stop(); } // one preview at a time
  }, { threshold: [0, 0.8] });
  card.__kzp = ctl;
  io.observe(card);
}

/**
 * One game tile. g: { id, title, tagline?, genres?, cover?, assets?, preview?, href, badge? , extra? }
 * `extra` is an optional element (for example a compatibility badge) shown on hover.
 */
export function gameCard(g) {
  const info = el('div', { class: 'kz-pc-info' },
    el('b', { class: 'kz-pc-title', text: g.title }),
    el('span', { class: 'kz-pc-sub', text: (g.genres || []).join(' · ') }));
  const hover = el('div', { class: 'kz-pc-hover' }, el('span', { class: 'kz-pc-tag', text: g.tagline || '' }), el('span', { class: 'kz-pc-play' }, icon('play', 14), ' Play'));
  info.append(hover);
  const a = el('a', { class: 'kz-pc', href: g.href, 'aria-label': 'Play ' + g.title }, art(g, 'cover.webp', g.cover), info);
  if (/^https:\/\//.test(g.href)) { a.target = '_blank'; a.rel = 'noopener'; } // games on their own address open in a new tab
  if (g.badge) a.append(el('i', { class: 'kz-pc-badge', text: g.badge }));
  if (g.extra) { g.extra.classList.add('kz-pc-extra'); a.append(g.extra); } // compatibility badge stays visible
  const heart = el('span', { class: 'kz-fav', role: 'button', tabindex: '0', 'aria-label': 'Add ' + g.title + ' to favorites' }, icon('heart', 18));
  const paint = () => { const on = isFav(g.id); heart.classList.toggle('on', on); heart.setAttribute('aria-pressed', String(on)); };
  const flip = (e) => { e.preventDefault(); e.stopPropagation(); toggleFav(g.id); paint(); };
  heart.addEventListener('click', flip);
  heart.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') flip(e); });
  paint(); a.append(heart);
  const ctl = attachPreview(a, g);
  a.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse' || e.pointerType === 'pen') ctl.start(); });
  a.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') ctl.start(); });
  a.addEventListener('pointerleave', ctl.stop);
  a.addEventListener('focus', ctl.start);
  a.addEventListener('blur', ctl.stop);
  observeForTouch(a, ctl);
  return a;
}

export function cardGrid(games) {
  const ul = el('ul', { class: 'kz-pc-grid' });
  for (const g of games) ul.append(el('li', {}, gameCard(g)));
  return ul;
}

/** Category chips. Calls onPick(category|'All'). */
export function chipRow(categories, onPick) {
  const row = el('div', { class: 'kz-chips', role: 'group', 'aria-label': 'Filter by category' });
  ['All', ...categories].forEach((c, i) => {
    const b = el('button', { class: 'kz-chip' + (i ? '' : ' on'), type: 'button', 'aria-pressed': String(!i), text: c });
    b.addEventListener('click', () => {
      row.querySelectorAll('.kz-chip').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); });
      onPick(c);
    });
    row.append(b);
  });
  return row;
}

/** Hero slider of featured games. The active slide plays its preview clip. */
export function mountHero(container, games) {
  container.replaceChildren();
  if (!games.length) { container.hidden = true; return; }
  const hero = el('div', { class: 'kz-hero', role: 'region', 'aria-roledescription': 'carousel', 'aria-label': 'Featured games' });
  const dots = el('div', { class: 'kz-hero-dots' });
  const thumbs = el('div', { class: 'kz-hero-thumbs', role: 'group', 'aria-label': 'Choose a featured game' });
  let i = 0, timer = 0, paused = false, held = false;
  const slides = games.map((g, k) => {
    const s = el('div', { class: 'kz-slide', role: 'group', 'aria-roledescription': 'slide', 'aria-label': `${k + 1} of ${games.length}: ${g.title}` },
      art(g, 'banner.webp', g.banner || g.cover),
      el('div', { class: 'kz-slide-cap' },
        el('span', { class: 'kz-slide-kick', text: g.kicker || '' }),
        el('h2', { text: g.title }), el('p', { text: g.tagline || '' }),
        el('div', { class: 'kz-slide-tags' }, ...(g.genres || []).slice(0, 3).map((t) => el('span', { text: String(t).replace(/-/g, ' ') }))),
        el('a', { class: 'kz-btn kz-btn--primary kz-slide-play', href: g.href }, icon('play', 18), ' Play now')));
    const ctl = attachPreview(s, g);
    s.__ctl = ctl;
    // People with reduced motion or data saver get a clear way to opt in to the clip.
    if (hasPreview(g) && !previewsAllowed()) {
      const watch = el('button', { type: 'button', class: 'kz-btn kz-slide-watch' }, icon('play', 14), ' Watch preview');
      watch.addEventListener('click', () => { ctl.start(true); watch.hidden = true; });
      s.querySelector('.kz-slide-cap').append(watch);
    }
    const im = s.querySelector('.kz-art img');
    if (im && g.banner) im.addEventListener('error', () => { if (im.getAttribute('src') !== g.cover) im.src = g.cover; });
    s.addEventListener('pointerenter', (e) => { if (e.pointerType !== 'touch') ctl.start(); });
    dots.append(el('button', { type: 'button', class: 'kz-hero-dot', 'aria-label': 'Show ' + g.title, onclick: null }));
    const tsrc = g.assets ? asset(g.id, 'cover.webp') : g.cover;
    const timg = el('img', { src: tsrc || '', alt: '', width: '72', height: '45', loading: 'lazy' });
    timg.addEventListener('error', () => timg.remove());
    thumbs.append(el('button', { type: 'button', class: 'kz-hero-thumb', 'aria-label': 'Show ' + g.title }, timg, el('span', { text: g.title })));
    hero.append(s);
    return s;
  });
  const show = (k) => {
    i = (k + slides.length) % slides.length;
    slides.forEach((s, j) => {
      const on = j === i;
      s.classList.toggle('on', on);
      if (on) s.removeAttribute('inert'); else s.setAttribute('inert', '');
      dots.children[j].classList.toggle('on', on);
      thumbs.children[j].classList.toggle('on', on);
      dots.children[j].setAttribute('aria-current', on ? 'true' : 'false');
      if (on) s.__ctl.start(); else s.__ctl.stop();
    });
  };
  [...dots.children].forEach((d, k) => d.addEventListener('click', () => show(k)));
  [...thumbs.children].forEach((d, k) => d.addEventListener('click', () => show(k)));
  const nav = (cls, label, ch, d) => { const b = el('button', { type: 'button', class: 'kz-hero-nav ' + cls, 'aria-label': label }, icon(d < 0 ? 'chevron-left' : 'chevron-right', 22)); b.addEventListener('click', () => show(i + d)); return b; };
  if (slides.length > 1) hero.append(nav('l', 'Previous game', '‹', -1), nav('r', 'Next game', '›', 1));
  const pauseBtn = el('button', { type: 'button', class: 'kz-hero-pause', 'aria-label': 'Pause slideshow', 'aria-pressed': 'false' }, icon('pause', 14));
  pauseBtn.addEventListener('click', () => { held = !held; pauseBtn.replaceChildren(icon(held ? 'play' : 'pause', 14)); pauseBtn.setAttribute('aria-pressed', String(held)); pauseBtn.setAttribute('aria-label', held ? 'Play slideshow' : 'Pause slideshow'); });
  if (slides.length > 1) hero.append(pauseBtn);
  let sx = null;
  hero.addEventListener('pointerdown', (e) => { sx = e.pointerType === 'touch' ? e.clientX : null; });
  hero.addEventListener('pointerup', (e) => { if (sx != null && Math.abs(e.clientX - sx) > 50) show(i + (e.clientX < sx ? 1 : -1)); sx = null; });
  hero.append(dots);
  if (slides.length > 1) hero.append(thumbs);
  container.append(hero);
  container.hidden = false;
  show(0);
  if (slides.length > 1 && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const tick = () => { if (!paused && !held && !document.hidden) show(i + 1); };
    timer = setInterval(tick, 7000);
    hero.addEventListener('pointerenter', () => { paused = true; });
    hero.addEventListener('pointerleave', () => { paused = false; });
    hero.addEventListener('focusin', () => { paused = true; });
    hero.addEventListener('focusout', () => { paused = false; });
  }
  return () => clearInterval(timer);
}

// ---- Web games (third-party, embedded from their own host; see /data/web-games.json) ----
let webPromise;
export function loadWebGames() {
  webPromise = webPromise || Promise.all([
    fetch('/data/web-games.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : { games: [] })).catch(() => ({ games: [] })),
    fetch('/data/site-config.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
  ]).then(([w, c]) => {
    const hosts = (c.embedHosts || []).map(String);
    return (w.games || []).filter((g) => allowedEmbed(g.url, hosts) && /^https:\/\//.test(g.image || ''));
  });
  return webPromise;
}
export function allowedEmbed(url, hosts) {
  try { const u = new URL(url); return u.protocol === 'https:' && hosts.includes(u.hostname); } catch { return false; }
}
/** A clip id (32 hex), a full https URL or a list of them becomes a list of video URLs; anything else is dropped. */
export const clipUrls = (v) => {
  const l = [].concat(v || []).map((x) => (/^[a-f0-9]{32}$/.test(x) ? 'https://static.playgama.com/p-video/' + x + '/orig_length_h320_6so.mp4' : x)).filter((x) => typeof x === 'string' && /^https:\/\//.test(x));
  return l.length ? l : null;
};
export const webCardData = (g) => ({ id: g.id, title: g.title, tagline: g.description, genres: g.genres, cover: g.image, assets: false, preview: false, video: clipUrls(g.video || g.preview),
  href: '/play/index.html?g=' + encodeURIComponent(g.id), badge: 'Web game' });
/** n games for a rail: same genre first, then a stable shuffle so the rails differ per game. */
export function pickMore(list, n, key = '', genres = []) {
  const h = (s) => [...(key + s)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  const scored = list.filter((g) => g.id !== key).map((g) => ({ g, k: (g.genres || []).some((x) => genres.includes(x)) ? 0 : 1, r: h(g.id) }));
  return scored.sort((a, b) => a.k - b.k || a.r - b.r).slice(0, n).map((x) => x.g);
}

// KritZaar player: runs a game stored in this browser with js-dos (DOSBox).
// Game data comes from IndexedDB only. Nothing is uploaded. Text is set with textContent.
import * as storage from '/js/storage.js';
import { inspectArchive, buildBundle, applyState, verifyRunnable, needsInstall, mergeInstalled, WINDOWS_MESSAGE } from '/emulator/bundler.js';
import { detectFormat } from '/js/detect.js';
import { shareButton } from '/js/shell.js';
import { PLATFORMS, ENGINES, ALL_EXTS, platformLabel } from '/js/engines.js';
import * as report from '/js/report.js';
import { mountTouchControls, loadPrefs, savePrefs, LAYOUT_INFO } from '/js/touch-controls.js';
import { startGamepad, GP_BUTTONS, KEY_CHOICES, GP_MODES, DEFAULT_MAP, loadGamepadConfig, saveGamepadConfig } from '/js/gamepad.js';
import { asset, hue, previewVideo, previewsAllowed, cardGrid, loadWebGames, webCardData, pickMore } from '/js/cards.js';
import { mountSlot, mountContact } from '/js/ads.js';
import { getConfig, DEFAULTS } from '/js/emulator-config.js';
import { watchGamepads, mountChip, padName } from '/js/gamepad-hud.js';
import { icon, setIcon } from '/js/icons.js';
import { recordPlay } from '/js/passport.js';

const VENDOR = '/emulator/vendor/';
let CFG = DEFAULTS; // replaced by /data/emulator-config.json as soon as it loads (see init)
const AUTOSAVE_SLOT = 3;
const EMU_OPTIONS = ['renderBackend', 'renderAspect', 'mouseCapture', 'volume', 'mouseSensitivity'];
// js-dos (GLFW) key codes, plus aliases for DOM KeyboardEvent.code names.
const KEYS = { Space: 32, Enter: 257, Escape: 256, Tab: 258, Backspace: 259, ArrowRight: 262, ArrowLeft: 263, ArrowDown: 264, ArrowUp: 265,
  ShiftLeft: 340, ControlLeft: 341, AltLeft: 342, ShiftRight: 344, ControlRight: 345, AltRight: 346 };
for (let i = 0; i < 12; i++) KEYS['F' + (i + 1)] = 290 + i;
for (let i = 0; i < 26; i++) KEYS['Key' + String.fromCharCode(65 + i)] = 65 + i;
for (let i = 0; i < 10; i++) KEYS['Digit' + i] = 48 + i;
// DOM keyCode numbers (older callers) to js-dos codes.
const DOM_TO_KEY = { 8: 259, 9: 258, 13: 257, 16: 340, 17: 341, 18: 342, 27: 256, 32: 32, 37: 263, 38: 265, 39: 262, 40: 264 };
for (let i = 0; i < 12; i++) DOM_TO_KEY[112 + i] = 290 + i;
const keyName = (c) => (c === 'Space' ? ' ' : c.startsWith('Key') ? c.slice(3).toLowerCase() : c.startsWith('Digit') ? c.slice(5) : c);

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const requestedId = (params.get('game') || '').toLowerCase();
const ID_RE = /^[a-z0-9-]{1,80}$/;

const S = { id: null, record: null, entry: null, blob: null, bundle: null, dos: null, ci: null, handle: null, detection: null, lastError: null, paused: false, started: false, exiting: false, gen: 0 };
const listeners = {};

listeners.started = [() => recordPlay(S.id, S.entry && S.entry.genres)];

// ---- tiny helpers -------------------------------------------------------
function emit(name, data) { (listeners[name] || []).slice().forEach((cb) => { try { cb(data); } catch (e) { console.error(e); } }); }
function fail(code, message) { const e = new Error(message); e.code = code; return e; }
function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) { if (k === 'text') n.textContent = v; else n.setAttribute(k, v); }
  kids.forEach((k) => n.append(k));
  return n;
}
const MESSAGES = {
  QUOTA_EXCEEDED: 'This device is out of storage space. Delete a game in My Games or free up space, then try again.',
  NOT_FOUND: 'We could not find that game on this device.',
  STORAGE_UNAVAILABLE: 'Your browser is not letting KritZaar save games. Private browsing or blocked site data can cause this.',
  BAD_ARCHIVE: 'This file could not be opened. Download it again from the official page and do not unzip it.',
  NO_EXECUTABLE: 'We could not find a program to start in this file.',
  WINDOWS_EXE: WINDOWS_MESSAGE,
  UNSUPPORTED_BROWSER: 'This browser cannot run the emulator. Try a recent Chrome, Firefox, Edge or Safari.',
  EMULATOR_CRASH: 'The emulator stopped unexpectedly. Try again, or restart the game.',
  NETWORK: 'The emulator files could not be loaded. Check your connection and try again.',
  ENGINE_FAILED: 'The engine for this game could not start. Try again, or report the problem.',
  NO_SAVE_STATES: 'This kind of game keeps its own saves. Use the game\'s own save option.',
};
const OWN_MESSAGE = new Set(['WINDOWS_EXE', 'BAD_ARCHIVE', 'NO_EXECUTABLE', 'UNSUPPORTED_PLATFORM', 'UNSUPPORTED_FORMAT', 'UNKNOWN_FORMAT', 'WRONG_PLATFORM', 'NO_SAVE_STATES', 'ENGINE_FAILED']);
function friendly(err) {
  if (err && OWN_MESSAGE.has(err.code) && err.message) return err.message;
  if (err && MESSAGES[err.code]) return MESSAGES[err.code];
  if (err && err.name === 'QuotaExceededError') return MESSAGES.QUOTA_EXCEEDED;
  return MESSAGES.EMULATOR_CRASH;
}
function show(name) {
  for (const id of ['loading', 'missing', 'ready', 'picker', 'error', 'stage']) $('kzp-' + id).hidden = id !== name;
  $('kzp-tools').hidden = name !== 'stage';
  // While a game is on screen the page itself must not scroll: the stage fills exactly the space under the toolbar.
  document.body.classList.toggle('kzp-playing', name === 'stage');
  if (name !== 'stage') { setFullscreen(false); $('kzp-tip').hidden = true; }
  else maybeShowTip();
  if (name !== 'ready') clearExtras(); // rails and ad slots exist only on the start screen
}
function setProgress(text, pct) { $('kzp-loading-text').textContent = text; $('kzp-progress').value = pct; show('loading'); }
function showError(err, title) {
  console.error(err);
  $('kzp-error-title').textContent = title || 'Something went wrong';
  $('kzp-error-text').textContent = friendly(err);
  show('error');
  const info = { code: (err && err.code) || 'EMULATOR_CRASH', message: friendly(err) };
  S.lastError = info;
  const rec = S.record || {};
  S.lastReport = report.buildReport({
    game: { id: S.id, title: (S.entry && S.entry.title) || rec.title, platform: rec.platform || (S.detection && S.detection.platform), engine: rec.platform && PLATFORMS[rec.platform] ? PLATFORMS[rec.platform].engine : (S.detection && S.detection.engine),
      core: rec.config && rec.config.core, source: rec.source, size: rec.size, sha256: rec.sha256 },
    detection: S.detection, error: info,
  });
  report.logError(S.lastReport);
  $('kzp-report').hidden = false;
  const friendlyCodes = new Set(['UNSUPPORTED_PLATFORM', 'UNKNOWN_FORMAT', 'WRONG_PLATFORM', 'UNSUPPORTED_FORMAT']);
  $('kzp-error-detail').hidden = !friendlyCodes.has(info.code);
  if (!$('kzp-error-detail').hidden) $('kzp-error-detail').textContent = 'Supported: DOS, NES, Game Boy / Color / Advance, Flash (.swf) and KritZaar Originals.';
  emit('error', info);
}
function sizeLabel(n) { return n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }

// ---- public API ----------------------------------------------------------
window.KZPlayer = {
  // keyCode: a DOM KeyboardEvent.code name ("ControlLeft") or a DOM keyCode number.
  sendKey(keyCode, pressed) {
    if (S.ci) {
      const code = typeof keyCode === 'string' ? KEYS[keyCode] : (DOM_TO_KEY[keyCode] || keyCode);
      if (Number.isInteger(code)) S.ci.sendKeyEvent(code, !!pressed);
    } else if (S.handle && S.handle.kind === 'native' && typeof keyCode === 'string') {
      // KritZaar Originals listen for ordinary keyboard events.
      window.dispatchEvent(new KeyboardEvent(pressed ? 'keydown' : 'keyup', { code: keyCode, key: keyName(keyCode), bubbles: true, cancelable: true }));
    }
  },
  pause() { const e = S.handle || S.ci; if (e && !S.paused) { e.pause(); S.paused = true; syncPause(); emit('paused'); } },
  resume() { const e = S.handle || S.ci; if (e && S.paused) { e.resume(); S.paused = false; syncPause(); emit('resumed'); focusGame(); } },
  saveState: (slot) => saveSlot(slot),
  loadState: (slot) => loadSlot(slot),
  on(name, cb) {
    (listeners[name] = listeners[name] || []).push(cb);
    return () => { listeners[name] = listeners[name].filter((f) => f !== cb); };
  },
  keys: KEYS,
};

function syncPause() {
  $('kzp-paused').hidden = !S.paused;
  for (const [id, label] of [['kzp-pause', '.kzp-lb'], ['kzp-fs-pause', '.kzp-fsl']]) {
    const b = $(id), word = S.paused ? 'Resume' : 'Pause';
    b.querySelector(label).textContent = word;
    const ic = b.querySelector('svg.kz-i'); if (ic) setIcon(ic, S.paused ? 'play' : 'pause');
    b.setAttribute('aria-label', word);
    b.setAttribute('aria-pressed', String(S.paused));
  }
}
function focusGame() { const c = $('kzp-dos').querySelector('canvas') || $('kzp-dos').querySelector('[tabindex]'); if (c && c.focus) c.focus(); }

// ---- start-up flow ---------------------------------------------------------
async function init() {
  CFG = await getConfig();
  applyTouchDefault();
  startPadWatch();
  document.body.classList.toggle('kzp-compact', !!CFG.player.compactToolbar);
  if (!window.WebAssembly || !window.indexedDB || !window.Worker) return showError(Object.assign(new Error(), { code: 'UNSUPPORTED_BROWSER' }), 'Browser not supported');
  if (requestedId && !ID_RE.test(requestedId)) return showMissing();
  S.id = requestedId || null;
  try {
    if (S.id) S.entry = await lookupCatalog(S.id);
    if (S.id) S.record = await storage.getGame(S.id);
    // KritZaar Originals need no file: create a tiny record on first play so saves, backups and "My Games" work.
    if (S.id && S.entry && S.entry.platform === 'native' && !S.record) {
      S.record = await storage.saveGame(S.id, new Blob([JSON.stringify({ original: S.id })]), { title: S.entry.title, platform: 'native', source: 'original', config: {} });
    }
  } catch (e) { return showError(e); }
  if (S.entry) { $('kzp-title').textContent = S.entry.title; document.title = S.entry.title + ' | KritZaar'; }
  if (S.record) { S.blob = S.record.blob; S.id = S.record.id; return showReady(S.record.title); }
  showMissing();
}

// The catalog is optional here: custom games work without it.
async function lookupCatalog(id) {
  try {
    const c = await import('/js/catalog.js');
    const orig = await c.getOriginal(id).catch(() => null);
    return orig || (await c.getCatalogGame(id));
  } catch { return null; }
}

// Description and controls under the player.
function fillAbout(e) {
  const d = $('kzp-desc'); d.replaceChildren();
  const paras = e ? (Array.isArray(e.editorial) && e.editorial.length ? e.editorial : (e.description ? [e.description] : [])) : [];
  paras.forEach((p) => d.append(el('p', { text: String(p) })));
  $('kzp-about').hidden = !paras.length;
  const body = $('kzp-ctl-body'); body.replaceChildren();
  const ctl = e && Array.isArray(e.controls) ? e.controls : [];
  ctl.forEach((c) => body.append(el('tr', {}, el('th', { scope: 'row', text: String(c.keys) }), el('td', { text: String(c.action) }))));
  $('kzp-how').hidden = !ctl.length;
}

// Poster above the Play button: the game's preview clip (or banner) and screenshots, when KritZaar has them.
function renderPoster() {
  const e = S.entry, poster = $('kzp-poster'), shots = $('kzp-shots');
  poster.replaceChildren(); shots.replaceChildren(); poster.classList.remove('is-previewing');
  shots.hidden = true; $('kzp-shots-wrap').hidden = true;
  fillAbout(e);
  if (!$('kzp-share')) { const sb = shareButton(e ? e.title : 'KritZaar', 'kzp-btn kzp-btn-ghost'); sb.id = 'kzp-share'; $('kzp-pad-start').before(sb); }
  poster.parentElement.style.setProperty('--h', String(hue(S.id || 'x'))); // generated colour card when there is no artwork
  const tag = $('kzp-ready-tag'); tag.hidden = !(e && e.tagline); tag.textContent = (e && e.tagline) || '';
  const tags = $('kzp-ready-tags'); tags.replaceChildren();
  const labels = (e && e.genres && e.genres.length ? e.genres : [(S.record && PLATFORMS[S.record.platform] && PLATFORMS[S.record.platform].label) || (S.record && S.record.platform) || '']).filter(Boolean).slice(0, 3);
  labels.forEach((t) => tags.append(el('li', {}, el('span', { text: String(t) }))));
  if (!e || !e.assets) return;
  // The hero is close to 16:9 on every screen, so the 16:9 cover frames the game better than the 3:1 banner.
  const img = el('img', { src: asset(e.id, 'cover.webp'), alt: '' });
  img.addEventListener('error', () => img.remove());
  poster.append(img);
  if (e.preview && previewsAllowed()) {
    const v = previewVideo(e); v.classList.add('kzp-poster-video');
    v.addEventListener('playing', () => poster.classList.add('is-previewing'), { once: true });
    poster.append(v); v.play().catch(() => {});
  }
  for (let n = 1; n <= (e.shots || 0); n++) {
    const im = el('img', { src: asset(e.id, 'shots/' + n + '.webp'), alt: e.title + ' screenshot ' + n, loading: 'lazy' });
    im.addEventListener('error', () => im.remove());
    shots.append(im);
  }
  shots.hidden = !shots.children.length;
  $('kzp-shots-wrap').hidden = shots.hidden;
}

function showReady(title) {
  $('kzp-title').textContent = title;
  document.title = title + ' | KritZaar';
  $('kzp-ready-title').textContent = title;
  renderPoster();
  show('ready');
  renderExtras();
}
// Shortcut: Enter or Space starts the game from the start screen (no permanent focus ring on the button).
document.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && !$('kzp-ready').hidden && (e.target === document.body || e.target === document.documentElement) && !document.querySelector('dialog[open]')) { e.preventDefault(); $('kzp-play').click(); }
});

async function showMissing() {
  const e = S.entry;
  $('kzp-missing-title').textContent = e ? 'Add ' + e.title : 'Add a game';
  const lic = $('kzp-license');
  lic.hidden = !e; if (e) lic.textContent = e.license;
  if (e) {
    $('kzp-missing-intro').textContent = 'KritZaar does not host game files. Get the game from its official source, then drop the file below. It stays on this device.';
    const a = $('kzp-official');
    a.href = e.officialUrl; a.textContent = 'Open the official page' + (e.sourceName ? ' (' + e.sourceName + ')' : '');
    $('kzp-official-wrap').hidden = false;
    const ol = $('kzp-steps'); ol.replaceChildren();
    (e.instructions || []).forEach((t) => ol.append(el('li', { text: t })));
    ol.hidden = !ol.children.length;
  }
  show('missing');
  const accept = ALL_EXTS;
  try {
    const { createDropZone } = await import('/js/dropzone.js');
    createDropZone($('kzp-drop'), { accept, maxWarnMB: 500, onFile: onDropped, onError: (m, d) => { $('kzp-drop-status').textContent = m; if (d && d.problem) { S.detection = d; showError(Object.assign(new Error(m), { code: d.problem.code })); } } });
  } catch (err) { showError(Object.assign(err, { code: err.code || 'EMULATOR_CRASH' })); }
}

async function onDropped(file, ctx = {}) {
  const status = $('kzp-drop-status');
  try {
    status.textContent = 'Checking the file…';
    const d = ctx.detection || await detectFormat([file]);
    S.detection = d;
    if (!d.ok) throw Object.assign(new Error(d.problem.message), { code: d.problem.code });
    // A catalog game must be the platform the catalog says it is.
    if (S.entry && S.entry.platform && S.entry.platform !== 'native' && S.entry.platform !== d.platform) {
      throw Object.assign(new Error(`${S.entry.title} is a ${platformLabel(S.entry.platform)} game, but this file looks like a ${platformLabel(d.platform)} game. Check that you downloaded the right file.`), { code: 'WRONG_PLATFORM' });
    }
    file = d.file;
    const sha = await storage.hashFile(file);
    const known = S.entry && S.entry.expectedFile && S.entry.expectedFile.sha256;
    if (known && known.length) {
      status.textContent = known.map((h) => h.toLowerCase()).includes(sha) ? 'This matches the official file.' : 'Unrecognized file, will try anyway.';
    } else status.textContent = 'Detected: ' + d.label + (d.confidence === 'low' ? ' (guessed from the file name)' : '') + '.';
    const id = S.id || 'custom-' + sha.slice(0, 12);
    let title = S.entry ? S.entry.title : file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').slice(0, 80) || 'My game';
    let config = { ...((S.entry && S.entry.emulator && S.entry.emulator.options) || {}), detect: { confidence: d.confidence, reasons: d.reasons } };
    if (d.platform === 'dos') {
      // Reject files we cannot run before anything is stored.
      const info = await inspectArchive(file, { exeHint: S.entry && S.entry.expectedFile && S.entry.expectedFile.exeHint });
      if (info.kind === 'zip') {
        const choice = needsInstall(info.executables) ? VPC : info.suggestedExe || (await pickExe(info.executables, true));
        if (choice === VPC) {
          // Refuse early if every installer is a Windows program: the DOS prompt could not run any of them.
          const programs = info.executables.filter((x) => /\.exe$/i.test(x));
          if (programs.length && programs.length === info.executables.length) {
            let bad = null, ok = false;
            for (const x of programs) { try { await verifyRunnable(file, x); ok = true; break; } catch (e) { bad = e; } }
            if (!ok) throw bad;
          }
          config = { ...config, vpc: true };
        } else {
          config = { ...config, exe: choice };
          await verifyRunnable(file, choice);
        }
      }
    } else if (d.core) config.core = d.core;
    S.record = await storage.saveGame(id, file, { title, platform: d.platform, sha256: sha, config, source: S.entry ? 'catalog' : 'custom' });
    S.id = id; S.blob = file;
    $('kzp-title').textContent = title; document.title = title + ' | KritZaar'; // show the real name in the bar while it plays
    if (!requestedId) history.replaceState(null, '', '?game=' + encodeURIComponent(id));
    startGame();
  } catch (err) {
    status.textContent = '';
    showError(err);
  }
}

const VPC = Symbol('virtual PC');
function pickExe(executables, offerVpc = false) {
  return new Promise((resolve) => {
    const ul = $('kzp-picker-list'); ul.replaceChildren();
    executables.forEach((name) => {
      const b = el('button', { type: 'button', class: 'kzp-btn kzp-btn-primary', text: 'Use this' });
      b.addEventListener('click', () => resolve(name));
      ul.append(el('li', {}, el('span', { text: name }), b));
    });
    if (offerVpc) {
      const b = el('button', { type: 'button', class: 'kzp-btn', text: 'Open virtual PC' });
      b.addEventListener('click', () => resolve(VPC));
      ul.append(el('li', {}, el('span', { text: 'None of these: I need to install the game first' }), b));
    }
    show('picker');
  });
}

// Chooses the program for a stored plain zip that has no remembered choice yet.
async function ensureConfig(record, blob) {
  if ((record.config && (record.config.exe || record.config.vpc)) || record.platform !== 'dos') return record.config || {};
  const info = await inspectArchive(blob, { exeHint: S.entry && S.entry.expectedFile && S.entry.expectedFile.exeHint });
  if (info.kind === 'jsdos') return record.config || {};
  const exe = info.suggestedExe || (await pickExe(info.executables));
  const config = { ...(record.config || {}), exe };
  await storage.updateGameConfig(record.id, config);
  return config;
}

// ---- virtual PC: keep what the installer wrote, then choose the program to play ------
async function keepInstalled() {
  const b = $('kzp-keep'), label = b.querySelector('.kzp-keep-l');
  const say = (t) => { label.textContent = t; setTimeout(() => { label.textContent = 'Keep installed files'; }, 3500); };
  if (!S.ci || b.disabled) return;
  b.disabled = true; label.textContent = 'Saving…';
  try {
    const changes = await Promise.race([S.ci.persist(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 30000))]);
    const blob = changes && changes.length ? await mergeInstalled(S.bundle, changes) : null;
    if (!blob) return say('Nothing new installed yet');
    const info = await inspectArchive(blob);
    S.exiting = true;
    await teardown();
    const exe = await pickExe(info.executables);
    const config = { ...S.record.config, vpc: false, exe };
    await verifyRunnable(blob, exe);
    S.record = await storage.saveGame(S.id, blob, { title: S.record.title, platform: 'dos', source: S.record.source, config });
    S.blob = blob;
    label.textContent = 'Keep installed files';
    await startGame();
  } catch (err) {
    console.error(err);
    if (S.ci) say('Could not save. Try again'); else showError(err);
  } finally { b.disabled = false; }
}

// ---- emulator ------------------------------------------------------------------
let vendorPromise;
function loadVendor() {
  if (window.Dos) return Promise.resolve();
  vendorPromise = vendorPromise || new Promise((resolve, reject) => {
    const css = el('link', { rel: 'stylesheet', href: VENDOR + 'js-dos.css' });
    const js = el('script', { src: VENDOR + 'js-dos.js' });
    js.onload = resolve;
    js.onerror = () => { vendorPromise = null; reject(fail('NETWORK', MESSAGES.NETWORK)); };
    document.head.append(css, js);
  });
  return vendorPromise;
}

async function startGame(stateBytes) {
  try {
    setProgress('Reading your saved game…', 10);
    if (!S.blob) { const g = await storage.getGame(S.id); if (!g) throw fail('NOT_FOUND', MESSAGES.NOT_FOUND); S.record = g; S.blob = g.blob; }
    if (S.record.platform !== 'dos') return await startEngine(stateBytes);
    const config = await ensureConfig(S.record, S.blob);
    setProgress('Preparing the game…', 35);
    let bundle = await buildBundle(S.blob, { exe: config.exe, config });
    if (stateBytes) bundle = await applyState(bundle, stateBytes);
    S.bundle = bundle;
    $('kzp-keep').hidden = !config.vpc;
    setProgress('Loading the emulator…', 65);
    await loadVendor();
    setProgress('Starting…', 90);
    await boot(bundle, config);
    storage.touchGame(S.id).catch(() => {});
    $('kzp-progress').value = 100;
  } catch (err) { showError(err); }
}

// Every non-DOS platform: load the adapter for its engine, then hand it the stored game.
async function startEngine(stateBytes) {
  const rec = S.record, plat = PLATFORMS[rec.platform];
  if (!plat) throw Object.assign(new Error('KritZaar does not know the platform "' + rec.platform + '".'), { code: 'UNSUPPORTED_PLATFORM' });
  $('kzp-keep').hidden = true;
  setProgress('Loading ' + ENGINES[plat.engine].name + '…', 45);
  await teardown();
  let mod;
  try { mod = await import('/emulator/engines/' + plat.engine + '.js'); }
  catch { throw Object.assign(new Error(MESSAGES.NETWORK), { code: 'NETWORK' }); }
  let battery = null;
  try { battery = await storage.loadState(S.id, 2); } catch { /* no automatic save yet */ }
  S.exiting = false; S.paused = false; syncPause();
  show('stage');
  const root = $('kzp-dos'); root.replaceChildren();
  const id = S.id;
  try {
    S.handle = await mod.start({
      root, blob: S.blob, platform: rec.platform, core: plat.core, id, entry: S.entry, config: rec.config || {},
      batteryBytes: battery,
      onBattery: (bytes) => { storage.saveState(id, 2, bytes).catch((e) => console.warn('automatic save failed', e)); },
    });
  } catch (e) {
    throw Object.assign(e instanceof Error ? e : new Error(String(e)), { code: e && e.code ? e.code : 'ENGINE_FAILED' });
  }
  if (stateBytes && S.handle.loadState) { try { await S.handle.loadState(stateBytes); } catch (e) { console.warn(e); } }
  S.started = true; startInput(); focusGame(); emit('started');
  storage.touchGame(S.id).catch(() => {});
}

function boot(bundle, config) {
  return new Promise((resolve, reject) => {
    teardown();
    S.exiting = false;
    const gen = ++S.gen; // lets us ignore exit events from a previous run
    show('stage');
    const root = $('kzp-dos'); root.replaceChildren();
    const opts = { ...((S.entry && S.entry.emulator && S.entry.emulator.options) || {}), ...config };
    const extra = {};
    EMU_OPTIONS.forEach((k) => { if (opts[k] !== undefined) extra[k] = opts[k]; });
    const timer = setTimeout(() => reject(fail('EMULATOR_CRASH', MESSAGES.EMULATOR_CRASH)), 60000);
    try {
      S.dos = window.Dos(root, {
        ...extra,
        url: URL.createObjectURL(bundle),
        pathPrefix: VENDOR + 'emulators/',
        backend: 'dosbox', backendLocked: true,
        kiosk: true, noCloud: true, autoStart: true, theme: 'dark',
        onEvent: (name, ci) => {
          if (name === 'ci-ready') {
            clearTimeout(timer);
            S.ci = ci; S.started = true; S.paused = false; syncPause();
            ci.events().onExit(() => { if (gen === S.gen) onProgramExit(); });
            startInput(); focusGame(); emit('started'); resolve();
          } else if (name === 'emu-error' || name === 'bnd-error') {
            clearTimeout(timer); reject(fail('EMULATOR_CRASH', MESSAGES.EMULATOR_CRASH));
          }
        },
      });
    } catch (e) { clearTimeout(timer); reject(fail('EMULATOR_CRASH', MESSAGES.EMULATOR_CRASH)); }
  });
}

let touchCtl = null, gpCtl = null;
function stopInput() {
  if (touchCtl) { touchCtl.destroy(); touchCtl = null; }
  if (gpCtl) { gpCtl.stop(); gpCtl = null; }
  syncToggle();
}
function startInput() {
  const plat = S.record && S.record.platform;
  if (plat !== 'dos' && plat !== 'native') return; // EmulatorJS and Ruffle bring their own controls
  if (!gpCtl && CFG.controls.gamepadEnabled) gpCtl = startGamepad({ gameId: S.id, onPress: (name) => { const n = $('kzp-gp-status'); if (n && $('kzp-pad-dialog').open) n.dataset.last = name; padStatus(name); } });
  if (plat === 'dos') mountTouch();
}

async function teardown() {
  stopInput();
  const h = S.handle; S.handle = null;
  if (h) { try { await h.stop(); } catch { /* already stopped */ } }
  const dos = S.dos;
  S.dos = null; S.ci = null; S.started = false;
  if (dos) { try { await dos.stop(); } catch { /* already stopped */ } }
}

function onProgramExit() {
  if (S.exiting) return;
  S.ci = null; S.started = false;
  $('kzp-error-title').textContent = 'The game has ended';
  $('kzp-error-text').textContent = 'The program closed. You can start it again or go back to My Games.';
  show('error');
  emit('exit', { reason: 'program' });
}

function currentLayout(prefs) {
  return (prefs.layouts && prefs.layouts[S.id]) || (S.entry && S.entry.touchLayout) || 'dpad-4btn';
}
// On-screen controls: the player's own choice wins. With no saved choice, phones start with them open
// (a game with no visible buttons looked like "the controller is missing"); desktop starts closed.
// /data/emulator-config.json -> controls.touchDefault changes that default without touching saved choices.
let tcOpen = false;
try { tcOpen = localStorage.getItem('kz-tc-open') === '1'; } catch { /* optional */ }
const stored = (k) => { try { return localStorage.getItem(k) !== null; } catch { return false; } };
function getPrefs() {
  const p = loadPrefs(), d = CFG.controls.touchDefault;
  if (!stored('kz-controls') && (d === 'on' || d === 'off')) p.mode = d;
  return p;
}
function applyTouchDefault() {
  if (stored('kz-tc-open')) return;
  const d = CFG.controls.touchDefault;
  tcOpen = d === 'on' || (d === 'auto' && matchMedia('(pointer: coarse)').matches);
}
function syncToggle() {
  const b = $('kzp-tc-toggle'), prefs = getPrefs();
  b.hidden = !touchCtl || prefs.mode !== 'auto';
  b.setAttribute('aria-pressed', String(tcOpen));
  b.textContent = tcOpen ? 'Hide controls' : 'Controls';
}
function setTcOpen(v) {
  tcOpen = v;
  try { localStorage.setItem('kz-tc-open', v ? '1' : '0'); } catch { /* optional */ }
  if (touchCtl) { if (v) touchCtl.show(); else touchCtl.hide(); }
  syncToggle();
}
function mountTouch(forceOn = false) {
  if (touchCtl) { touchCtl.destroy(); touchCtl = null; }
  const prefs = getPrefs();
  if (prefs.mode === 'off' && !forceOn) { syncToggle(); return; }
  const open = forceOn || prefs.mode === 'on' || tcOpen;
  try {
    touchCtl = mountTouchControls($('kzp-touch'), currentLayout(prefs), { prefs, gameId: S.id, manual: true, open, force: true,
      onEditEnd: () => { tcOpen = true; mountTouch(); } });
  } catch (e) { console.warn('touch controls', e); }
  syncToggle();
}

// ---- Start screen: more games on both sides, sponsor slots below -------------------
let extrasFor = null;
function clearExtras() {
  extrasFor = null;
  for (const id of ['kzp-rail-l', 'kzp-rail-r', 'kzp-ad-l', 'kzp-ad-card', 'kzp-ad-contact', 'kzp-ad-r']) { const n = $(id); if (n) n.replaceChildren(); }
}
async function renderExtras() {
  if (extrasFor === S.id) return;
  extrasFor = S.id;
  const mine = S.id;
  mountSlot($('kzp-ad-l'), 'side'); mountSlot($('kzp-ad-r'), 'side2'); mountSlot($('kzp-ad-card'), 'under', 'kz-ad--card'); mountContact($('kzp-ad-contact'));
  let originals = [];
  try { originals = ((await (await fetch('/data/originals.json', { cache: 'no-cache' })).json()).games || []).filter((g) => g.id !== mine); } catch { /* optional */ }
  const web = await loadWebGames().catch(() => []);
  if (extrasFor !== mine) return; // the screen changed while loading
  const own = originals.slice(0, 2).map((g) => ({ id: g.id, title: g.title, tagline: g.tagline || g.description, genres: g.genres, cover: g.cover, assets: !!g.assets, preview: !!g.preview,
    href: '/emulator/index.html?game=' + encodeURIComponent(g.id), badge: 'Original' }));
  const genres = (S.entry && S.entry.genres) || [];
  const cards = own.concat(pickMore(web, 8 - own.length, mine, genres).map(webCardData)).slice(0, 8);
  railCards = cards;
  layoutRails();
}
// Wide screens: two rails beside the game. Narrower screens: one swipeable row.
let railCards = [];
const narrowMQ = matchMedia('(max-width: 979px)');
function layoutRails() {
  const fill = (id, list) => {
    const rail = $(id); rail.replaceChildren();
    rail.hidden = !list.length;
    if (list.length) rail.append(el('h3', { class: 'kzp-rail-h', text: 'More games' }), cardGrid(list));
  };
  if (narrowMQ.matches) { fill('kzp-rail-l', railCards); fill('kzp-rail-r', []); }
  else { fill('kzp-rail-r', railCards); fill('kzp-rail-l', []); }
  $('kzp-rg').classList.toggle('no-rails', !railCards.length);
}
narrowMQ.addEventListener('change', () => { if (extrasFor) layoutRails(); });

// ---- Controls sheet: Touch / Gamepad / Keyboard ----------------------------------------
const SHORT = { 0: 'A', 1: 'B', 2: 'X', 3: 'Y', 4: 'LB', 5: 'RB', 6: 'LT', 7: 'RT', 8: 'Back', 9: 'Start', 10: 'L3', 11: 'R3', 12: '↑', 13: '↓', 14: '←', 15: '→' };
const LAYOUT_ICON = { 'dpad-2btn': 'dpad', 'dpad-4btn': 'dpad', fps: 'target', 'mouse-pad': 'mouse' };
const GP_PRESETS = {
  Classic: { mode: 'classic', map: { ...DEFAULT_MAP } },
  Platformer: { mode: 'classic', map: { ...DEFAULT_MAP, 0: 'Space', 1: 'ControlLeft', 2: 'AltLeft', 3: 'ShiftLeft' } },
  Shooter: { mode: 'shooter', map: { ...DEFAULT_MAP, 0: 'Space', 1: 'ShiftLeft', 6: 'AltLeft', 7: 'ControlLeft' } },
};
const padSupported = () => { const plat = S.record && S.record.platform; return plat === 'dos' || plat === 'native'; };
const gpGet = () => (gpCtl ? gpCtl.getConfig() : loadGamepadConfig(S.id));
const gpSet = (cfg) => { if (gpCtl) gpCtl.setConfig(cfg); else saveGamepadConfig(S.id, cfg); };
let liveRaf = 0, sheetPaused = false, liveSig = '';

function setTab(tab) {
  document.querySelectorAll('#kzp-pad-dialog .kzp-tab').forEach((b) => {
    const on = b.dataset.tab === tab;
    b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; b.classList.toggle('on', on);
    $('kzp-tab-' + b.dataset.tab).hidden = !on;
  });
}
function padStatus(last) { // kept for the player's gamepad press hook
  if (last) { const n = $('kzp-gp-status'); if (n) n.dataset.last = last; }
}
function liveLoop() {
  liveRaf = requestAnimationFrame(liveLoop);
  const pads = navigator.getGamepads ? Array.from(navigator.getGamepads()).filter(Boolean) : [];
  const p = pads.find((x) => x.connected) || null;
  const sig = p ? p.id : '';
  if (sig !== liveSig) {
    liveSig = sig;
    $('kzp-gp-dot').classList.toggle('on', !!p);
    $('kzp-gp-name').textContent = p ? padName(p.id) : 'No controller found';
    $('kzp-gp-status').textContent = p ? 'Connected. Press buttons to test them below.' : 'Connect one by Bluetooth or USB, then press any button. On a phone, pair it in the system Bluetooth settings first.';
  }
  document.querySelectorAll('#kzp-live-btns .kzp-gb').forEach((n) => {
    const b = p && p.buttons[Number(n.dataset.i)];
    n.classList.toggle('on', !!(b && (b.pressed || b.value > 0.5)));
  });
  const stick = (id, x, y) => { const i = $(id).firstElementChild; i.style.transform = `translate(${(x || 0) * 14}px, ${(y || 0) * 14}px)`; };
  stick('kzp-stick-l', p && p.axes[0], p && p.axes[1]); stick('kzp-stick-r', p && p.axes[2], p && p.axes[3]);
}
function renderPad() {
  const ok = padSupported(), plat = S.record && S.record.platform;
  // The Gamepad tab is always there: every game type can be tested here, only DOS and Originals can be remapped.
  $('kzp-tab-b-pad').hidden = false;
  $('kzp-gp-remap').hidden = !ok; $('kzp-gp-own').hidden = ok;
  $('kzp-touch-native').hidden = plat !== 'native';
  $('kzp-pad-unsupported').hidden = ok;
  $('kzp-tc-fs').hidden = plat !== 'dos';

  // Touch
  const prefs = getPrefs();
  const save = () => { savePrefs(prefs); if (plat === 'dos' && S.started) mountTouch(); };
  const seg = $('kzp-tc-fs').querySelector('.kzp-seg');
  const paintSeg = () => seg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.mode === prefs.mode)));
  seg.querySelectorAll('button').forEach((b) => { b.onclick = () => { prefs.mode = b.dataset.mode; paintSeg(); save(); }; }); paintSeg();
  const lays = $('kzp-tc-layouts'); lays.replaceChildren();
  const paintLays = () => lays.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.k === currentLayout(prefs))));
  for (const [k, label] of Object.entries(LAYOUT_INFO)) {
    const b = el('button', { type: 'button', role: 'radio', 'data-k': k }, el('span', { class: 'kzp-lay-ic' }, icon(LAYOUT_ICON[k] || 'dpad', 20)), el('span', { text: label }));
    b.onclick = () => { prefs.layouts = { ...prefs.layouts, [S.id]: k }; paintLays(); save(); };
    lays.append(b);
  }
  paintLays();
  $('kzp-tc-size').value = prefs.size; $('kzp-tc-alpha').value = prefs.opacity;
  $('kzp-tc-haptics').checked = !!prefs.haptics; $('kzp-tc-left').checked = !!prefs.leftHanded;
  $('kzp-tc-size').oninput = (e) => { prefs.size = Number(e.target.value); save(); };
  $('kzp-tc-alpha').oninput = (e) => { prefs.opacity = Number(e.target.value); save(); };
  $('kzp-tc-haptics').onchange = (e) => { prefs.haptics = e.target.checked; save(); };
  $('kzp-tc-left').onchange = (e) => { prefs.leftHanded = e.target.checked; save(); };
  $('kzp-tc-edit').onclick = () => {
    if (!S.started) { $('kzp-tc-edit').textContent = 'Start the game first, then customize'; setTimeout(() => { $('kzp-tc-edit').textContent = 'Customize buttons…'; }, 2200); return; }
    closeSheet(false); mountTouch(true); if (touchCtl) setTimeout(() => touchCtl.edit(), 50);
  };
  $('kzp-vibe-test').onclick = (e) => {
    const b = e.currentTarget, old = 'Test vibration';
    const done = navigator.vibrate ? (navigator.vibrate(80), 'Did you feel that?') : 'Not supported on this device';
    b.textContent = done; setTimeout(() => { b.textContent = old; }, 1800);
  };

  // Gamepad: live tester for every game type
  const live = $('kzp-live-btns'); live.replaceChildren();
  for (const [i] of GP_BUTTONS) live.append(el('span', { class: 'kzp-gb', 'data-i': String(i), text: SHORT[i] }));
  // Gamepad: remapping for DOS and Originals
  if (ok) {
    const mode = $('kzp-gp-mode'); mode.replaceChildren();
    for (const [k, label] of Object.entries(GP_MODES)) mode.append(el('option', { value: k, text: label }));
    const body = $('kzp-gp-body');
    const fill = () => {
      const cfg = gpGet(); mode.value = cfg.mode; body.replaceChildren();
      for (const [i, name] of GP_BUTTONS) {
        const sel = el('select', { 'data-btn': String(i), 'aria-label': 'Key for ' + name });
        for (const [code, label] of KEY_CHOICES) sel.append(el('option', { value: code, text: label }));
        sel.value = cfg.map[i] || '';
        sel.addEventListener('change', apply);
        body.append(el('label', { class: 'kzp-mapi' }, el('span', { class: 'kzp-gb', text: SHORT[i] }), el('span', { class: 'kzp-mapn', text: name.replace(/ \(.*\)/, '') }), sel));
      }
    };
    const apply = () => {
      const map = {}; body.querySelectorAll('select').forEach((x) => { map[x.dataset.btn] = x.value; });
      gpSet({ mode: mode.value, map });
    };
    mode.onchange = apply; fill();
    const pre = $('kzp-gp-presets'); pre.replaceChildren();
    for (const [name, cfg] of Object.entries(GP_PRESETS)) {
      const b = el('button', { type: 'button', class: 'kzp-btn', text: name });
      b.onclick = () => { gpSet({ mode: cfg.mode, map: { ...cfg.map } }); fill(); pre.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); };
      pre.append(b);
    }
    $('kzp-gp-reset').onclick = () => { gpSet({ mode: 'classic', map: { ...DEFAULT_MAP } }); fill(); };
    $('kzp-rumble').onclick = (e) => {
      const p = (navigator.getGamepads ? Array.from(navigator.getGamepads()) : []).find((x) => x && x.connected);
      const act = p && p.vibrationActuator;
      const b = e.currentTarget, old = 'Test rumble';
      if (act && act.playEffect) { act.playEffect('dual-rumble', { duration: 350, strongMagnitude: 1, weakMagnitude: 0.6 }).catch(() => {}); b.textContent = 'Rumbling…'; }
      else b.textContent = p ? 'This controller has no rumble' : 'Connect a controller first';
      setTimeout(() => { b.textContent = old; }, 1600);
    };
  }
  renderHelp();
}

function openSheet(tab) {
  const d = $('kzp-pad-dialog');
  const host = document.fullscreenElement || document.body; // a dialog can only show above a fullscreen game if it lives inside it
  if (d.parentElement !== host) host.append(d);
  renderPad();
  setTab(tab || (!matchMedia('(pointer: coarse)').matches ? 'pad' : 'touch'));
  if (S.started && !S.paused) { window.KZPlayer.pause(); sheetPaused = true; } // never lose a life while changing settings
  liveSig = '\0'; cancelAnimationFrame(liveRaf); liveRaf = requestAnimationFrame(liveLoop);
  d.showModal();
  d.querySelector('.kzp-tab.on').focus();
}
function closeSheet(resume = true) {
  const d = $('kzp-pad-dialog');
  if (d.open) d.close();
  if (!resume) sheetPaused = false;
}

// ---- states ----------------------------------------------------------------------
async function saveSlot(slot) {
  if (S.handle) {
    if (!S.handle.saveState) throw fail('NO_SAVE_STATES', MESSAGES.NO_SAVE_STATES);
    await storage.saveState(S.id, slot, await S.handle.saveState());
    emit('state-saved', { slot }); return;
  }
  if (!S.ci) throw fail('EMULATOR_CRASH', MESSAGES.EMULATOR_CRASH);
  // persist() can hang if the program has already ended; do not leave the Saves dialog stuck.
  const bytes = await Promise.race([
    S.ci.persist(),
    new Promise((_, rej) => setTimeout(() => rej(fail('EMULATOR_CRASH', 'Could not save right now. The game may have ended.')), 15000)),
  ]);
  await storage.saveState(S.id, slot, bytes || new Uint8Array(0));
  emit('state-saved', { slot });
}
async function loadSlot(slot) {
  const bytes = await storage.loadState(S.id, slot);
  if (!bytes) throw fail('NOT_FOUND', 'That slot is empty.');
  if (S.handle && S.handle.loadState) { await S.handle.loadState(bytes); emit('state-loaded', { slot }); return; }
  await startGame(bytes);
  emit('state-loaded', { slot });
}

async function renderStates() {
  const ul = $('kzp-states-list'); ul.replaceChildren();
  const st = $('kzp-states-status'); st.textContent = '';
  const have = new Map((await storage.listStates(S.id)).map((s) => [s.slot, s]));
  for (let slot = 1; slot <= 3; slot++) {
    const s = have.get(slot);
    const auto = slot === 2 && S.record && S.record.platform !== 'dos';
    const label = el('span', { text: 'Slot ' + slot + (auto ? ' (automatic progress)' : '') + ': ' + (s ? new Date(s.savedAt).toLocaleString() : 'empty') });
    const save = el('button', { type: 'button', class: 'kzp-btn', text: 'Save' });
    const load = el('button', { type: 'button', class: 'kzp-btn', text: 'Load' });
    if (!s || auto) load.disabled = true;
    if (auto) save.disabled = true;
    save.addEventListener('click', async () => {
      try { await saveSlot(slot); st.textContent = 'Saved to slot ' + slot + '.'; await renderStates(); st.textContent = 'Saved to slot ' + slot + '.'; }
      catch (e) { st.textContent = friendly(e); }
    });
    load.addEventListener('click', async () => {
      $('kzp-states-dialog').close();
      try { await loadSlot(slot); } catch (e) { showError(e); }
    });
    ul.append(el('li', {}, label, el('span', { class: 'kzp-row' }, save, load)));
  }
}

// ---- UI wiring --------------------------------------------------------------------
function renderHelp() {
  const body = $('kzp-help-body'); body.replaceChildren();
  const controls = (S.entry && S.entry.controls) || [];
  controls.forEach((c) => body.append(el('tr', {}, el('td', { text: c.keys }), el('td', { text: c.action }))));
  $('kzp-help-note').hidden = controls.length > 0;
  $('kzp-help-table').hidden = controls.length === 0;
}

// ---- Fullscreen ---------------------------------------------------------------------
// Real fullscreen where the browser allows it. Otherwise (iPhone Safari) a "soft" fullscreen that fills the viewport.
// Both show the small auto-hiding bar inside the game (Pause, Controller, Keys, Exit), so there is always a way out
// and the controller settings stay reachable. The old version hid the whole toolbar in soft mode with no exit button.
const isCoarse = () => matchMedia('(pointer: coarse)').matches;
const isFs = () => document.fullscreenElement === $('kzp-stage') || $('kzp-stage').classList.contains('kzp-soft-fs');
let fsBarTimer = 0;
function unlockOrientation() { try { if (screen.orientation && screen.orientation.unlock) screen.orientation.unlock(); } catch { /* optional */ } }
function wakeFsBar() {
  const bar = $('kzp-fsbar'); bar.classList.remove('is-idle');
  clearTimeout(fsBarTimer);
  const ms = CFG.player.autoHideBarMs;
  if (ms > 0 && isFs()) fsBarTimer = setTimeout(() => { if (!S.paused) bar.classList.add('is-idle'); }, ms);
}
function syncFs() {
  const on = isFs();
  document.body.classList.toggle('kzp-is-fs', on);
  $('kzp-fsbar').classList.toggle('is-shown', on && CFG.player.fullscreenBar);
  const b = $('kzp-full');
  b.setAttribute('aria-pressed', String(on));
  b.setAttribute('aria-label', on ? 'Exit fullscreen' : 'Fullscreen');
  b.querySelector('.kzp-lb').textContent = on ? 'Exit full' : 'Fullscreen';
  if (on) wakeFsBar(); else clearTimeout(fsBarTimer);
}
function setFullscreen(on) {
  const stage = $('kzp-stage');
  if (!on) {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    stage.classList.remove('kzp-soft-fs');
    unlockOrientation();
    syncFs();
    return;
  }
  // Phones: landscape fills the screen best. Not every browser allows the lock, so it is best effort.
  const lock = () => { try { if (CFG.player.landscapeLockOnPhones && isCoarse() && screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape').catch(() => {}); } catch { /* optional */ } };
  const soft = () => { stage.classList.add('kzp-soft-fs'); syncFs(); focusGame(); };
  if (stage.requestFullscreen) stage.requestFullscreen({ navigationUI: 'hide' }).then(() => { lock(); syncFs(); focusGame(); }, soft);
  else soft();
}
function toggleFullscreen() { setFullscreen(!isFs()); }
['pointermove', 'pointerdown', 'touchstart', 'keydown'].forEach((t) => $('kzp-stage').addEventListener(t, () => { if (isFs()) wakeFsBar(); }, { passive: true }));

// Tip for phones held upright: the game is usually landscape. Shown once per visit, never while sideways.
function maybeShowTip() {
  const tip = $('kzp-tip');
  let seen = false; try { seen = sessionStorage.getItem('kz-tip') === '1'; } catch { /* optional */ }
  tip.hidden = !(CFG.player.rotateTip && !seen && isCoarse() && matchMedia('(orientation: portrait)').matches);
}
$('kzp-tip-x').addEventListener('click', () => { $('kzp-tip').hidden = true; try { sessionStorage.setItem('kz-tip', '1'); } catch { /* optional */ } });
matchMedia('(orientation: landscape)').addEventListener('change', (e) => { if (e.matches) $('kzp-tip').hidden = true; });

// Controller status (toast + chip + green dot on the Controller button). Works for every game type.
let padWatch = null;
function startPadWatch() {
  if (padWatch || !CFG.controls.gamepadEnabled) return;
  padWatch = watchGamepads({ announce: CFG.player.gamepadToast });
  mountChip($('kzp-padchip'), padWatch);
  padWatch.onChange((p) => { $('kzp-pad').classList.toggle('has-pad', !!p); $('kzp-fs-pad').classList.toggle('has-pad', !!p); });
}

async function exitToLibrary(e) {
  e.preventDefault();
  const dest = (e.currentTarget && e.currentTarget.dataset.dest) || '/library/';
  S.exiting = true;
  try {
    if (S.ci && $('kzp-autosave').checked) await saveSlot(AUTOSAVE_SLOT);
  } catch (err) { console.error(err); }
  emit('exit', { reason: 'user' });
  await teardown();
  location.href = dest;
}

$('kzp-play').addEventListener('click', () => {
  try { localStorage.setItem('kz-autosave', $('kzp-autosave').checked ? '1' : '0'); } catch { /* optional preference */ }
  const b = $('kzp-play'), label = b.querySelector('span');
  b.disabled = true; label.textContent = 'Starting…'; // feedback: the tap was received
  Promise.resolve(startGame()).finally(() => { b.disabled = false; label.textContent = 'Play'; });
});
$('kzp-error-retry').addEventListener('click', () => {
  const eng = S.record && PLATFORMS[S.record.platform] && PLATFORMS[S.record.platform].engine;
  // EmulatorJS keeps global state, so a clean reload is the safest retry for it.
  if (S.record && eng !== 'emulatorjs') startGame(); else location.reload();
});
$('kzp-report').addEventListener('click', async () => {
  const r = S.lastReport; if (!r) return;
  $('kzp-report-text').value = report.reportToText(r);
  $('kzp-report-status').textContent = '';
  const to = await report.reportEmail(), mail = $('kzp-report-mail');
  mail.hidden = !to; if (to) mail.href = report.mailtoLink(to, r);
  $('kzp-report-dialog').showModal();
});
$('kzp-report-copy').addEventListener('click', async () => { $('kzp-report-status').textContent = (await report.copyReport(S.lastReport)) ? 'Copied.' : 'Could not copy. Select the text and copy it by hand.'; });
$('kzp-report-download').addEventListener('click', () => { report.downloadReport(S.lastReport); $('kzp-report-status').textContent = 'Downloaded.'; });
$('kzp-pause').addEventListener('click', () => (S.paused ? window.KZPlayer.resume() : window.KZPlayer.pause()));
$('kzp-resume').addEventListener('click', () => window.KZPlayer.resume());
$('kzp-full').addEventListener('click', toggleFullscreen);
$('kzp-exit').addEventListener('click', exitToLibrary);
$('kzp-keep').addEventListener('click', keepInstalled);
$('kzp-home').addEventListener('click', exitToLibrary);
$('kzp-tc-toggle').addEventListener('click', () => setTcOpen(!tcOpen));
$('kzp-pad').addEventListener('click', () => openSheet());
$('kzp-help').addEventListener('click', () => openSheet('keys'));
$('kzp-fs-pause').addEventListener('click', () => (S.paused ? window.KZPlayer.resume() : window.KZPlayer.pause()));
$('kzp-fs-pad').addEventListener('click', () => openSheet());
$('kzp-fs-keys').addEventListener('click', () => openSheet('keys'));
$('kzp-fs-exit').addEventListener('click', () => setFullscreen(false));
$('kzp-pad-start').addEventListener('click', () => openSheet());
$('kzp-pad-close').addEventListener('click', () => closeSheet());
$('kzp-pad-done').addEventListener('click', () => closeSheet());
document.querySelectorAll('#kzp-pad-dialog .kzp-tab').forEach((b) => {
  b.addEventListener('click', () => setTab(b.dataset.tab));
  b.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const tabs = [...document.querySelectorAll('#kzp-pad-dialog .kzp-tab')].filter((x) => !x.hidden);
    const n = tabs[(tabs.indexOf(b) + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
    setTab(n.dataset.tab); n.focus();
  });
});
// Tap on the dimmed area closes the sheet.
$('kzp-pad-dialog').addEventListener('click', (e) => { if (e.target === e.currentTarget) closeSheet(); });
$('kzp-pad-dialog').addEventListener('close', () => {
  cancelAnimationFrame(liveRaf);
  if (sheetPaused) { sheetPaused = false; window.KZPlayer.resume(); }
});
document.addEventListener('fullscreenchange', () => {
  const d = $('kzp-pad-dialog'); if (d.open) closeSheet();
  if (!document.fullscreenElement && d.parentElement !== document.body) document.body.append(d);
  if (!document.fullscreenElement) unlockOrientation(); // the old code left phones locked to landscape after leaving fullscreen
  syncFs();
});
$('kzp-states').addEventListener('click', async () => {
  const d = $('kzp-states-dialog');
  try { await renderStates(); } catch (e) { $('kzp-states-status').textContent = friendly(e); }
  d.showModal();
});
['kzp-states-dialog', 'kzp-pad-dialog'].forEach((id) => $(id).addEventListener('close', focusGame));
try { $('kzp-autosave').checked = localStorage.getItem('kz-autosave') === '1'; } catch { /* optional preference */ }
init();

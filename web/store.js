// Application state, and everything that talks to a keyboard.
import { useEffect, useLayoutEffect, useRef, useState } from 'htm/preact/standalone';
import { Keyboard, Link, VENDOR_ID, REPORT_ID, FRAME, SLOTS, diffSlot } from '../core/protocol.js';
import { Runtime } from '../core/runtime.js';
import { SimulatedKeyboard, usageOf } from '../core/simulator.js';
import { newProfile, starterProfiles, toSlot, fromSlot, clone, newId, travelOf } from '../core/profile.js';
import { BY_CODE, KEYS, POSITIONS } from '../core/layout.js';
import { readAccent } from './accent.js';

export const S = {
  phase: 'loading', // loading | connect | busy | ready
  kind: null, // program | webhid | demo
  kb: null, identity: null, types: null, settings: null, slot: 0,
  profiles: [], saved: {}, onboard: [null, null, null], images: [null, null, null],
  macros: [], savedMacros: '[]', macrosSent: false, facts: { deeper: false, rawBits: true, pressFirst: null }, recent: [], pollingBefore: null,
  activeId: null, page: 'quick', sel: new Set(), undo: [], redo: [],
  status: null, program: false, maximized: false, explain: null, toast: null, modal: null, busy: '', saving: false, error: '', update: null, accent: readAccent(),
};
const watchers = new Set();
export function touch(patch) { if (patch) Object.assign(S, patch); watchers.forEach(f => f()); }
export function useStore() {
  const [, set] = useState(0);
  // A layout effect runs as part of the first draw, so no change can slip in before it.
  useLayoutEffect(() => { const f = () => set(n => n + 1); watchers.add(f); return () => watchers.delete(f); }, []);
  return S;
}
if (/^(127\.0\.0\.1|(mewtility\.)?localhost)$/.test(location.hostname)) window.mewtilityState = S; // for looking at from the console

// ---------- messages ----------
let toastTimer;
export function toast(text, bad = false) {
  clearTimeout(toastTimer);
  touch({ toast: { text, bad } });
  toastTimer = setTimeout(() => touch({ toast: null }), bad ? 9000 : 4000);
}
export const modal = m => touch({ modal: m });
export const attempt = f => async (...a) => { try { return await f(...a); } catch (e) { console.error(e); toast(e.message, true); return undefined; } };

// ---------- editing ----------
export const active = () => S.profiles.find(p => p.id === S.activeId) ?? S.profiles[0];
export const slotOf = id => S.onboard.indexOf(id);
export const travelMax = p => travelOf(S.types, p);
/** Longest actuation every given key can do. */
export const sharedTravel = ps => Math.min(...(ps.length ? ps : POSITIONS).map(travelMax));
let lastEdit = { tag: null, t: 0 };
/** Change the active profile. Edits with the same tag in quick succession undo as one step. */
/** The browser is slow to notice what a finished page leaves behind: visiting five pages kept 20 MB each time.
 *  Only the app's own window offers `gc`. It takes about 6 ms, so it waits for a quiet moment. */
let clearing;
export function clearUp() {
  if (!globalThis.gc) return;
  clearTimeout(clearing);
  clearing = setTimeout(() => globalThis.gc({ type: 'major', execution: 'async' }), 300);
}
export function edit(fn, tag = null) {
  clearUp();
  const old = active();
  const next = clone(old);
  fn(next);
  const now = performance.now();
  if (!(tag && tag === lastEdit.tag && now - lastEdit.t < 1200)) { S.undo.push(old); if (S.undo.length > 100) S.undo.shift(); }
  lastEdit = { tag, t: now };
  S.redo = [];
  S.profiles = S.profiles.map(p => (p.id === old.id ? next : p));
  touch();
  persist();
}
function step(from, to) {
  const p = S[from].pop();
  if (!p) return;
  const now = S.profiles.find(x => x.id === p.id);
  if (!now) return step(from, to);
  S[to].push(now);
  S.profiles = S.profiles.map(x => (x.id === p.id ? p : x));
  S.activeId = p.id;
  lastEdit.tag = null;
  touch();
  persist();
}
export const undo = () => step('undo', 'redo');
export const redo = () => step('redo', 'undo');
export const isDirty = p => JSON.stringify(p) !== JSON.stringify(S.saved[p.id]) || (slotOf(p.id) >= 0 && macrosDirty());
export const macrosDirty = () => JSON.stringify(S.macros) !== S.savedMacros;
export function setMacros(fn) { const m = clone(S.macros); fn(m); touch({ macros: m }); persist(); }

// ---------- the app window ----------
// Inside mewtility's own window, requests go to the background program through the window.
// In a browser there is no such program, and this page talks to the keyboard itself.
const shell = window.chrome?.webview;
export const NATIVE = !!shell;
export const tellWindow = m => shell.postMessage(m);
const waiting = new Map();
let calls = 0;
export const api = (m, p, b) => new Promise((ok, no) => { waiting.set(++calls, { ok, no }); shell.postMessage(JSON.stringify({ id: calls, m, p, b })); });
if (NATIVE) shell.addEventListener('message', ({ data: m }) => {
  if (m.window) touch({ maximized: m.window.max });
  else if (m.closing) closing();
  else if (m.resting) rest();
  else if (m.lost) touch({ status: { ...S.status, connected: false, lost: true } });
  else if (m.status) onStatus(m.status);
  else if (m.update) touch({ update: m.update });
  else { const w = waiting.get(m.id); waiting.delete(m.id); if ('e' in m) w?.no(new Error(m.e)); else w?.ok(m.r); }
});
/** The window waits for this before it goes, so an edit made a moment ago is not lost. */
async function closing() {
  localStorage.removeItem(VIEW);
  try { if (S.phase === 'ready') await persist(true); } finally { shell.postMessage('bye'); }
}

// A while after the window is minimised, the program closes this page to free its memory. It opens a new
// one when the window comes back. The page agrees only if nothing would be lost by that.
const VIEW = 'mewtility-view';
const working = new Set();
/** Keeps the page alive while a component holds something that is saved nowhere. */
export function useKeep(on) {
  const me = useRef({}).current;
  useEffect(() => { if (on) working.add(me); return () => working.delete(me); }, [on]);
}
async function rest() {
  if (working.size || S.saving || S.status?.lost || S.kind === 'demo' || document.querySelector('dialog[open]')) return;
  if (S.phase === 'ready') {
    clearTimeout(persistTimer);
    try {
      await api('PUT', 'state', snapshot());
      localStorage.setItem(VIEW, JSON.stringify({ page: S.page, settingsTab: S.settingsTab, activeId: S.activeId, sel: [...S.sel], undo: S.undo, redo: S.redo }));
    } catch { return; } // stay, with everything still on screen
  } else if (S.phase !== 'connect') return;
  tellWindow('rest');
}
/** Puts a page that was closed by `rest` back as it was. */
function resume() {
  const v = JSON.parse(localStorage.getItem(VIEW) ?? 'null');
  localStorage.removeItem(VIEW);
  if (!v) return;
  Object.assign(S, { page: v.page, settingsTab: v.settingsTab, sel: new Set(v.sel), undo: v.undo, redo: v.redo });
  // Another program may have switched the keyboard to another profile in the meantime.
  if (S.profiles.some(p => p.id === v.activeId) && [-1, S.slot].includes(slotOf(v.activeId))) S.activeId = v.activeId;
}

// ---------- updates ----------
// The window asks GitHub at most once a day (native/src/update.rs). The page only shows what it finds.
export const update = attempt(async (what, more) => {
  const { updated, ...u } = await api('POST', 'update', { do: what, ...more });
  touch({ update: u });
  if (updated) toast(`mewtility was updated to ${VERSION}`);
});
export const updateWaits = () => ['found', 'ready'].includes(S.update?.phase);

// ---------- storage ----------
const LOCAL = 'mewtility';
const snapshot = () => ({
  version: 1, profiles: S.profiles, saved: S.saved, onboard: S.onboard, images: S.images, macros: S.macros, savedMacros: S.savedMacros, macrosSent: S.macrosSent,
  facts: S.facts, recent: S.recent, pollingBefore: S.pollingBefore, activeId: S.activeId,
});
let persistTimer;
export function persist(now = false) {
  clearTimeout(persistTimer);
  if (S.kind === 'demo' || !S.profiles.length) return undefined;
  const run = attempt(async () => { if (S.program) await api('PUT', 'state', snapshot()); else localStorage.setItem(LOCAL, JSON.stringify(snapshot())); });
  if (now) return run();
  persistTimer = setTimeout(run, 500);
  return undefined;
}
async function load() {
  const raw = S.program ? await api('GET', 'state') : JSON.parse(localStorage.getItem(LOCAL) ?? 'null');
  if (raw?.version === 1 && raw.profiles?.length) for (const k of Object.keys(snapshot())) if (raw[k] !== undefined && k !== 'version') S[k] = raw[k];
  return !!raw;
}

// ---------- connecting ----------
export async function boot() {
  S.program = NATIVE;
  // Changes are reported as they happen, but a page that was opened again has to ask for the present state.
  // A report that came in meanwhile is newer than this answer.
  if (NATIVE) await api('GET', 'status').then(({ autostart, version, ...s }) => { if (!S.status) onStatus(s); }, e => touch({ error: e.message }));
  if (NATIVE) { update('look'); setInterval(() => update('look'), 3600000); }
  if (new URLSearchParams(location.search).has('demo')) return enterDemo();
  if (!S.program && navigator.hid) {
    const d = (await navigator.hid.getDevices()).find(isConfig);
    if (d) return connectHid(d);
  }
  if (S.phase === 'loading') touch({ phase: 'connect' });
  return undefined;
}
let preparing = false;
export async function onStatus(status) {
  const before = S.status;
  touch({ status });
  if (S.kind === 'demo') return;
  if (status.connected && !before?.connected && !preparing) return start('program', remote(), status.identity);
  if (S.kind === 'program' && !status.connected && before?.connected && !preparing) touch({ phase: 'connect', kb: null });
  // The program in front, or the keyboard itself, switched the profile.
  if (S.phase === 'ready' && S.kind === 'program' && status.slot !== null && status.slot !== S.slot && !S.saving) {
    S.slot = status.slot;
    if (S.onboard[S.slot]) S.activeId = S.onboard[S.slot];
    touch();
  }
}
/** Same methods as Keyboard, carried out by the background program. */
function remote() {
  const own = { pressFirst: S.facts.pressFirst !== false, remote: true };
  return new Proxy(own, {
    get: (t, k) => (k in t || typeof k !== 'string' || k === 'then' ? t[k] : (...args) => api('POST', 'call', { method: k, args, pressFirst: t.pressFirst })),
  });
}
const isConfig = d => d.vendorId === VENDOR_ID && d.collections.some(c => c.usagePage === 0xff00 || c.usagePage === 0xff60);
export const askForKeyboard = attempt(async () => {
  const picked = await navigator.hid.requestDevice({ filters: [{ vendorId: VENDOR_ID, usagePage: 0xff00 }, { vendorId: VENDOR_ID, usagePage: 0xff60 }] });
  const d = picked.find(isConfig);
  if (d) await connectHid(d);
});
async function connectHid(d) {
  if (!d.opened) await d.open();
  const kb = new Keyboard(new Link({
    onReport: f => d.addEventListener('inputreport', e => { if (e.reportId === REPORT_ID && e.data.byteLength >= FRAME) f(new Uint8Array(e.data.buffer, e.data.byteOffset, FRAME)); }),
    onClose: f => navigator.hid.addEventListener('disconnect', e => { if (e.device === d) f(); }),
    send: p => d.sendReport(REPORT_ID, p), close: () => d.close(),
  }));
  kb.link.onclose = () => { local?.stop(); touch({ phase: 'connect', kb: null }); };
  navigator.hid.addEventListener('connect', e => { if (isConfig(e.device) && !S.kb) connectHid(e.device); }, { once: true });
  await start('webhid', kb, await kb.identify());
}

/** Pretend keyboard inside the page. The computer's own keys act as fingers on it. */
export async function enterDemo() {
  const sim = new SimulatedKeyboard();
  const kb = new Keyboard(new Link(sim));
  const [a, b, c] = starterProfiles();
  a.lighting.colors = Object.fromEntries(KEYS.map(k => [k.pos, demoColor(k)]));
  Object.assign(S, { kind: 'demo', profiles: [a, b, c], saved: {}, onboard: [a.id, b.id, null], images: [null, null, null], macros: [], savedMacros: '[]', activeId: a.id, undo: [], redo: [] });
  const identity = await kb.identify();
  for (const [i, p] of [a, b].entries()) { await kb.writeSlot(i, toSlot(p, null)); S.saved[p.id] = clone(p); }
  S.saved[c.id] = clone(c);
  await kb.setSlot(0);
  const goal = new Map();
  const aim = (e, mm) => { const k = BY_CODE.get(e.code); if (k) goal.set(k.pos, mm); };
  addEventListener('keydown', e => aim(e, 3));
  addEventListener('keyup', e => aim(e, 0));
  addEventListener('blur', () => goal.forEach((_, k) => goal.set(k, 0)));
  setInterval(() => {
    for (const [p, mm] of goal) {
      const now = sim.depth.get(p) / 100;
      const next = now + Math.max(-0.45, Math.min(0.45, mm - now));
      sim.press(p, next);
      if (next === 0 && mm === 0) goal.delete(p);
    }
  }, 12);
  S.sim = sim;
  await start('demo', kb, identity);
}
const demoColor = k => (/^Key/.test(k.code) || /^Arrow/.test(k.code) ? '#d1006f' : /^Digit|Minus|Equal|Backspace|Insert|Delete|Page/.test(k.code) ? '#bf00d1' : '#0045d1');
export const leaveDemo = () => { location.href = location.pathname; };

async function start(kind, kb, identity) {
  preparing = true;
  try {
    touch({ phase: 'busy', busy: 'Reading your keyboard', kind, kb, identity, error: '' });
    if (kind !== 'demo') await load();
    kb.pressFirst = S.facts.pressFirst !== false;
    S.types = await kb.getTypes();
    S.settings = await kb.getSettings();
    S.slot = await kb.getSlot();
    if (kind !== 'demo') {
      if (!identity.supported) { touch({ phase: 'unsupported' }); return; }
      const backup = await ensureBackup(kind, kb, identity);
      await adopt(kb, backup);
    }
    S.activeId = S.onboard[S.slot] ?? S.activeId ?? S.profiles[0].id;
    if (kind === 'program') resume();
    touch({ phase: 'ready' });
    if (kind !== 'demo') await persist(true);
    if (kind === 'webhid') await runLocal();
  } catch (e) {
    console.error(e);
    touch({ phase: 'connect', error: e.message, kb: null });
  } finally { preparing = false; }
}
const BACKUPS = 'mewtility-backups';
export const localBackups = () => JSON.parse(localStorage.getItem(BACKUPS) ?? '[]');
/** Nothing is ever written before the keyboard's own settings have been saved once. */
async function ensureBackup(kind, kb, identity) {
  const have = kind === 'program' ? (await api('GET', 'backups')).some(n => n.startsWith(identity.id)) : localBackups().some(b => b.identity.id === identity.id);
  if (have) return null;
  touch({ busy: 'Saving a backup of your keyboard before anything else' });
  return makeBackup();
}
export async function makeBackup() {
  const b = { ...(await S.kb.backup()), made: new Date().toISOString() };
  if (S.kind === 'program') await api('POST', 'backups', b);
  else if (S.kind === 'webhid') localStorage.setItem(BACKUPS, JSON.stringify([b, ...localBackups()].slice(0, 5)));
  return b;
}
/** Bring in what the keyboard holds, without losing drafts that still match it. */
async function adopt(kb, backup) {
  if (!S.profiles.length) S.profiles = starterProfiles();
  for (const p of S.profiles) S.saved[p.id] ??= clone(p);
  for (let i = 0; i < SLOTS; i++) {
    const image = backup?.slots[i] ?? (i === S.slot ? await kb.readSlot() : null);
    if (!image) continue;
    const known = S.images[i] && S.onboard[i] && diffSlot(image, S.images[i]).count === 0;
    S.images[i] = image;
    if (!known) await importSlot(kb, i, image);
  }
}
async function importSlot(kb, i, image, name) {
  const old = S.profiles.find(p => p.id === S.onboard[i]);
  const p = fromSlot(image, old ?? newProfile(name || (await kb.getName(i).catch(() => '')) || `Profile ${i + 1}`, { color: ['#0000ff', '#ff2b4e', '#00ff87'][i] }));
  if (!old) p.id = newId();
  S.profiles = old ? S.profiles.map(x => (x.id === p.id ? p : x)) : [...S.profiles.slice(0, i), p, ...S.profiles.slice(i)];
  S.onboard[i] = p.id;
  S.saved[p.id] = clone(p);
  if (old) toast(`"${p.name}" was changed outside mewtility, so I loaded it from the keyboard.`);
}

// ---------- lighting while this page talks to the keyboard directly ----------
let local;
async function runLocal() {
  if (S.kind !== 'webhid') return;
  local ??= new Runtime(S.kb);
  local.kb = S.kb;
  await local.set(S.saved[S.onboard[S.slot]] ?? null, S.types, S.facts);
}

// ---------- actions ----------
export const activate = attempt(async id => {
  const i = slotOf(id);
  touch({ activeId: id, sel: new Set() });
  if (i >= 0 && i !== S.slot && S.kb) {
    S.slot = i;
    await S.kb.setSlot(i);
    if (S.kind !== 'demo' && !S.images[i]) { S.images[i] = await S.kb.readSlot(); await importSlot(S.kb, i, S.images[i]); }
    await runLocal();
  }
  persist();
});
export const save = attempt(async () => {
  const p = active();
  const i = slotOf(p.id);
  if (S.saving) return;
  touch({ saving: true });
  try {
    let n = 0;
    if (i >= 0) {
      if (macrosDirty()) {
        if (!S.macrosSent && S.kind !== 'demo' && !(await confirmMacros())) return;
        await S.kb.setMacros(S.macros);
        S.savedMacros = JSON.stringify(S.macros);
        S.macrosSent = true;
        n++;
      }
      n += await write(i, p);
      await tachyon(p);
    }
    S.saved = { ...S.saved, [p.id]: clone(p) };
    await persist(true);
    await runLocal();
    toast(i < 0 ? 'Saved on this PC' : n ? `Saved to keyboard (${n} ${n === 1 ? 'change' : 'changes'})` : 'Saved');
  } finally { touch({ saving: false }); }
});
async function write(i, p) {
  const want = toSlot(p, S.types, S.facts);
  const n = await S.kb.writeSlot(i, want);
  S.images[i] = { types: S.types, ...want };
  S.slot = i;
  return n;
}
const confirmMacros = () => new Promise(done => modal({
  title: 'Replace the macros on your keyboard?',
  body: 'The keyboard cannot send its macros back, so they are not in your backup. Saving replaces any macros you made with the keyboard\'s original software.',
  yes: 'Replace macros', onYes: () => done(true), onNo: () => done(false),
}));
/** Tachyon Mode needs the fastest polling rate. Remember the old one and bring it back afterwards. */
async function tachyon(p) {
  if (p.tachyon && S.settings.polling !== 8000) { S.pollingBefore = S.settings.polling; await setPolling(8000); }
  else if (!p.tachyon && S.pollingBefore) { const hz = S.pollingBefore; S.pollingBefore = null; await setPolling(hz); }
}
export async function setPolling(hz) {
  preparing = true; // the keyboard drops off USB for a moment; that is not a disconnect
  try {
    await S.kb.setPolling(hz);
    S.settings = { ...S.settings, polling: hz };
    if (S.kind !== 'demo') await new Promise(r => setTimeout(r, 2500));
    if (S.kind === 'program') {
      for (let t = 0; t < 12 && !(await api('GET', 'status')).connected; t++) await new Promise(r => setTimeout(r, 500));
      S.settings = await S.kb.getSettings();
    }
    touch();
  } finally { preparing = false; }
}
const SETTING = { mac: 0x11, sleep: 0x13, winLock: 0x15, debounce: 0x18, autoCalibrate: 0x19 };
export const setSetting = attempt(async (key, value) => {
  await S.kb.setSetting(SETTING[key], +value);
  S.settings = await S.kb.getSettings();
  touch();
  if (S.settings[key] !== value) throw new Error('The keyboard did not accept that setting');
});

export const placeOnboard = attempt(async (id, i) => {
  const p = S.profiles.find(x => x.id === id);
  const from = slotOf(id);
  if (!p || from === i) return;
  const other = S.onboard[i];
  touch({ saving: true, busy: '' });
  try {
    if (from >= 0) {
      const q = S.profiles.find(x => x.id === other);
      if (q) { await write(from, q); S.saved[q.id] = clone(q); S.onboard[from] = other; } else { S.onboard[from] = null; S.images[from] = null; }
    }
    await write(i, p);
    S.saved[id] = clone(p);
    S.onboard = S.onboard.map((x, n) => (n === i ? id : x));
    S.activeId = id;
    await persist(true);
    await runLocal();
    toast(`"${p.name}" is now profile ${i + 1} on the keyboard`);
  } finally { touch({ saving: false }); }
});
export function addProfile(p, name) {
  const q = { ...clone(p), id: newId(), name: name ?? p.name };
  S.profiles = [...S.profiles, q];
  S.saved = { ...S.saved, [q.id]: clone(q) };
  touch();
  persist();
  return q;
}
export function patchProfile(id, patch) {
  // Name, icon and links live on the PC only, so they are saved straight away.
  S.profiles = S.profiles.map(p => (p.id === id ? { ...p, ...patch } : p));
  if (S.saved[id]) S.saved = { ...S.saved, [id]: { ...S.saved[id], ...clone(patch) } };
  S.undo = S.undo.map(p => (p.id === id ? { ...p, ...patch } : p));
  S.redo = S.redo.map(p => (p.id === id ? { ...p, ...patch } : p));
  touch();
  persist();
}
export function removeProfile(id) {
  if (slotOf(id) >= 0) return toast('This profile is on the keyboard. Put another one in its place first.', true);
  S.profiles = S.profiles.filter(p => p.id !== id);
  delete S.saved[id];
  if (S.activeId === id) S.activeId = S.onboard[S.slot] ?? S.profiles[0]?.id;
  touch();
  return persist();
}
export const restoreBackup = attempt(async b => {
  if (b?.format !== 'mewtility-backup' || b.identity?.id !== S.identity.id || b.slots?.length !== SLOTS) throw new Error('That backup is not from this keyboard');
  touch({ phase: 'busy', busy: 'Restoring the backup' });
  try {
    for (let i = 0; i < SLOTS; i++) {
      await S.kb.writeSlot(i, b.slots[i]);
      S.images[i] = b.slots[i];
      S.onboard[i] = null;
      await importSlot(S.kb, i, b.slots[i], `Restored ${i + 1}`);
    }
    for (const [key, sub] of Object.entries(SETTING)) if (b.settings && b.settings[key] !== S.settings[key]) await S.kb.setSetting(sub, +b.settings[key]);
    await S.kb.setSlot(b.active);
    S.slot = b.active;
    S.activeId = S.onboard[b.active];
    if (b.settings && b.settings.polling !== S.settings.polling) await setPolling(b.settings.polling);
    S.settings = await S.kb.getSettings();
    await persist(true);
    toast('Backup restored. Your previous profiles are still in My Profiles.');
  } finally { touch({ phase: 'ready' }); }
});
/** Hardware checks and live travel need the PC features out of the way for a moment. */
export async function hold(on) {
  if (S.kind === 'program') await api('POST', 'hold', { on });
  else if (on) await local?.stop();
  else await runLocal();
}
export function setFacts(patch) {
  S.facts = { ...S.facts, ...patch };
  if (S.kb) S.kb.pressFirst = S.facts.pressFirst !== false;
  touch();
  return persist(true);
}

/** Live depth of up to nine keys while a component is on screen. */
export function useTravel(positions, on = true) {
  const [travel, set] = useState({});
  const key = positions.slice(0, 9).join();
  useEffect(() => {
    if (!on || !key || !S.kb) return undefined;
    let live = true;
    const ps = key.split(',').map(Number);
    (async () => {
      while (live) {
        const t = await S.kb.travel(ps).catch(() => null);
        if (!live) break;
        if (t) set(t);
        await new Promise(r => (document.hidden || !document.hasFocus() ? setTimeout(r, 300) : requestAnimationFrame(r)));
      }
    })();
    return () => { live = false; };
  }, [key, on, S.kb]);
  return travel;
}
export async function download(name, data) {
  if (NATIVE) {
    // Windows' own save dialog. Cancelling it is not an error.
    const file = await showSaveFilePicker({ suggestedName: name, types: [{ description: 'mewtility profile', accept: { 'application/json': ['.json'] } }] }).catch(() => null);
    if (!file) return;
    const w = await file.createWritable();
    await w.write(JSON.stringify(data, null, 2));
    await w.close();
    toast(`${name} saved`);
    return;
  }
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export const pickFile = () => new Promise((resolve, reject) => {
  const input = Object.assign(document.createElement('input'), { type: 'file', accept: '.json,application/json' });
  input.onchange = () => input.files[0].text().then(resolve, reject);
  input.click();
});
export { usageOf };

// Gamepad, My Profiles, Settings and Help.
import { html, useEffect, useRef, useState } from 'htm/preact/standalone';
import { S, activate, active, addProfile, api, attempt, download, edit, hold, localBackups, makeBackup, modal, onStatus, patchProfile, pickFile, placeOnboard, removeProfile, restoreBackup, setFacts, setPolling, setSetting, slotOf, toast, touch, travelMax, update, updateWaits, NATIVE, useKeep, useStore, useTravel } from './store.js';
import { DOWNLOAD, LOGO, REPO } from './brand.js';
import { ACCENTS, keepAccent } from './accent.js';
import { SUPPORTED } from '../core/models.js';
import { Badge, Board, Button, Help, Icon, Menu, Note, Panel, Param, PROFILE_ICONS, Row, Select, Tabs, Toggle } from './ui.js';
import { AllTopics, Explain } from './explain.js';
import { AXES, PAD_INPUTS, padReport, response } from '../core/gamepad.js';
import { newProfile, readProfile, needsProgram } from '../core/profile.js';
import { checkRapidOrder, checkDeeperMode } from '../core/check.js';
import { BY_POS, pos } from '../core/layout.js';
import { POLLING } from '../core/protocol.js';

const label = p => BY_POS.get(p).label;

// ---------- gamepad ----------
const PAD_COLOR = { A: '#3fae49', B: '#d63a3a', X: '#2f6fd6', Y: '#d9a21b' };
const TURN = { Up: 0, '↑': 0, Right: 90, '→': 90, Down: 180, '↓': 180, Left: 270, '←': 270 };
/** Our own drawings: a lit arm for the D-pad, a lit edge for a stick, plain shapes for the rest. */
function PadIcon({ n }) {
  if (PAD_COLOR[n]) return html`<span class="pad face" style=${`--b:${PAD_COLOR[n]}`}>${n}</span>`;
  const stick = /^[LR]S/.test(n) ? n[0] : /^[LR]3$/.test(n) ? n[0] : null;
  if (TURN[n] !== undefined) return html`<svg class="padicon" viewBox="0 0 28 28"><path d="M10 3h8v7h7v8h-7v7h-8v-7H3v-8h7z" fill="#8a939b" /><path d="M10 3h8v8l-4 3-4-3z" fill="var(--ink)" transform=${`rotate(${TURN[n]} 14 14)`} /></svg>`;
  if (stick) return html`<svg class="padicon" viewBox="0 0 28 28"><circle cx="14" cy="14" r="9" fill="#8a939b" /><text x="14" y="18" text-anchor="middle" font-size="11" font-weight="800" fill="#1c1f22">${stick}</text>${n[1] === '3' ? html`<circle cx="14" cy="14" r="11.500" fill="none" stroke="var(--ink)" stroke-width="2.400" />` : html`<path d="M6.500 5.200a11.500 11.500 0 0 1 15 0" fill="none" stroke="var(--ink)" stroke-width="2.600" stroke-linecap="round" transform=${`rotate(${TURN[n[2]]} 14 14)`} />`}</svg>`;
  const shape = { Start: 'M7 9h14M7 14h14M7 19h14', Back: 'M6 8h10v8H6zM12 16v4h10v-8h-6', Guide: 'M14 5a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM9 9l10 10M19 9 9 19' }[n];
  return shape ? html`<svg class="padicon" viewBox="0 0 28 28"><path d=${shape} fill="none" stroke="#c9d0d6" stroke-width="2.200" stroke-linecap="round" stroke-linejoin="round" /></svg>` : html`<span class="pad">${n}</span>`;
}
const PAD_NAME = { Up: 'D-pad up', Down: 'D-pad down', Left: 'D-pad left', Right: 'D-pad right', 'LS↑': 'Left stick up', 'LS↓': 'Left stick down', 'LS←': 'Left stick left', 'LS→': 'Left stick right', 'RS↑': 'Right stick up', 'RS↓': 'Right stick down', 'RS←': 'Right stick left', 'RS→': 'Right stick right', L3: 'Left stick click', R3: 'Right stick click', LB: 'Left bumper', RB: 'Right bumper', LT: 'Left trigger', RT: 'Right trigger' };
const WASD = { [pos('KeyW')]: 'LS↑', [pos('KeyS')]: 'LS↓', [pos('KeyA')]: 'LS←', [pos('KeyD')]: 'LS→' };
export function Gamepad() {
  useStore();
  const [tab, setTab] = useState('setup');
  const g = active().gamepad;
  const set = (patch, tag) => edit(p => Object.assign(p.gamepad, patch), tag && 'pad-' + tag);
  const bind = (keys, n) => edit(p => keys.forEach(k => { if (n) p.gamepad.bind[k] = n; else delete p.gamepad.bind[k]; }));
  const driver = S.kind === 'program' ? S.status?.padDriver : null;
  return html`<${Board} unit=${46} onDropKey=${(k, d) => d.pad && bind([k], d.pad)} onClear=${k => bind([k], null)} face=${k => (g.bind[k] ? { on: true, note: g.bind[k] } : {})} />
    <div class="head"><h2>Gamepad <${Help}>Your keys work like the sticks, triggers and buttons of a controller.<//></h2><${Tabs} value=${tab} options=${[['setup', 'Setup & Remap'], ['config', 'Configuration'], ['test', 'Gamepad Tester']]} onChange=${setTab} /></div>
    ${tab === 'setup' && html`<div class="cols pad"><${Panel} title="Enable Gamepad" right=${html`<${Toggle} label="Enable Gamepad" on=${g.on} onChange=${v => set({ on: v })} />`}><p>Games see an Xbox controller. Its sticks and triggers follow how deep you press.</p><h4>Controller type</h4><${Select} label="Controller type" value="xbox" options=${[['xbox', 'Xbox Controller']]} onChange=${() => {}} />
        ${driver === false ? html`<${Note} warn>This needs the free ViGEmBus driver, which is not installed on this PC. Open Settings, then Background Service, to see how to get it.<//>` : S.kind !== 'program' ? html`<${Note}>The gamepad runs in the mewtility app, so it needs the app and a real keyboard.<//>` : html`<${Note}>The controller appears after you save this profile.<//>`}<//>
      <${Panel} title="Controller Mapping"><p>Drag a button onto a key, or select keys and click a button. Right-click a key to remove its button.</p><div class="padlist">${PAD_INPUTS.map(n => html`<button type="button" title=${PAD_NAME[n] ?? n} aria-label=${PAD_NAME[n] ?? n} draggable="true" onDragStart=${e => e.dataTransfer.setData('text/plain', JSON.stringify({ pad: n }))} onClick=${() => { if (S.sel.size) { bind([...S.sel], n); touch({ sel: new Set() }); } else toast('Select a key on the keyboard first, or drag this onto one.', true); }}><${PadIcon} n=${n} /></button>`)}</div>
        <div class="actions"><${Button} kind="small" onClick=${() => edit(p => Object.assign(p.gamepad.bind, WASD))}>Use WASD as left stick<//><${Button} kind="small" disabled=${!Object.keys(g.bind).length} onClick=${() => set({ bind: {} })}>Remove all<//></div>
        <${Row} label="Enable keyboard keys" explain=${html`<${Explain} id="typing" />`}><${Toggle} label="Enable keyboard keys" on=${g.keyboardKeys} onChange=${v => set({ keyboardKeys: v })} /><//><p>${g.keyboardKeys ? 'Mapped keys type and control the gamepad at the same time.' : 'Mapped keys only control the gamepad. This changes the keyboard itself, so it stays that way until you save again.'}</p>
        <${Row} label="Mapping override" help="A mapped key never types, even when keyboard keys are on."><${Toggle} label="Mapping override" on=${g.override} onChange=${v => set({ override: v })} /><//><//></div>`}
    ${tab === 'config' && html`<div class="cols two"><${Curve} g=${g} set=${set} /><${Panel} title="Analog range" explain=${html`<${Explain} id="range" />`}><${Param} label="Starts at" min="0" max="2" step="0.05" value=${g.start} shown=${g.start.toFixed(2)} unit="mm" onChange=${v => set({ start: Math.min(v, g.full - 0.3) }, 'start')} /><${Param} label="Full at" min="0.5" max=${travelMax(pos('KeyW'))} step="0.05" value=${Math.min(g.full, travelMax(pos('KeyW')))} shown=${g.full.toFixed(2)} unit="mm" onChange=${v => set({ full: Math.max(v, g.start + 0.3) }, 'full')} />
        <${Row} label="Square stick" explain=${html`<${Explain} id="square" />`}><${Toggle} label="Square stick" on=${g.square} onChange=${v => set({ square: v })} /><//><${Row} label="Deeper direction wins" explain=${html`<${Explain} id="deeper" />`}><${Toggle} label="Deeper direction wins" on=${g.snappy} onChange=${v => set({ snappy: v })} /><//><//></div>`}
    ${tab === 'test' && html`<${Tester} g=${g} />`}`;
}
function Curve({ g, set }) {
  const [at, setAt] = useState(null);
  const ref = useRef();
  const move = e => {
    if (at === null || !e.buttons) return;
    const r = ref.current.getBoundingClientRect();
    const c = v => Math.min(1, Math.max(0, v));
    const x = c((e.clientX - r.left - 10) / (r.width - 20)), y = 1 - c((e.clientY - r.top - 10) / (r.height - 20));
    const n = g.curve.map(p => [...p]);
    n[at] = [at === 0 ? 0 : at === n.length - 1 ? 1 : Math.min(n[at + 1][0] - 0.02, Math.max(n[at - 1][0] + 0.02, x)), y];
    set({ curve: n }, 'curve');
  };
  const add = e => {
    if (g.curve.length >= 8 || e.target.tagName === 'circle') return;
    const r = ref.current.getBoundingClientRect();
    const x = (e.clientX - r.left - 10) / (r.width - 20);
    if (x > 0.02 && x < 0.98 && !g.curve.some(p => Math.abs(p[0] - x) < 0.03)) set({ curve: [...g.curve, [x, 1 - (e.clientY - r.top - 10) / (r.height - 20)]].map(p => p.map(v => Math.min(1, Math.max(0, v)))).sort((a, b) => a[0] - b[0]) });
  };
  const pts = g.curve.map(([x, y]) => [10 + x * 280, 10 + (1 - y) * 200]);
  return html`<${Panel} title="Analog curve" explain=${html`<${Explain} id="curve" />`} right=${html`<${Button} kind="small" onClick=${() => set({ curve: [[0, 0], [1, 1]] })}>Reset<//>`}><p>How far you press against how strongly the stick moves. Double-click to add a point, right-click to remove one.</p>
    <svg class="curve" viewBox="0 0 300 220" ref=${ref} onDblClick=${add} onPointerMove=${move} onPointerUp=${() => setAt(null)}>${[0, 1, 2, 3, 4].map(i => html`<path d=${`M10 ${10 + i * 50}H290M${10 + i * 70} 10V210`} stroke="#ffffff14" />`)}<polyline points=${pts.map(p => p.join()).join(' ')} fill="none" stroke="var(--ink)" stroke-width="2.500" />
      ${pts.map(([x, y], i) => html`<circle cx=${x} cy=${y} r="7" tabindex="0" role="slider" aria-label=${`Point ${i + 1}`} aria-valuetext=${`${Math.round(g.curve[i][0] * 100)}% pressed gives ${Math.round(g.curve[i][1] * 100)}%`} fill="#222426" stroke="var(--ink)" stroke-width="2.500" onPointerDown=${e => { setAt(i); ref.current.setPointerCapture(e.pointerId); }} onKeyDown=${e => { const d = { ArrowUp: 0.02, ArrowDown: -0.02 }[e.key]; if (d) { e.preventDefault(); set({ curve: g.curve.map((p, j) => (j === i ? [p[0], Math.min(1, Math.max(0, p[1] + d))] : p)) }, 'curve'); } }} onContextMenu=${e => { e.preventDefault(); if (i && i < g.curve.length - 1) set({ curve: g.curve.filter((_, j) => j !== i) }); }} />`)}</svg><//>`;
}
function Tester({ g }) {
  const keys = Object.keys(g.bind).map(Number);
  const t = useTravel(keys);
  const r = padReport(g, t);
  const stick = (x, y, n) => html`<div><svg viewBox="-55 -55 110 110" width="150"><circle r="50" fill="#16181a" stroke="#4a4e51" /><path d="M-50 0H50M0-50V50" stroke="#ffffff14" /><circle cx=${x / 32767 * 50} cy=${-y / 32767 * 50} r="8" fill="var(--ink)" /></svg><small>${n}</small></div>`;
  const on = keys.filter(k => t[k] && (AXES.includes(g.bind[k]) ? response(g, t[k].mm) > 0 : t[k].pressed)).map(k => g.bind[k]);
  return html`<${Panel} title="Gamepad Tester"><p>${keys.length ? 'Press the keys you mapped. This shows what a game would receive.' : 'Map some keys on the Setup & Remap tab first.'}${keys.length > 9 ? ' Showing the first nine mapped keys.' : ''}</p><div class="tester">${stick(r.lx, r.ly, 'Left stick')}${stick(r.rx, r.ry, 'Right stick')}<div class="triggers">${[['LT', r.lt], ['RT', r.rt]].map(([n, v]) => html`<span><i style=${`height:${v / 2.55}%`} /></span><small>${n}</small>`)}</div><div class="padlist">${PAD_INPUTS.map(n => html`<span class=${on.includes(n) ? 'lit' : ''}><${PadIcon} n=${n} /></span>`)}</div></div><//>`;
}

// ---------- profiles ----------
const exportProfile = p => download(`${p.name.replace(/[^\w -]/g, '') || 'profile'}.json`, { format: 'mewtility-profile', version: 1, profile: p });
export const importProfile = attempt(async () => { const p = readProfile(await pickFile()); addProfile({ ...p, links: [] }); toast(`Imported "${p.name}"`); });
const place = (id, i) => {
  if (slotOf(id) === i) return;
  const p = S.profiles.find(x => x.id === id), old = S.profiles.find(x => x.id === S.onboard[i]);
  modal({ title: `Put "${p.name}" on the keyboard?`, body: `This writes it to profile ${i + 1} on your keyboard now.${old ? (slotOf(id) >= 0 ? ` "${old.name}" takes its old place.` : ` "${old.name}" stays on this PC.`) : ''}`, yes: 'Write to keyboard', onYes: () => placeOnboard(id, i) });
};
const editProfile = p => {
  const pick = { icon: p.icon, color: p.color };
  modal({ title: 'Edit profile', yes: 'Save', body: html`<${ProfileForm} p=${p} pick=${pick} />`, onYes: f => patchProfile(p.id, { name: String(f.get('name')).trim() || p.name, ...pick }) });
};
function ProfileForm({ p, pick }) {
  const [, again] = useState(0);
  const set = x => { Object.assign(pick, x); again(n => n + 1); };
  return html`<label class="text">Name<input name="name" maxlength="40" value=${p.name} /></label><h4>Icon</h4><div class="chips">${PROFILE_ICONS.map(i => html`<button type="button" aria-label=${i} aria-pressed=${pick.icon === i} onClick=${() => set({ icon: i })}><${Icon} n=${i} /></button>`)}</div><${Row} label="Colour"><input type="color" aria-label="Colour" value=${pick.color} onInput=${e => set({ color: e.target.value })} /><//>`;
}
const linkProfile = p => modal({
  title: `Link "${p.name}" to a program`, yes: 'Save',
  body: html`<p>The keyboard switches to this profile while the program is in front. Enter program file names, separated by commas.${S.status?.app ? ` In front right now: ${S.status.app}.` : ''}</p><label class="text">Programs<input name="links" placeholder="cs2.exe, valorant.exe" value=${p.links.join(', ')} /></label>${slotOf(p.id) < 0 && html`<${Note} warn>Only profiles on the keyboard can switch by themselves. Put this one on the keyboard too.<//>`}`,
  onYes: f => { const links = [...new Set(String(f.get('links')).toLowerCase().split(',').map(s => s.trim().replace(/^.*[\\/]/, '')).filter(Boolean).map(s => (s.endsWith('.exe') ? s : s + '.exe')))].slice(0, 10); patchProfile(p.id, { links }); },
});
function Card({ p, slot }) {
  const on = p.id === S.activeId;
  return html`<div class=${'card ' + (on ? 'on' : '')} draggable="true" onDragStart=${e => e.dataTransfer.setData('text/plain', JSON.stringify({ profile: p.id }))}>${slot !== undefined && html`<small class="no">${slot + 1}</small>`}<button type="button" class="open" aria-pressed=${on} onClick=${() => activate(p.id)}><${Badge} p=${p} /><b>${p.name}</b>${p.links.length > 0 && html`<span class="pill"><${Icon} n="link" s="13" /> ${p.links.length}</span>`}</button>
    <${Menu} label=${`More for ${p.name}`} items=${[{ name: 'Edit name and icon', run: () => editProfile(p) }, { name: 'Link to a program', run: () => linkProfile(p) }, { name: 'Duplicate', run: () => addProfile({ ...p, links: [] }, `${p.name} copy`.slice(0, 40)) }, { name: 'Export', run: () => exportProfile(p) }, ...[0, 1, 2].filter(i => i !== slot).map(i => ({ name: `Put in keyboard slot ${i + 1}`, run: () => place(p.id, i) })), slot === undefined && S.profiles.length > 1 && { name: 'Delete', bad: true, run: () => modal({ title: `Delete "${p.name}"?`, body: 'This removes it from this PC. Export it first if you may want it back.', yes: 'Delete', bad: true, onYes: () => removeProfile(p.id) }) }]} /></div>`;
}
const dropZone = f => ({ onDragOver: e => e.preventDefault(), onDrop: e => { e.preventDefault(); try { const d = JSON.parse(e.dataTransfer.getData('text/plain')); if (d.profile) f(d.profile); } catch { /* something else */ } } });
export function Profiles() {
  useStore();
  const get = id => S.profiles.find(p => p.id === id);
  const linked = S.profiles.filter(p => p.links.length);
  const rest = S.profiles.filter(p => slotOf(p.id) < 0);
  return html`<div class="head top"><h2>My Profiles</h2><div class="selbar"><${Button} kind="small" icon="import" onClick=${importProfile}>Import Profile<//><${Button} kind="small" icon="plus" onClick=${() => activate(addProfile(newProfile(`Profile ${S.profiles.length + 1}`)).id)}>New Profile<//></div></div>
    <section class="box"><h3>Onboard profiles <${Help}>These are stored on the keyboard and work on any computer.<//> <span class="pill">${S.onboard.filter(Boolean).length} / 3</span></h3><p>Drag a profile here to put it on the keyboard. Drag one onto another to swap them.</p><div class="cards">${[0, 1, 2].map(i => { const p = get(S.onboard[i]); return html`<div class="slotbox" ...${dropZone(id => place(id, i))}>${p ? html`<${Card} p=${p} slot=${i} />` : html`<div class="dropbox">Drag & drop a profile here</div>`}</div>`; })}</div></section>
    <section class="box"><h3>Linked with an application <span class="pill">${linked.length} / 10</span></h3><p>The keyboard switches to a linked profile while its program is in front.</p>${linked.length ? html`<ul class="links">${linked.map(p => html`<li><${Badge} p=${p} s="30" /><b>${p.name}</b><span>${p.links.join(', ')}</span>${slotOf(p.id) < 0 && html`<em>Not on the keyboard, so it cannot switch yet</em>`}<${Button} kind="small" onClick=${() => linkProfile(p)}>Edit<//></li>`)}</ul>` : html`<div class="blank"><${Icon} n="link" s="36" /><h3>Link profiles to your apps</h3><p>Open a profile's menu and choose "Link to a program". ${S.kind === 'program' ? 'The background program does the switching.' : 'Switching needs the mewtility app.'}</p><${Button} kind="small" onClick=${() => touch({ page: 'settings', settingsTab: 'service' })}>Go to Background Service<//></div>`}</section>
    <section class="box"><h3>Inactive profiles <span class="pill">${rest.length}</span></h3><p>Stored on this PC only.</p>${rest.length ? html`<div class="cards">${rest.map(p => html`<${Card} key=${p.id} p=${p} />`)}</div>` : html`<p class="empty">All your profiles are on the keyboard.</p>`}</section>`;
}

// ---------- settings ----------
export function Settings() {
  useStore();
  const tab = S.settingsTab ?? 'keyboard';
  return html`<div class="head top"><h2>Settings</h2><${Tabs} value=${tab} options=${[['keyboard', 'Keyboard'], ['look', 'Appearance'], ['service', 'Background Service'], ['check', 'Keyboard Check'], ['backups', 'Backups'], NATIVE && ['updates', 'Updates']].filter(Boolean)} onChange=${v => touch({ settingsTab: v })} /></div>
    ${tab === 'keyboard' ? html`<${KeyboardSettings} />` : tab === 'look' ? html`<${LookSettings} />` : tab === 'service' ? html`<${ServiceSettings} />` : tab === 'check' ? html`<${CheckSettings} />` : tab === 'updates' ? html`<${UpdateSettings} />` : html`<${BackupSettings} />`}`;
}
const Setting = ({ title, text, explain, children }) => html`<div class="setting"><div><h3>${title} ${explain}</h3><p>${text}</p></div>${children}</div>`;
function LookSettings() {
  const pick = hex => { keepAccent(hex); touch({ accent: hex }); };
  const own = !ACCENTS.some(([, c]) => c === S.accent);
  return html`<${Panel} class="settings"><p>This changes how mewtility looks on this PC. Your keyboard's own lights stay as they are.</p>
    <${Setting} title="Accent colour" text="Used for buttons, switches, sliders and whatever is selected."><div class="accents">${ACCENTS.map(([n, c]) => html`<button type="button" style=${`--c:${c}`} title=${n} aria-label=${n} aria-pressed=${c === S.accent} onClick=${() => pick(c)} />`)}<label title="Your own colour" class=${own ? 'on' : ''} style=${`--c:${S.accent}`}><input type="color" aria-label="Your own colour" value=${S.accent} onInput=${e => pick(e.target.value)} /><${Icon} n="drop" s="16" /></label></div><//><//>`;
}
/** Release notes come as Markdown. Only headings, list items and plain lines are shown, as text. */
const plain = t => t.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\*\*|`/g, '');
function Notes({ text }) {
  const out = [];
  for (const l of text.split(/\r?\n/).map(x => x.trim())) {
    if (!l || l.startsWith('>')) continue;
    const item = /^[-*] (.*)/.exec(l);
    const last = out.at(-1);
    if (item) { if (last?.items) last.items.push(plain(item[1])); else out.push({ items: [plain(item[1])] }); } else out.push({ head: /^#+ |^\*\*[^*]+\*\*$/.test(l), text: plain(l.replace(/^#+ /, '')) });
  }
  return html`<div class="notes">${out.map(b => (b.items ? html`<ul>${b.items.map(i => html`<li>${i}</li>`)}</ul>` : b.head ? html`<h4>${b.text}</h4>` : html`<p>${b.text}</p>`))}</div>`;
}
function when(t) {
  if (!t) return 'Not checked yet';
  const d = new Date(t * 1000), time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return `Last checked ${d.toDateString() === new Date().toDateString() ? 'today' : d.toLocaleDateString()} at ${time}`;
}
function UpdateSettings() {
  const u = S.update;
  if (!u) return null;
  const busy = ['checking', 'downloading', 'installing'].includes(u.phase);
  const [title, text] = {
    checking: ['Checking for updates', 'Asking GitHub for the newest version.'],
    downloading: [`Downloading mewtility ${u.version}`, `${u.percent}% done. You can keep using mewtility.`],
    installing: [`Installing mewtility ${u.version}`, 'This window closes and opens again.'],
    current: ['mewtility is up to date', when(u.last)],
    failed: ['The update did not work', u.error],
    found: [`mewtility ${u.version} is available`, u.installed ? `You have ${VERSION}.` : `You have ${VERSION}. This copy was not installed with setup, so it cannot update itself. Download the new version instead.`],
    ready: [`mewtility ${u.version} is ready to install`, u.retry ? 'It did not install last time. Close other mewtility windows and try again.' : u.auto ? 'It installs when you close mewtility, or you can restart now.' : 'Restart mewtility to install it.'],
  }[u.phase] ?? [`mewtility ${VERSION}`, when(u.last)];
  return html`<${Panel} class="settings"><${Setting} title=${title} text=${text}><div class="selbar">${busy ? html`<i class="spin" />`
      : updateWaits() ? (u.installed ? html`<${Button} kind="primary" onClick=${() => update('install')}>${u.phase === 'ready' ? 'Restart and update' : 'Update now'}<//>` : html`<a class="btn primary" href=${DOWNLOAD} target="_blank" rel="noreferrer">Open the download page</a>`)
        : html`<${Button} onClick=${() => update('check')}>Check now<//>`}</div><//>
    ${u.phase === 'downloading' && html`<div class="progress" role="progressbar" aria-label="Download" aria-valuenow=${u.percent}><i style=${`width:${u.percent}%`} /></div>`}
    <${Setting} title="Update automatically" text="Asks GitHub once a day whether there is a new version, downloads it, and installs it when you close mewtility. If this is off, mewtility only goes online when you click Check now."><${Toggle} label="Update automatically" on=${u.auto} onChange=${v => update('auto', { on: v })} /><//>
    ${u.notes && u.version && html`<div class="setting"><div><h3>What is new in ${u.version}</h3><${Notes} text=${u.notes} /></div></div>`}<//>`;
}
function KeyboardSettings() {
  const s = S.settings;
  const [busy, set] = useState(false);
  const [cal, setCal] = useState(null);
  useEffect(() => {
    if (cal !== 'on') return undefined;
    const id = setInterval(() => S.kb.startCalibration().catch(() => setCal(null)), 1000);
    return () => { clearInterval(id); S.kb?.stopCalibration().catch(() => {}); };
  }, [cal]);
  const sw = (key, title, text, topic) => html`<${Setting} title=${title} text=${text} explain=${topic && html`<${Explain} id=${topic} />`}><${Toggle} label=${title} on=${s[key]} onChange=${v => setSetting(key, v)} /><//>`;
  useKeep(cal);
  const poll = attempt(async hz => { set(true); try { await setPolling(+hz); toast(`Polling rate set to ${hz} Hz`); } finally { set(false); } });
  const times = [[2, '1 minute'], [6, '3 minutes'], [10, '5 minutes'], [20, '10 minutes'], [40, '20 minutes'], [60, '30 minutes'], [120, '60 minutes'], [0, 'Never']];
  if (!times.some(([v]) => v === s.sleep)) times.unshift([s.sleep, `${s.sleep / 2} minutes`]);
  const finish = attempt(async () => { setCal(null); await S.kb.stopCalibration(); const r = await S.kb.getRanges(); const weak = Object.entries(r).filter(([, v]) => Math.abs(v.high - v.low) < 300).map(([p]) => label(+p)); toast(weak.length ? `Finished. These keys look like they were not pressed fully: ${weak.join(', ')}` : 'Calibration finished', weak.length > 0); });
  return html`<${Panel} class="settings"><p>These apply to the whole keyboard and are saved straight away.</p>
    <${Setting} title="Polling Rate" explain=${html`<${Explain} id="polling" />`} text="How often the keyboard reports to the computer. Lower it if the connection drops out. The keyboard disconnects for a moment when this changes."><${Select} label="Polling rate" value=${s.polling} options=${Object.keys(POLLING).map(Number).sort((a, b) => b - a).map(h => [h, `${h} Hz`])} onChange=${poll} /><//>
    <${Setting} title="Sleep Mode" text="How long without a key press before the keyboard turns its lights off."><${Select} label="Sleep after" value=${s.sleep} options=${times} onChange=${v => setSetting('sleep', v)} /><//>
    ${sw('debounce', 'Debounce Filter', 'Ignores unwanted key presses caused by keys bouncing when you release them.', 'debounce')}${sw('autoCalibrate', 'Automatic Calibration', 'Keeps adjusting to your switches while you type.', 'calibration')}${sw('winLock', 'Windows Key Lock', 'Turns the Windows key off, so it cannot interrupt a game.')}${sw('mac', 'Mac Mode', 'Uses the Mac order for the Windows and Alt keys.')}
    <${Setting} title="Manual Calibration" explain=${html`<${Explain} id="calibration" />`} text=${cal === 'on' ? 'Press every key all the way down once, then click Finish.' : 'Measures the full travel of every key again. Do this if keys read the wrong depth. The old measurements cannot be restored.'}>${cal === 'on' ? html`<${Button} kind="primary" onClick=${finish}>Finish<//>` : html`<${Button} onClick=${() => modal({ title: 'Calibrate the keyboard?', body: 'This replaces the measurements stored in the keyboard, and the old ones cannot be restored. You will need to press every key all the way down once.', yes: 'Start calibration', onYes: () => setCal('on') })}>Calibrate<//>`}<//>
    ${busy && html`<div class="wait"><i class="spin" />Waiting for the keyboard to reconnect</div>`}<//>`;
}
function ServiceSettings() {
  const st = S.status;
  const [auto, setAuto] = useState(null);
  useEffect(() => {
    if (!S.program) return undefined;
    const look = () => api('GET', 'status').then(({ autostart, version, ...s }) => { setAuto(autostart); onStatus(s); }).catch(() => {});
    look();
    const id = setInterval(look, 2000);
    return () => clearInterval(id);
  }, []);
  if (!S.program) return html`<${Panel}><div class="blank"><${Icon} n="quick" s="40" /><h3>You are using the web driver</h3><p>This page talks to the keyboard by itself, so no program runs in the background. Everything stored on the keyboard works as usual, including key colours and Keyboard Modes. Animated effects play while this tab is open.</p><p>Switching profiles per program, Rappy Snappy and the gamepad need the mewtility app.</p><a class="btn" href=${DOWNLOAD} target="_blank" rel="noreferrer">Get the app</a></div><//>`;
  const r = st?.runtime;
  const need = needsProgram(active(), S.facts);
  return html`<div class="cols two"><${Panel} title="Background Service"><p>A small program without a window. It keeps effects running after you close this one, switches profiles per program, and runs Rappy Snappy and the gamepad. When no profile on the keyboard needs it, it closes by itself.</p>
      <${Row} label="Program">${st?.lost ? 'Not answering' : 'Running'}<//><${Row} label="Keyboard">${st?.connected ? st.identity.model : 'Not connected'}<//>${r && html`<${Row} label="Lighting">${r.lights ? (r.running ? `${r.fps} frames per second` : 'Stopped') : 'Runs on the keyboard'}<//><${Row} label="Rappy Snappy">${r.pairs ? `${r.pairs} ${r.pairs === 1 ? 'pair' : 'pairs'}` : 'Not used'}<//><${Row} label="Gamepad">${r.pad ? 'Connected' : st.padError ?? 'Not used'}<//>`}${r?.error && html`<${Note} warn>${r.error}<//>`}
      ${need.length > 0 && html`<${Note}>"${active().name}" uses ${need.join(' and ')}, so keep this program running.<//>`}<//>
    <${Panel} title="Startup"><${Setting} title="Start with Windows" text="Starts the background program when you sign in, without opening this window. If no profile needs it, it closes again straight away."><${Toggle} label="Start with Windows" on=${!!auto} disabled=${auto === null || S.kind === 'demo'} onChange=${attempt(async v => { const a = (await api('POST', 'autostart', { on: v })).autostart; setAuto(a); if (a !== v) throw new Error('Windows did not accept the change'); })} /><//>
      <${Setting} title="Stop the program" text="Effects, app switching and the gamepad stop. Everything stored on the keyboard keeps working."><${Button} onClick=${() => modal({ title: 'Stop mewtility?', body: 'This window stops working until you start it again.', yes: 'Stop', bad: true, onYes: attempt(async () => { await api('POST', 'quit', {}); touch({ phase: 'stopped' }); }) })}>Stop<//><//>
      <h4>Gamepad driver</h4>${st?.padDriver ? html`<p>ViGEmBus is installed.</p>` : html`<p>The gamepad needs ViGEmBus, a free driver that lets programs create a virtual controller. Its maker has retired it, so version 1.22.0 is the last one. Nothing is installed unless you do it yourself.</p><a class="btn small" href="https://github.com/nefarius/ViGEmBus/releases/tag/v1.22.0" target="_blank" rel="noreferrer">Open the download page</a>`}<//></div>`;
}
/** Which of the page's keys the computer currently sees as held. */
function useHeld() {
  const held = useRef(new Set());
  useEffect(() => {
    const d = e => { held.current.add(e.code); if (/^Key/.test(e.code)) e.preventDefault(); }, u = e => held.current.delete(e.code), b = () => held.current.clear();
    addEventListener('keydown', d); addEventListener('keyup', u); addEventListener('blur', b);
    return () => { removeEventListener('keydown', d); removeEventListener('keyup', u); removeEventListener('blur', b); };
  }, []);
  return held.current;
}
function CheckSettings() {
  const [run, setRun] = useState(null);
  const [live, setLive] = useState({});
  const held = useHeld();
  useKeep(run);
  const [J, A, D] = ['KeyJ', 'KeyA', 'KeyD'].map(pos);
  /** Which of A and D the computer sees as pressed, when it is exactly one of them. */
  const heldNow = () => {
    const a = S.sim ? S.sim.held.has(4) : held.has('KeyA');
    const d = S.sim ? S.sim.held.has(7) : held.has('KeyD');
    return a === d ? null : a ? A : D;
  };
  const test = (name, f) => attempt(async () => {
    setRun(name); setLive({});
    try { await hold(true); const r = await f({ onStep: setLive }); if (!r.ok) throw new Error(`${r.reason}. Nothing was changed. Please try again.`); return r; } finally { setRun(null); await hold(false); }
  })();
  const rapid = async () => { const r = await test('rapid', o => checkRapidOrder(S.kb, J, o)); if (r) { await setFacts({ pressFirst: r.pressFirst }); toast(`Done. The keyboard stores the ${r.pressFirst ? 'press' : 'release'} distance first.`); } };
  const deeper = async () => { const r = await test('deeper', o => checkDeeperMode(S.kb, [A, D], heldNow, o)); if (r) { await setFacts({ deeper: r.deeper, rawBits: r.rawBits, deeperTested: true }); toast(r.deeper ? 'Your keyboard can run Rappy Snappy by itself.' : 'Your keyboard cannot compare depth itself, so the app does it.'); } };
  const f = S.facts;
  const id = S.identity;
  return html`<${Panel} class="settings"><p>Support for the ${id.model} was built from published notes about its family, without one to test on. These short tests answer what the notes leave open. Each one changes one or two keys and puts them back afterwards.</p>
    ${S.kind === 'demo' && html`<${Note} warn>You are using the demo keyboard, so these results say nothing about a real one.<//>`}
    <${Setting} title="1. Identify and back up" text=${`${id.model}, firmware ${id.firmware}, ID ${id.id}. Supports ${id.advanced.join(', ')}.`}><span class="done"><${Icon} n="check" /> Done</span><//>
    <${Setting} title="2. Rapid Trigger order" text=${run === 'rapid' ? `Press J slowly all the way down, then let it rise slowly. ${live.done ?? 0} of 3 done.` : `Finds out which of the two Rapid Trigger distances is for pressing. Matters only with split sensitivity.${f.pressFirst === null ? '' : ` Result: ${f.pressFirst ? 'press' : 'release'} first.`}`}>${run === 'rapid' ? html`<b class="live">${(live.mm ?? 0).toFixed(2)} mm</b>` : html`<${Button} disabled=${!!run} onClick=${rapid}>${f.pressFirst === null ? 'Start' : 'Run again'}<//>`}<//>
    <${Setting} title="3. Rappy Snappy on the keyboard" text=${run === 'deeper' ? `Hold A and D together. Press A deeper for a moment, then D deeper. A ${Math.min(25, live.left ?? 0)}/25, D ${Math.min(25, live.right ?? 0)}/25.` : `Tests an undocumented mode that may compare two keys by depth. If it does, Rappy Snappy works without the app.${f.deeperTested ? ` Result: ${f.deeper ? 'yes' : 'no'}.` : ''}`}>${run === 'deeper' ? html`<b class="live">${(live.a ?? 0).toFixed(2)} / ${(live.b ?? 0).toFixed(2)}</b>` : html`<${Button} disabled=${!!run} onClick=${deeper}>${f.deeperTested ? 'Run again' : 'Start'}<//>`}<//>
    <${Setting} title="4. Continuous Rapid Trigger" text="Set a key to 0.60 mm actuation with Rapid Trigger on and Continuous off, and save. Press it down, raise it to just above 0.60 mm, then dip it slightly. It should stay released. With Continuous on, it should press again."><${Button} onClick=${() => touch({ page: 'rapid', sel: new Set([J]) })}>Open Rapid Trigger<//><//><//>`;
}
function BackupSettings() {
  const [list, set] = useState(null);
  const refresh = attempt(async () => set(S.kind === 'program' ? (await api('GET', 'backups')).filter(n => n.startsWith(S.identity.id)) : localBackups().filter(b => b.identity.id === S.identity.id)));
  useEffect(() => { refresh(); }, []);
  const get = async b => (typeof b === 'string' ? api('POST', 'backup', { name: b }) : b);
  const when = b => { const iso = typeof b === 'string' ? b.slice(13, -5).replace(/T(\d\d)-(\d\d)-(\d\d)-(\d+)Z/, 'T$1:$2:$3.$4Z') : b.made; return new Date(iso).toLocaleString(); };
  const restore = b => modal({ title: 'Restore this backup?', body: 'This writes all three profiles from the backup to your keyboard. Macros are not part of a backup.', yes: 'Restore', onYes: async () => { const data = await attempt(get)(b); if (data) await restoreBackup(data); } });
  return html`<${Panel} title="Backups" right=${S.kind !== 'demo' && html`<${Button} kind="small" icon="plus" onClick=${attempt(async () => { await makeBackup(); await refresh(); toast('Backup saved'); })}>Back up now<//>`}>${S.kind !== 'demo' && html`<p>The first backup was made before anything was written to your keyboard. ${S.kind === 'program' ? 'Backups are in the folder %LOCALAPPDATA%\\mewtility\\backups.' : ''}</p>`}
    ${S.kind === 'demo' ? html`<p class="empty">The demo keyboard has nothing to back up.</p>` : html`<ul class="links">${(list ?? []).map((b, i) => html`<li><b>${when(b)}</b>${i === list.length - 1 && html`<span class="pill">Oldest</span>`}<span /><${Button} kind="small" icon="import" onClick=${attempt(async () => download(`hero-backup-${i + 1}.json`, await get(b)))}>Download<//><${Button} kind="small" onClick=${() => restore(b)}>Restore<//></li>`)}</ul>`}<//>`;
}

// ---------- help ----------
export function HelpPage() {
  const q = [['Which keyboards does mewtility support?', `Only the ${SUPPORTED.join(' and the ')} so far. More keyboards are planned.`],
    ['Do my settings work on another computer?', 'Yes, for everything stored on the keyboard: actuation, Rapid Trigger, dead zones, remaps, advanced keys, macros and static colours. Animated effects, Rappy Snappy, app switching and the gamepad need the mewtility app.'],
    ['Why do my changes not do anything yet?', 'Edits stay on screen until you click Save to keyboard. Undo with Ctrl+Z and redo with Ctrl+Y.'],
    ['Something went wrong. How do I go back?', 'Open Settings, then Backups, and restore the oldest one. It holds your keyboard as it was before mewtility.'],
    ['Can I use this in competitive games?', 'Actuation, Rapid Trigger and dead zones are common on magnetic keyboards. Snappy Tappy and Rappy Snappy are not allowed on Counter-Strike 2 official servers, and other games may have similar rules.'],
    ['Can I use my keyboard\'s original software too?', 'Yes, but not at the same time. If you change something there, mewtility loads it the next time it connects.']];
  return html`<div class="head top"><h2>Help</h2></div><${Panel} title="Settings explained"><${AllTopics} /><//><${Panel} class="settings">${q.map(([a, b]) => html`<details><summary>${a}<${Icon} n="down" s="18" /></summary><p>${b}</p></details>`)}<//>
    <${Panel} title="About"><img class="logo" src=${LOGO} alt="mewtility" /><p>mewtility is unofficial. It is not made or approved by AULA or Wooting. Its layout follows Wooting's Wootility. The code, icons and keyboard drawing are its own.</p><p>The source code, new versions and <a href=${REPO + '/blob/main/THIRD-PARTY-NOTICES.md'} target="_blank" rel="noreferrer">licences of the parts it uses</a> are on <a href=${REPO} target="_blank" rel="noreferrer">GitHub</a>.</p><p>These projects worked out the language of the HERO 68 MINI:</p><ul class="credits"><li><a href="https://github.com/nadsuus/aula-hero-configurator" target="_blank" rel="noreferrer">nadsuus/aula-hero-configurator</a> (MIT)</li><li><a href="https://github.com/shizunavn/OpenAula" target="_blank" rel="noreferrer">shizunavn/OpenAula</a> (Apache-2.0)</li><li><a href="https://github.com/b9rnardo/aula-hero68-webdriver" target="_blank" rel="noreferrer">b9rnardo/aula-hero68-webdriver</a> (GPL-3.0, facts only)</li><li><a href="https://github.com/MeWeGo/hero68-config" target="_blank" rel="noreferrer">MeWeGo/hero68-config</a> (MIT)</li></ul><//>`;
}


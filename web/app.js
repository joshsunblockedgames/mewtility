import { html, render, useEffect, useState } from 'htm/preact/standalone';
import { NATIVE, S, activate, active, askForKeyboard, boot, clearUp, enterDemo, isDirty, leaveDemo, redo, save, slotOf, tellWindow, touch, undo, update, updateWaits, useStore } from './store.js';
import { Badge, Board, Button, Icon, Menu, Modal } from './ui.js';
import { Actuation, Advanced, Macros, Quick, Rapid, Remap } from './pages-keys.js';
import { Rgb } from './pages-light.js';
import { Explanation } from './explain.js';
import { Gamepad, HelpPage, Profiles, Settings } from './pages-more.js';
import { PRESETS } from '../core/presets.js';
import { KEYS } from '../core/layout.js';
import { SUPPORTED } from '../core/models.js';
import { DOWNLOAD, ICON, LOGO } from './brand.js';
import { showAccent } from './accent.js';
import './style.css';

const PAGES = { quick: Quick, profiles: Profiles, actuation: Actuation, rapid: Rapid, rgb: Rgb, remap: Remap, advanced: Advanced, macros: Macros, gamepad: Gamepad, settings: Settings, help: HelpPage };
const NAV = [['Profiles', [['quick', 'Quick Settings', 'quick'], ['profiles', 'My Profiles', 'profiles']]],
  ['Keyboard Configuration', [['actuation', 'Actuation Point', 'actuation'], ['rapid', 'Rapid Trigger', 'rapid'], ['rgb', 'RGB Settings', 'rgb'], ['remap', 'Remap', 'remap'], ['advanced', 'Advanced Keys', 'advanced'], ['macros', 'Macros', 'macro'], ['gamepad', 'Gamepad', 'gamepad']]]];
const go = page => { touch({ page }); document.querySelector('.main')?.scrollTo(0, 0); };
const MINI = KEYS.filter(k => k.y < 4 && k.x < 10 && Number.isInteger(k.w));

function Side({ narrow, onCollapse }) {
  const p = active();
  return html`<aside class="side"><header><span>Keyboard Configuration</span><button type="button" class="iconbtn" aria-label=${narrow ? 'Show menu names' : 'Hide menu names'} onClick=${onCollapse}><${Icon} n="panel" s="18" /></button></header>
    <div class="device" title=${S.identity.model}><div class="mini" aria-hidden="true">${MINI.slice(0, 30).map(k => html`<i style=${`background:${p.lighting.colors[k.pos]}`} />`)}</div><div><small>${S.kind === 'demo' ? 'Demo keyboard' : S.kind === 'webhid' ? 'Connected to this page' : S.status?.wireless ? 'Wireless' : 'Connected'}</small><b>${S.identity.model}</b></div></div>
    ${NAV.map(([title, items]) => html`<nav aria-label=${title}><h5>${title}</h5>${items.map(([id, name, icon]) => html`<button type="button" title=${narrow ? name : undefined} aria-label=${name} aria-current=${S.page === id ? 'page' : undefined} onClick=${() => go(id)}><${Icon} n=${icon} /><span>${name}</span></button>`)}</nav>`)}
    <footer>${updateWaits() ? html`<button type="button" class="newer" onClick=${() => { touch({ settingsTab: 'updates' }); go('settings'); }}><${Icon} n="import" s="16" />Update to ${S.update.version}</button>` : `mewtility v${VERSION}`}</footer></aside>`;
}
function Top() {
  const p = active();
  const dirty = isDirty(p);
  const slot = slotOf(p.id);
  return html`<div class="top topbar" style=${`--c:${p.color}`}><${Menu} items=${[...S.profiles].sort((a, b) => (slotOf(a.id) + 4) % 4 - (slotOf(b.id) + 4) % 4).map(x => ({ name: x.name, on: x.id === p.id, badge: html`<${Badge} p=${x} s="28" />`, note: slotOf(x.id) >= 0 ? `Slot ${slotOf(x.id) + 1}` : 'On this PC', run: () => activate(x.id) }))}><${Badge} p=${p} s="46" /><span>${p.name}</span><span class="pill">${slot >= 0 ? `Slot ${slot + 1}` : 'On this PC'}</span><${Icon} n="down" s="18" /><//>
    <span class="spacer" /><button type="button" class="iconbtn" aria-label="Undo" disabled=${!S.undo.length} onClick=${undo}><${Icon} n="undo" /></button><button type="button" class="iconbtn" aria-label="Redo" disabled=${!S.redo.length} onClick=${redo}><${Icon} n="redo" /></button>
    ${S.kind === 'demo' && html`<${Button} onClick=${leaveDemo}>Exit Demo Mode<//>`}<${Button} kind="primary" disabled=${!dirty || S.saving} onClick=${save}>${S.saving ? 'Saving' : slot >= 0 ? 'Save to keyboard' : 'Save profile'}<//></div>`;
}
// ---------- our own title bar, in the app window only ----------
const CONTROLS = [['min', 'Minimise', 'M1 5.5h9'], ['max', 'Maximise', 'M1.500 1.500h8v8h-8z'], ['close', 'Close', 'M1.500 1.500l8 8M9.500 1.500l-8 8']];
const RESTORE = 'M1.500 3.500h6v6h-6zM3.500 3.500v-2h6v6h-2';
function TitleBar() {
  return html`<header class="titlebar"><img src=${ICON} alt="" /><b>mewtility</b><div>${CONTROLS.map(([id, name, d]) => { const back = id === 'max' && S.maximized; return html`<button type="button" tabindex="-1" class=${id} aria-label=${back ? 'Restore' : name} title=${back ? 'Restore' : name} onClick=${() => tellWindow(id)}><svg width="11" height="11" viewBox="0 0 11 11" aria-hidden="true"><path d=${back ? RESTORE : d} fill="none" stroke="currentColor" /></svg></button>`; })}</div></header>`;
}
if (NATIVE) {
  document.documentElement.classList.add('native');
  // An open dialog blocks everything behind it. The window buttons should still work.
  addEventListener('click', e => {
    if (!document.querySelector('dialog[open]') || !e.isTrusted) return;
    for (const b of document.querySelectorAll('.titlebar button')) { const r = b.getBoundingClientRect(); if (e.clientX >= r.left && e.clientX < r.right && e.clientY < r.bottom) b.click(); }
  }, true);
}
const face = k => ({ color: PRESETS.Sunset[KEYS.findIndex(x => x.pos === k)] });
function Start() {
  const hid = 'hid' in navigator;
  const st = S.status;
  if (S.phase === 'loading') return null;
  const text = { busy: [S.busy, 'This takes a few seconds. Leave the keyboard plugged in.'], stopped: ['mewtility has stopped', 'Everything stored on the keyboard keeps working.'],
    unsupported: ['This keyboard is not supported yet', `It reports the ID ${S.identity?.id}, which mewtility does not know. Nothing was written to it.`] }[S.phase]
    ?? (st?.lost ? ['The background program stopped', 'Start it again to carry on. Your last edits are kept.'] : S.program ? ['Plug in your keyboard', 'Use its USB cable. This window continues by itself. Close the keyboard\'s original software first, because only one program can talk to it at a time.']
      : hid ? ['Connect your keyboard', 'Plug it in with its USB cable, then choose it from the list. Close its original software and the mewtility app first, because only one program can talk to it at a time.'] : ['This browser cannot reach your keyboard', 'Open this page in Microsoft Edge or Google Chrome, or install the mewtility app.']);
  return html`<main class="start"><img class="logo" src=${LOGO} alt="mewtility" /><${Board} unit=${34} tone="rgb" select=${false} face=${face} /><h2>${text[0]}</h2><p>${text[1]}</p>${['connect', 'unsupported'].includes(S.phase) && !st?.lost && html`<p class="supported">Supported so far: <b>${SUPPORTED.join(', ')}</b>. More keyboards are planned.</p>`}${S.error && html`<p class="error">${S.error}</p>`}
    ${S.phase === 'busy' ? html`<i class="spin" />` : S.phase === 'stopped' || st?.lost ? html`<div class="actions"><${Button} kind="primary" onClick=${() => location.reload()}>Start again<//></div>` : html`<div class="actions">${!S.program && hid && html`<${Button} kind="primary" onClick=${askForKeyboard}>Choose keyboard<//>`}<${Button} onClick=${enterDemo}>Try the demo<//>${!S.program && html`<a class="btn" href=${DOWNLOAD} target="_blank" rel="noreferrer">Get the app</a>`}</div>`}
    ${updateWaits() && S.update.installed && S.phase !== 'busy' && html`<p class="hint">mewtility ${S.update.version} is available. <button type="button" class="link" onClick=${() => update('install')}>Restart and update</button></p>`}</main>`;
}
function App() {
  useStore();
  const [small, setSmall] = useState(innerWidth < 1200);
  const [flip, setFlip] = useState(false);
  useEffect(() => {
    const size = () => { setSmall(innerWidth < 1200); setFlip(false); };
    const keys = e => {
      if (!(e.ctrlKey || e.metaKey) || /^(INPUT|SELECT)$/.test(e.target.tagName) || S.phase !== 'ready') return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) undo(); else if (k === 'y' || (k === 'z' && e.shiftKey)) redo(); else if (k === 's') { if (isDirty(active())) save(); } else return;
      e.preventDefault();
    };
    const leave = e => { if (S.phase === 'ready' && S.kind === 'webhid' && isDirty(active())) e.preventDefault(); };
    addEventListener('resize', size); addEventListener('keydown', keys); addEventListener('beforeunload', leave);
    return () => { removeEventListener('resize', size); removeEventListener('keydown', keys); removeEventListener('beforeunload', leave); };
  }, []);
  useEffect(clearUp, [S.phase, S.page, S.settingsTab, S.activeId, S.explain, S.modal]);
  const narrow = small !== flip;
  const Page = PAGES[S.page];
  const area = S.page === 'settings' || S.page === 'help' ? S.page : 'keyboard';
  return html`${NATIVE && html`<${TitleBar} />`}${S.phase !== 'ready' ? html`<${Start} />` : html`<div class=${'app ' + (narrow ? 'narrow' : '')}>
      <nav class="rail" aria-label="Sections"><img src=${ICON} alt="mewtility" />${[['keyboard', 'Keyboard', 'keyboard', 'quick'], ['settings', 'Settings', 'gear', 'settings'], ['help', 'Help', 'help', 'help']].map(([id, name, icon, page]) => html`<button type="button" aria-current=${area === id ? 'page' : undefined} onClick=${() => go(page)}><${Icon} n=${icon} />${name}${id === 'settings' && updateWaits() && html`<i class="dot" title=${`mewtility ${S.update.version} is available`} />`}</button>`)}</nav>
      <${Side} narrow=${narrow} onCollapse=${() => setFlip(!flip)} /><main class="main"><div><${Top} /><${Page} key=${S.page} /></div></main></div>`}
    <${Modal} /><${Explanation} /><div role="status" aria-live="polite">${S.toast && html`<div class=${'toast ' + (S.toast.bad ? 'bad' : '')}>${S.toast.text}</div>`}</div>`;
}
showAccent(S.accent);
render(html`<${App} />`, document.getElementById('app'));
boot();

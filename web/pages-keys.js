// Actuation, Rapid Trigger, Remap, Advanced Keys, Macros and Quick Settings.
import { html, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'htm/preact/standalone';
import { S, active, edit, setMacros, sharedTravel, toast, travelMax, useKeep, useStore, useTravel } from './store.js';
import { Board, Button, Count, Help, Icon, Menu, Note, Num, Panel, Row, SelectionBar, Slider, Switch, Tabs, Toggle } from './ui.js';
import { Explain } from './explain.js';
import { BY_POS, KEYS } from '../core/layout.js';
import { CATALOG, DEFAULT_KEYMAP, EXTRA_KEYS, FULL_KEYBOARD, LAYOUT_ORDER, LAYOUT_PRESETS, keyName, matches, usageFor } from '../core/keycodes.js';
import { macroAction } from '../core/protocol.js';
import { deadzoneCap } from '../core/keylogic.js';
import { validAdvanced, newId } from '../core/profile.js';
import { TAP, setSpan, spansToSteps, stepsToSpans } from '../core/dks.js';

const mm = v => v.toFixed(2);
const sel = () => [...S.sel];
/** The value shared by the selected keys, or the first one with `mixed` set. */
function shared(get, fallback) {
  const v = sel().map(get);
  return { value: v[0] ?? fallback, mixed: v.some(x => x !== v[0]) };
}
export const keyLabel = p => BY_POS.get(p).label;
export const macroLabel = v => (v >>> 24 === 3 ? S.macros[v & 255]?.name ?? 'Missing macro' : keyName(v));

// ---------- actuation ----------
function ActuationEditor({ depth }) {
  const max = sharedTravel(sel());
  const { value, mixed } = shared(p => active().actuation[p], 1.6);
  const set = v => edit(p => S.sel.forEach(k => { p.actuation[k] = Math.min(v, travelMax(k)); }), 'actuation');
  return html`<div class="switchrow"><${Switch} mm=${depth} travel=${max} mark=${value} /><${Slider} vertical label="Actuation point" min="0.1" max=${max} step="0.01" value=${value} onChange=${set} />
    <${Num} label="Actuation point in millimetres" value=${value} mixed=${mixed} min=${0.1} max=${max} unit="mm" onChange=${set} /></div>`;
}
export function Actuation() {
  useStore();
  const p = active();
  const n = S.sel.size;
  return html`<${Board} tone="purple" unit=${41} face=${k => ({ top: mm(p.actuation[k]) })} />
    <div class="head"><div><h2>Actuation Point <${Help}>How far a key travels before it counts as pressed. Lower reacts faster. Higher prevents accidental presses.<//></h2><${Count} what="change their actuation point" /></div><${SelectionBar} /></div>
    <div class="cols three"><${Panel} title="Set Actuation Point" off=${!n} explain=${html`<${Explain} id="actuation" />`}><p>Set how far the selected keys have to go down before they count as pressed.</p><h4>Changing actuation point for<b>${n} ${n === 1 ? 'key' : 'keys'}</b></h4><${ActuationEditor} /><//>
    <${Feedback} /><${DeadZones} /></div>`;
}
function Feedback() {
  const keys = sel().slice(0, 9);
  const t = useTravel(keys, S.phase === 'ready');
  return html`<${Panel} title="Visual Feedback" off=${!keys.length}><p>${keys.length ? `Press the selected ${keys.length === 1 ? 'key' : 'keys'} to see how far ${keys.length === 1 ? 'it moves' : 'they move'}.${S.sel.size > 9 ? ' Showing the first nine.' : ''}` : 'Select up to nine keys to see how far they move.'}</p>
    <div class="depths">${keys.map(k => { const v = t[k] ?? { mm: 0, pressed: false }; const max = travelMax(k); return html`<div class=${v.pressed ? 'pressed' : ''}><span class="depth"><i style=${`height:${Math.min(100, v.mm / max * 100)}%`} /><u style=${`top:${active().actuation[k] / max * 100}%`} /></span><b>${mm(v.mm)}</b><small>${keyLabel(k)}</small></div>`; })}</div><//>`;
}
function DeadZones() {
  const d = active().deadzones;
  const on = shared(p => d[p].on, false);
  const set = (k, v) => edit(p => S.sel.forEach(x => { p.deadzones[x][k] = v; }), 'dead-' + k);
  const field = (k, name) => { const s = shared(p => d[p][k], 0.1); return html`<div class=${on.value ? '' : 'dim'} inert=${!on.value || undefined}><h4>${name}</h4><div class="sliderrow"><${Slider} label=${name} min="0" max="0.5" step="0.01" value=${s.value} onChange=${v => set(k, v)} /><${Num} label=${`${name} in millimetres`} value=${s.value} mixed=${s.mixed} min=${0} max=${0.5} unit="mm" onChange=${v => set(k, v)} /></div></div>`; };
  return html`<${Panel} title="Dead Zones" off=${!S.sel.size} explain=${html`<${Explain} id="deadzones" />`} right=${html`<${Toggle} label="Custom dead zones" on=${on.value} onChange=${v => set('on', v)} />`}><p>Ignore small movements at the very top and bottom of the key. Turned off, the keyboard uses its own small dead zones.</p>${field('top', 'Top dead zone')}${field('bottom', 'Bottom dead zone')}<//>`;
}

// ---------- rapid trigger ----------
const setRapid = (patch, tag) => edit(p => S.sel.forEach(k => Object.assign(p.rapid[k], patch)), tag);
function RapidToggle() { const on = shared(k => active().rapid[k].on, false); return html`<${Toggle} label="Enable Rapid Trigger" on=${on.value} onChange=${v => setRapid({ on: v })} />`; }
function RapidSensitivity() {
  const p = active();
  const one = (k, name) => {
    const s = shared(x => p.rapid[x][k], 0.4);
    const set = v => setRapid(p.split ? { [k]: v } : { press: v, release: v }, 'rapid-' + k);
    return html`<h4>${name}</h4><div class="sliderrow"><${Slider} label=${name} min="0.05" max="2.5" step="0.01" value=${s.value} onChange=${set} ends=${['High', 'Low']} /><${Num} label=${`${name} in millimetres`} value=${s.value} mixed=${s.mixed} min=${0.01} max=${2.5} unit="mm" onChange=${set} /></div>`;
  };
  return html`<${Row} label="Split sensitivity" explain=${html`<${Explain} id="split" />`}><${Toggle} label="Split sensitivity" on=${p.split} onChange=${v => edit(q => { q.split = v; if (!v) for (const r of Object.values(q.rapid)) r.release = r.press; })} /><//>
    ${p.split ? html`${one('press', 'Press sensitivity')}${one('release', 'Release sensitivity')}` : one('press', 'Sensitivity')}`;
}
export function Rapid() {
  useStore();
  const p = active();
  const on = KEYS.filter(k => p.rapid[k.pos].on);
  const any = shared(k => p.rapid[k].on, false).value;
  const deep = !p.continuous && on.some(k => p.actuation[k.pos] - 0.01 > deadzoneCap(travelMax(k.pos)));
  return html`<${Board} unit=${41} face=${k => (p.rapid[k].on ? { on: true, top: mm(p.rapid[k].press), note: p.split ? mm(p.rapid[k].release) : null } : {})} />
    <div class="head"><div><h2>Rapid Trigger <${Help}>Presses and releases a key as soon as your finger changes direction.<//></h2><${Count} what="change their Rapid Trigger" /></div><${SelectionBar} /></div>
    <div class="cols three"><${Panel} title="Enable Rapid Trigger" off=${!S.sel.size} explain=${html`<${Explain} id="rapid" />`} right=${html`<${RapidToggle} />`}><p>Lift a key a little and it is released. Push it down a little and it is pressed again. This starts once the key has passed the actuation point.</p><h4 class="inline">Enabled on <b>${on.length}</b> ${on.length === 1 ? 'key' : 'keys'}</h4><//>
    <${Panel} title="Rapid Trigger Sensitivity" off=${!S.sel.size || !any}><${RapidSensitivity} /><//>
    <${Panel} title="Continuous Rapid Trigger" off=${!on.length} explain=${html`<${Explain} id="continuous" />`} right=${html`<${Toggle} label="Continuous Rapid Trigger" on=${p.continuous} onChange=${v => edit(q => { q.continuous = v; })} />`}><p>With this on, Rapid Trigger works until the key is all the way up. With this off, it stops at the actuation point.</p>
      ${deep ? html`<${Note} warn>This keyboard can end Rapid Trigger at most ${mm(deadzoneCap(sharedTravel(on.map(k => k.pos))))} mm from the top. Keys with a deeper actuation point end there instead.<//>` : html`<${Note}>Turn this on to tap one key very fast with small movements.<//>`}<//></div>`;
}
export function Quick() {
  useStore();
  const p = active();
  const n = S.sel.size;
  const any = shared(k => p.rapid[k].on, false).value;
  return html`<${Board} unit=${41} tone=${p.tachyon ? 'plain' : 'rgb'} face=${k => ({ top: mm(p.actuation[k]), color: p.lighting.colors[k], note: p.rapid[k].on ? 'RT' : null })} />
    <div class="head"><div><h2>Quick Settings</h2><${Count} what="change their actuation point or Rapid Trigger" /></div><${SelectionBar} /></div>
    <div class="cols three"><${Panel} title="Actuation Point" off=${!n} explain=${html`<${Explain} id="actuation" />`}><p>How far a key goes down before it counts as pressed.</p><${ActuationEditor} /><//>
    <${Panel} title="Rapid Trigger" off=${!n} explain=${html`<${Explain} id="rapid" />`} right=${html`<${RapidToggle} />`}><p>Releases a key and presses it again at any depth.</p><div class=${any ? '' : 'dim'} inert=${!any || undefined}><${RapidSensitivity} /></div><//>
    <${Panel} title="Tachyon Mode" explain=${html`<${Explain} id="tachyon" />`} right=${html`<${Toggle} label="Tachyon Mode" on=${p.tachyon} onChange=${v => edit(q => { q.tachyon = v; })} />`}><p>The lowest delay this keyboard can do. Switches the keyboard to 8000 Hz and turns its lights off while this profile is saved with it on.</p>${p.tachyon && html`<${Note}>Your lighting is kept and comes back when you turn this off.<//>`}<//></div>`;
}

// ---------- choosing a key function ----------
const MODIFIERS = [['Ctrl', 1 << 16], ['Shift', 2 << 16], ['Alt', 4 << 16], ['Win', 8 << 16]];
/** Every key function, as a full-size keyboard or as a list to search. `now` is the function in use. */
export function Catalog({ onPick, now, hint, draggable = true }) {
  const box = useRef();
  const [mode, setMode] = useState('keyboard');
  const [q, set] = useState('');
  const [mods, setMods] = useState(0);
  useEffect(() => { if (mode === 'search') box.current.focus({ preventScroll: true }); }, [mode]);
  const value = v => (v >>> 24 === 0 && v ? (v | mods) >>> 0 : v);
  const macros = S.macros.map((m, i) => [m.name, macroAction(i, 1, m.repeat ?? 1)]);
  const key = (name, code, label = name, at) => html`<button type="button" class=${`tile ${value(code) === now ? 'now' : ''} ${/^[↑↓←→]$/.test(label) ? 'arrow' : ''}`} style=${at} title=${label === name ? undefined : name} aria-label=${name} draggable=${draggable} onDragStart=${e => e.dataTransfer.setData('text/plain', JSON.stringify({ value: value(code) }))} onClick=${() => onPick(value(code))}>${label}</button>`;
  const find = q.trim().toLowerCase();
  const groups = [...CATALOG.map(([name, , items]) => [name, items]), ['Macros', macros]].map(([name, items]) => [name, items.filter(([n]) => matches(n, find))]).filter(([, items]) => items.length);
  return html`<div class="catalog"><div class="picktop"><${Tabs} value=${mode} options=${[['keyboard', 'Keyboard'], ['search', 'Search']]} onChange=${setMode} />${hint && html`<p>${hint}</p>`}
      <div class="mods"><span>Combine with</span>${MODIFIERS.map(([n, b]) => html`<button type="button" aria-pressed=${!!(mods & b)} onClick=${() => setMods(mods ^ b)}>${n}</button>`)}</div></div>
    ${mode === 'keyboard' ? html`<div class="full">${FULL_KEYBOARD.map(({ cols, keys }) => html`<div class="block" style=${`--cols:${cols}`}>${keys.map(k => key(k.name, k.value, k.label, `--x:${k.x};--y:${k.y};--w:${k.w};--h:${k.h}`))}</div>`)}</div>
      <div class="extras">${[...EXTRA_KEYS, ['Macros', macros]].map(([name, items]) => html`<div role="group" aria-label=${name}><h5>${name}</h5>${items.map(([n, v]) => key(n, v))}${!items.length && html`<p>None yet. Record one on the Macros page.</p>`}</div>`)}</div>`
    : html`<label class="search"><${Icon} n="search" s="16" /><input ref=${box} placeholder="Search for a key, such as volume or F13" aria-label="Search for a key" value=${q} onInput=${e => set(e.target.value)} onKeyDown=${e => { if (e.key === 'Enter' && find && groups.length) onPick(value(groups[0][1][0][1])); }} /></label>
      <div class="found">${groups.map(([name, items]) => html`<h5>${name}</h5><div class="tiles">${items.map(([n, v]) => key(n, v))}</div>`)}${!groups.length && html`<p>Nothing is called "${q.trim()}".</p>`}</div>`}</div>`;
}
/** A slot that shows a key function and opens the list to change it. */
export function FnSlot({ value, onChange, label }) {
  const [open, set] = useState(false);
  const ref = useRef();
  useEffect(() => { if (open) ref.current.showModal(); }, [open]);
  return html`<span class="fnslot"><button type="button" class=${'slot ' + (value ? 'full' : '')} aria-label=${label} onClick=${() => set(true)} onDragOver=${e => e.preventDefault()} onDrop=${e => { e.preventDefault(); try { onChange(JSON.parse(e.dataTransfer.getData('text/plain')).value ?? value); } catch { /* not a key */ } }} onContextMenu=${e => { e.preventDefault(); onChange(0); }}>${value ? macroLabel(value) : html`<${Icon} n="plus" s="18" />`}</button>
    ${open && html`<dialog ref=${ref} class="picker" onClose=${() => set(false)} onClick=${e => { if (e.target === ref.current) ref.current.close(); }}><div><header><h3>${label}</h3><${Button} kind="small" onClick=${() => { onChange(0); ref.current.close(); }}>Clear<//></header><${Catalog} now=${value} draggable=${false} onPick=${v => { onChange(v); ref.current.close(); }} /></div></dialog>`}</span>`;
}

// ---------- remap ----------
export const LAYER_NAMES = ['Main Layer', 'Fn Layer 1', 'Fn Layer 2'];
export const Layers = ({ value, onChange }) => html`<aside class="layers"><h4>Layers <${Explain} id="layers" /></h4>${LAYER_NAMES.map((n, i) => html`<button type="button" aria-pressed=${i === value} onClick=${() => onChange(i)}>${n}</button>`)}</aside>`;
const PRESET_NOTES = { Default: 'As delivered', Function: 'F1 to F12 on the number row' };
export function Remap() {
  useStore();
  const [layer, setLayer] = useState(0);
  const p = active();
  const assign = (keys, v) => { if (keys.length) edit(q => keys.forEach(k => { q.keymap[layer][k] = v; })); };
  const drop = (k, d) => { if (d.from !== undefined) edit(q => { const m = q.keymap[layer]; [m[k], m[d.from]] = [m[d.from], m[k]]; }); else assign([k], d.value); };
  const lost = layer === 0 && !Object.values(p.keymap[0]).includes(0x0d000000);
  return html`<div class="withlayers"><${Layers} value=${layer} onChange=${setLayer} /><${Board} unit=${46} tone="rgb" dragFrom=${k => ({ from: k })} onDropKey=${drop} onClear=${k => assign([k], DEFAULT_KEYMAP[layer][k])} face=${k => { const v = p.keymap[layer][k]; const own = v === DEFAULT_KEYMAP[layer][k]; return { label: own && layer !== 1 ? undefined : macroLabel(v), color: p.lighting.colors[k], on: !own, top: own ? null : keyLabel(k) }; }} /></div>
    <div class="head"><h2>Remap <${Help}>Drag a function onto a key, or select keys and click a function. Right-click a key to reset it.<//></h2><${SelectionBar}><${Menu} label="Layout presets" items=${LAYOUT_ORDER.map(n => ({ name: n, note: PRESET_NOTES[n], run: () => edit(q => { q.keymap[layer] = LAYOUT_PRESETS[n](); }) }))}><span class="selectlike">Layout presets <${Icon} n="down" s="18" /></span><//><//></div>
    <div class="cols"><${Panel}>${lost && html`<${Note} warn>No key opens Fn Layer 1 any more, so shortcuts such as F1 to F12 cannot be reached.<//>`}
      <${Catalog} hint="Drag a key up, or select keys above and click here." now=${S.sel.size === 1 ? p.keymap[layer][sel()[0]] : undefined} onPick=${v => (S.sel.size ? assign(sel(), v) : toast('Select a key on the keyboard first, or drag this onto one.', true))} /><//></div>`;
}

// ---------- advanced keys ----------
const TYPES = {
  RS: ['Rappy Snappy', 'snappy', 'When you hold two keys, the one you press deeper wins.', 2],
  SOCD: ['Snappy Tappy (SOCD)', 'socd', 'Decides which of two keys counts when you hold both.', 2],
  DKS: ['Dynamic Keystroke (DKS)', 'dks', 'Up to 4 actions on one key, each tied to a moment in its travel.', 1],
  MT: ['Mod Tap', 'mt', 'One action when you tap the key, another when you hold it.', 1],
  TGL: ['Toggle Key', 'tgl', 'Tap to switch a key on, tap again to switch it off. Hold it for normal use.', 1],
  MPT: ['Multi-Point Trigger (MPT)', 'mpt', 'Up to 3 actions on one key, each at its own depth.', 1],
  END: ['Release Key (END)', 'end', 'Sends a key press when you let go of the key.', 1],
};
const SOCD = [[1, 'Last input', 'The key you pressed last wins.'], [3, 'First key', 'The first key always wins.'], [4, 'Second key', 'The second key always wins.'], [0, 'Neutral', 'Both keys cancel each other out.']];
function blank(type, keys) {
  const own = active().keymap[0][keys[0]] || usageFor(BY_POS.get(keys[0]).code);
  const max = travelMax(keys[0]);
  const none = { key: 0, steps: [0, 0, 0, 0] };
  return { id: newId(), type, keys, ...{
    RS: {}, SOCD: { mode: 1 }, MT: { hold: 0x20000, tap: own, delay: 200 }, TGL: { action: own, delay: 200 }, END: { action: own },
    DKS: { depths: [1, +(max - 0.3).toFixed(2), +(max - 0.4).toFixed(2), 0.9], actions: [{ key: own, steps: spansToSteps([3, 0, 0, 0]) }, none, none, none].map(x => structuredClone(x)) },
    MPT: { points: [0.6, 1.4, 2.4].map((d, i) => ({ key: i ? 0 : own, mm: d })) },
  }[type] };
}
function summary(a) {
  switch (a.type) {
    case 'RS': return 'The deeper key wins';
    case 'SOCD': return SOCD.find(([m]) => m === a.mode)?.[1] ?? `Mode ${a.mode}`;
    case 'MT': return `Tap ${macroLabel(a.tap)}, hold ${macroLabel(a.hold)}`;
    case 'TGL': case 'END': return macroLabel(a.action);
    case 'DKS': return a.actions.filter(x => x.key).map(x => macroLabel(x.key)).join(', ') || 'No actions yet';
    default: return a.points.filter(x => x.key).map(x => `${macroLabel(x.key)} at ${mm(x.mm)}`).join(', ');
  }
}
export function Advanced() {
  useStore();
  const p = active();
  const [draft, set] = useState(null); // {type, keys} while choosing keys, then the whole binding
  const list = p.advanced;
  useKeep(draft);
  const owner = k => list.find(a => a.id !== draft?.id && a.keys.includes(k));
  const need = draft && TYPES[draft.type][3];
  const pick = k => {
    if (!draft || draft.id) return;
    if (owner(k)) { toast(`${keyLabel(k)} already has an advanced key. Remove that one first.`, true); return; }
    const keys = draft.keys.includes(k) ? draft.keys.filter(x => x !== k) : [...draft.keys, k];
    set(keys.length === need ? blank(draft.type, keys) : { ...draft, keys });
  };
  const store = () => {
    if (!validAdvanced(draft)) { toast(draft.type === 'DKS' ? 'Check the depths: Press must be above Bottom out, and Release above Lift.' : draft.type === 'MPT' ? 'Each depth must be deeper than the one before it.' : 'Something is missing in this binding.', true); return; }
    edit(q => { const i = q.advanced.findIndex(a => a.id === draft.id); if (i < 0) q.advanced.push(draft); else q.advanced[i] = draft; });
    set(null);
  };
  return html`<${Board} unit=${46} selected=${new Set(draft?.keys ?? [])} onPick=${pick} face=${k => { const a = list.find(x => x.keys.includes(k)); return a ? { on: true, top: a.type === 'RS' ? 'RS' : a.type } : {}; }} />
    <div class="head"><div><h2>Advanced Keys <${Help}>Advanced keys work on the Main Layer.<//></h2>${draft && !draft.id && html`<p class="hint">Choose ${need === 1 ? 'a key' : draft.keys.length ? 'the second key' : 'the first of 2 keys'} on the keyboard above</p>`}</div></div>
    <div class="cols two">${draft ? html`<${Panel} title=${TYPES[draft.type][0]} explain=${html`<${Explain} id=${draft.type} />`} right=${html`<${Button} kind="small" onClick=${() => set(null)}>Cancel<//>`}><p>${TYPES[draft.type][2]}</p>${draft.id ? html`<${Editor} a=${draft} set=${set} /><footer><${Button} kind="primary" onClick=${store}>${list.some(a => a.id === draft.id) ? 'Update binding' : 'Add binding'}<//></footer>` : html`<${Note}>Click ${need === 1 ? 'the key' : 'the two keys'} on the keyboard above.<//>`}<//>`
    : html`<${Panel} title="Add Advanced Key"><p>Choose what the key should do.</p><div class="types">${Object.entries(TYPES).map(([t, [n, i, d]]) => html`<div><button type="button" disabled=${list.length >= 40} onClick=${() => set({ type: t, keys: [] })}><${Icon} n=${i} s="26" /><span><b>${n}</b>${d}</span></button><${Explain} id=${t} /></div>`)}</div><//>`}
    <${Panel} title=${html`Active Advanced Keys <span class="pill">${list.length} / 40</span>`}>${list.length ? html`<ul class="bindings">${list.map(a => html`<li><${Icon} n=${TYPES[a.type][1]} s="22" /><button type="button" onClick=${() => set(structuredClone(a))}><b>${a.keys.map(keyLabel).join(' + ')}</b><span>${TYPES[a.type][0]}: ${summary(a)}</span></button><button type="button" class="iconbtn" aria-label=${`Remove ${TYPES[a.type][0]} on ${a.keys.map(keyLabel).join(' and ')}`} onClick=${() => { edit(q => { q.advanced = q.advanced.filter(x => x.id !== a.id); }); if (draft?.id === a.id) set(null); }}><${Icon} n="trash" s="18" /></button></li>`)}</ul>` : html`<p class="empty">No advanced keys yet.</p>`}<//></div>`;
}
const Delay = ({ a, set, text }) => html`<${Row} label=${text}><${Num} label=${text} value=${a.delay} min=${10} max=${2000} step=${10} digits=${0} unit="ms" onChange=${v => set({ ...a, delay: v })} /><//>`;
function Editor({ a, set }) {
  const max = travelMax(a.keys[0]);
  if (a.type === 'RS') return html`<p><b>${a.keys.map(keyLabel).join(' and ')}</b></p>${S.facts.deeper ? html`<${Note}>The keyboard check showed that your keyboard compares the depth itself, so this works without the app.<//>` : html`<${Note} warn>While you hold both keys, the PC sends the winning one. That needs the mewtility app, and some anti-cheat software may object to it. Without the app, the two keys cancel out while you hold them together.<//>`}`;
  if (a.type === 'SOCD') return html`<div class="radios">${SOCD.map(([m, n, d]) => html`<label><input type="radio" name="socd" checked=${a.mode === m} onChange=${() => set({ ...a, mode: m })} /><span><b>${n.replace('First key', keyLabel(a.keys[0])).replace('Second key', keyLabel(a.keys[1]))}</b>${m === 3 ? `${keyLabel(a.keys[0])} always wins.` : m === 4 ? `${keyLabel(a.keys[1])} always wins.` : d}</span></label>`)}</div><${Note} warn>Counter-Strike 2 kicks players from official servers for using this. Keep it out of the profile you use there.<//>`;
  if (a.type === 'MT') return html`<div class="pairs"><div><h4>Tap</h4><${FnSlot} label="Tap action" value=${a.tap} onChange=${v => set({ ...a, tap: v })} /></div><div><h4>Hold</h4><${FnSlot} label="Hold action" value=${a.hold} onChange=${v => set({ ...a, hold: v })} /></div></div><${Delay} a=${a} set=${set} text="Counts as a hold after" />`;
  if (a.type === 'TGL') return html`<div class="pairs"><div><h4>Key to toggle</h4><${FnSlot} label="Key to toggle" value=${a.action} onChange=${v => set({ ...a, action: v })} /></div></div><${Delay} a=${a} set=${set} text="Works normally when held for" />`;
  if (a.type === 'END') return html`<div class="pairs"><div><h4>Sent on release</h4><${FnSlot} label="Sent on release" value=${a.action} onChange=${v => set({ ...a, action: v })} /></div></div>`;
  if (a.type === 'MPT') return html`${a.points.map((x, i) => html`<div class="point"><${FnSlot} label=${`Action ${i + 1}`} value=${x.key} onChange=${v => set({ ...a, points: a.points.map((y, j) => (j === i ? { ...y, key: v } : y)) })} /><${Slider} label=${`Depth ${i + 1}`} min="0.1" max=${max} step="0.05" value=${x.mm} onChange=${v => set({ ...a, points: a.points.map((y, j) => (j === i ? { ...y, mm: v } : y)) })} /><${Num} label=${`Depth ${i + 1} in millimetres`} value=${x.mm} min=${0.1} max=${max} unit="mm" onChange=${v => set({ ...a, points: a.points.map((y, j) => (j === i ? { ...y, mm: v } : y)) })} /></div>`)}`;
  return html`<${Dks} a=${a} set=${set} max=${max} />`;
}
const STAGES = ['Press', 'Bottom out', 'Lift', 'Release'];
function Dks({ a, set, max }) {
  const [drag, setDrag] = useState(null);
  const spans = useMemo(() => a.actions.map(x => stepsToSpans(x.steps)), [a]);
  const put = (row, stage, v) => set({ ...a, actions: a.actions.map((x, i) => (i === row ? { ...x, steps: spansToSteps(setSpan(spans[row], stage, v)) } : x)) });
  useEffect(() => {
    if (!drag) return undefined;
    const up = () => { const n = drag.to - drag.from; put(drag.row, drag.from, n > 0 ? n : spans[drag.row][drag.from] ? 0 : TAP); setDrag(null); };
    addEventListener('pointerup', up);
    return () => removeEventListener('pointerup', up);
  }, [drag]);
  return html`<div class="dks"><div class="dksrow heads"><span />${STAGES.map((n, i) => html`<div><b>${n}</b><${Num} label=${`${n} depth`} value=${a.depths[i]} min=${0.1} max=${max} unit="mm" onChange=${v => set({ ...a, depths: a.depths.map((d, j) => (j === i ? v : d)) })} /></div>`)}</div>
    ${a.actions.map((x, r) => html`<div class="dksrow"><${FnSlot} label=${`Binding ${r + 1}`} value=${x.key} onChange=${v => set({ ...a, actions: a.actions.map((y, j) => (j === r ? { ...y, key: v } : y)) })} />
      ${STAGES.map((n, i) => { const s = drag?.row === r && drag.from === i && drag.to > i ? drag.to - i : spans[r][i]; return html`<button type="button" class=${s ? 'set' : ''} aria-label=${`Binding ${r + 1}, ${n}: ${s === TAP ? 'tap' : s ? `hold until ${STAGES[i + s]}` : 'nothing'}`} onPointerDown=${e => { e.preventDefault(); e.currentTarget.focus(); e.currentTarget.releasePointerCapture(e.pointerId); setDrag({ row: r, from: i, to: i }); }} onPointerEnter=${() => { if (drag?.row === r && i >= drag.from) setDrag({ ...drag, to: i }); }}
        onKeyDown=${e => { const n = s === TAP ? 0 : s; if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); put(r, i, s ? 0 : TAP); } if (e.key === 'ArrowRight' && i + n < 3) put(r, i, n + 1); if (e.key === 'ArrowLeft' && s) put(r, i, n > 1 ? n - 1 : TAP); }}><i />${s && s !== TAP ? html`<u style=${`width:calc(${s} * (100% + 8px))`} />` : null}</button>`; })}</div>`)}
    <p>Click a point to tap the key there. Drag to the right to hold it until a later point.</p></div>`;
}

// ---------- macros ----------
const stepName = s => (s.kind === 'key' ? keyName(s.key) : s.kind === 'mod' ? keyName(s.key << 16) : ['Left', 'Right', 'Middle', 'Back', 'Forward'][s.key - 1]);
function stepFor(code, up, delay) {
  const k = usageFor(code);
  if (k === undefined || k >>> 24) return null;
  return k >>> 16 ? { kind: 'mod', key: k >>> 16, up, delay } : { kind: 'key', key: k, up, delay };
}
export function Macros() {
  useStore();
  const [at, setAt] = useState(0);
  const [rec, setRec] = useState(false);
  const last = useRef(0);
  useKeep(rec);
  const m = S.macros[at];
  useLayoutEffect(() => { // attach before the next key can be pressed
    if (!rec) return undefined;
    const on = up => e => {
      e.preventDefault();
      if (e.repeat) return;
      const now = performance.now();
      const wait = last.current ? now - last.current : 0;
      last.current = now;
      const s = stepFor(e.code, up, Math.round(wait));
      if (s) setMacros(l => { if (l[at].steps.length < 150) l[at].steps.push(s); });
    };
    const [d, u] = [on(false), on(true)];
    addEventListener('keydown', d, true); addEventListener('keyup', u, true);
    return () => { removeEventListener('keydown', d, true); removeEventListener('keyup', u, true); };
  }, [rec, at]);
  const used = i => S.profiles.some(p => p.keymap.some(l => Object.values(l).some(v => v >>> 24 === 3 && (v & 255) === i)));
  const change = f => setMacros(l => f(l[at]));
  const remove = () => {
    if (used(at)) return toast('A key still uses this macro. Remap that key first.', true);
    // Keys point at macros by number, so later ones move down by one.
    S.profiles = S.profiles.map(p => ({ ...p, keymap: p.keymap.map(l => Object.fromEntries(Object.entries(l).map(([k, v]) => [k, v >>> 24 === 3 && (v & 255) > at ? v - 1 : v]))) }));
    setMacros(l => l.splice(at, 1)); setAt(0);
    return undefined;
  };
  return html`<div class="head top"><h2>Macros <${Help}>Macros are stored on the keyboard and shared by all its profiles.<//></h2><${Button} kind="small" icon="plus" disabled=${S.macros.length >= 16} onClick=${() => { setMacros(l => l.push({ name: `Macro ${l.length + 1}`, repeat: 1, steps: [] })); setAt(S.macros.length - 1); }}>New Macro<//></div>
    ${S.macros.length ? html`<div class="cols macros"><${Panel} title="Your macros"><div class="list">${S.macros.map((x, i) => html`<button type="button" aria-pressed=${i === at} onClick=${() => { setRec(false); setAt(i); }}><b>${x.name}</b><span>${x.steps.length} steps</span></button>`)}</div><//>
      ${m && html`<${Panel}><div class="macrohead"><label class="text"><input aria-label="Macro name" maxlength="20" value=${m.name} onInput=${e => change(x => { x.name = e.target.value; })} /></label><${Row} label="Play"><${Num} label="Times to play" value=${m.repeat ?? 1} min=${1} max=${255} step=${1} digits=${0} unit="times" onChange=${v => change(x => { x.repeat = v; })} /><//>
        <${Button} kind=${rec ? 'red' : 'primary'} onClick=${() => { last.current = 0; setRec(!rec); }}>${rec ? 'Stop recording' : 'Record'}<//><${Button} icon="trash" onClick=${remove}>Delete<//></div>
        ${rec && html`<${Note}>Type now. Every key goes into the macro until you click Stop recording.<//>`}
        ${m.steps.length ? html`<ol class="steps">${m.steps.map((s, i) => html`<li><span class=${s.up ? 'rel' : 'prs'}>${s.up ? 'Release' : 'Press'}</span><b>${stepName(s)}</b><${Num} label="Wait before this step" value=${s.delay} min=${0} max=${60000} step=${1} digits=${0} unit="ms before" onChange=${v => change(x => { x.steps[i].delay = v; })} /><button type="button" class="iconbtn" aria-label="Remove step" onClick=${() => change(x => { x.steps.splice(i, 1); })}><${Icon} n="x" s="16" /></button></li>`)}</ol>` : !rec && html`<p class="empty">This macro is empty. Click Record and type what it should do.</p>`}
        <${Note}>To use a macro, open Remap and drag it from the Macros group onto a key.<//><//>`}</div>` : html`<${Panel}><div class="blank"><${Icon} n="macro" s="40" /><h3>Record a series of key presses</h3><p>Then put it on any key from the Remap page. The keyboard plays it by itself, on any computer.</p></div><//>`}`;
}


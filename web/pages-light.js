// RGB Settings: colours, effect layers, the keyboard's own modes and the light bar.
import { Explain } from './explain.js';
import { html, useEffect, useMemo, useRef, useState } from 'htm/preact/standalone';
import { S, active, edit, persist, toast, touch, useStore } from './store.js';
import { Board, Button, Help, Icon, Menu, Note, Num, Panel, Param, Row, SelectionBar, Tabs, Toggle, Count } from './ui.js';
import { EFFECTS, BASES, LAYERS, LightEngine, baseEffect, hsv } from '../core/effects.js';
import { PRESETS } from '../core/presets.js';
import { presetColors } from '../core/profile.js';
import { rgb, needHex } from './color.js';
import { BY_CODE, KEYS, POSITIONS } from '../core/layout.js';

export const MODES = ['Off', 'Static', 'Breathing', 'Rainbow', 'Reactive', 'Starry', 'Ripple', 'Key Ripples', 'Raindrops', 'Snowflakes', 'Continuous Flow', 'Windmill', 'Follow Shadow', 'Light Wave', 'Scan', 'Rotating Circle', 'Waterfall', 'Bloom', 'Spinning Storm'];
export const SIDE_MODES = ['Off', 'Flowing', 'Colour Cycle', 'Static', 'Breathing', 'Bounce'];

/** Runs the same lighting engine as the keyboard, fed by typing on this computer. */
export function usePreview(lighting) {
  const engine = useRef();
  engine.current ??= new LightEngine(lighting);
  engine.current.set(lighting);
  const fingers = useRef({ goal: {}, now: {} });
  useEffect(() => {
    const on = down => e => {
      const k = BY_CODE.get(e.code);
      if (!k || /^(INPUT|SELECT)$/.test(e.target.tagName)) return;
      fingers.current.goal[k.pos] = down ? 1 : 0;
      engine.current.key(k.pos, down, performance.now() / 1000);
    };
    const [d, u] = [on(true), on(false)];
    const blur = () => { for (const p of [...engine.current.down]) { engine.current.key(p, false, performance.now() / 1000); fingers.current.goal[p] = 0; } };
    addEventListener('keydown', d); addEventListener('keyup', u); addEventListener('blur', blur);
    return () => { removeEventListener('keydown', d); removeEventListener('keyup', u); removeEventListener('blur', blur); };
  }, []);
  return useMemo(() => t => {
    const f = fingers.current;
    for (const [p, g] of Object.entries(f.goal)) { const v = f.now[p] ?? 0; f.now[p] = g > v ? Math.min(g, v + 0.2) : Math.max(g, v - 0.12); }
    return engine.current.frame(t, f.now);
  }, []);
}

function ColorPicker({ value, onChange }) {
  const [r, g, b] = rgb(value);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  const hue = d === 0 ? null : ((max === r ? (g - b) / d : max === g ? 2 + (b - r) / d : 4 + (r - g) / d) / 6 + 1) % 1;
  const kept = useRef(0);
  if (hue !== null) kept.current = hue; // grey has no hue, so keep the last one
  const h = kept.current, s = max ? d / max : 0, v = max / 255;
  const put = (hh, ss, vv) => { kept.current = hh; onChange(needHex(hsv(hh, ss, vv))); };
  const field = useRef();
  const pick = e => { const q = field.current.getBoundingClientRect(); const c = x => Math.min(1, Math.max(0, x)); put(h, c((e.clientX - q.left) / q.width), 1 - c((e.clientY - q.top) / q.height)); };
  const dropper = async () => { try { onChange((await new window.EyeDropper().open()).sRGBHex.toLowerCase()); } catch { /* cancelled */ } };
  return html`<div class="colorpicker"><div class="sv" ref=${field} tabindex="0" role="slider" aria-label="Saturation and brightness" aria-valuetext=${`${Math.round(s * 100)}% saturation, ${Math.round(v * 100)}% brightness`} style=${`background-color:hsl(${h * 360} 100% 50%)`}
      onPointerDown=${e => { field.current.setPointerCapture(e.pointerId); pick(e); }} onPointerMove=${e => { if (e.buttons) pick(e); }}
      onKeyDown=${e => { const m = { ArrowLeft: [-0.02, 0], ArrowRight: [0.02, 0], ArrowUp: [0, 0.02], ArrowDown: [0, -0.02] }[e.key]; if (m) { e.preventDefault(); put(h, Math.min(1, Math.max(0, s + m[0])), Math.min(1, Math.max(0, v + m[1]))); } }}><i style=${`left:${s * 100}%;top:${(1 - v) * 100}%;background:${value}`} /></div>
    <div class="huerow">${window.EyeDropper && html`<button type="button" class="iconbtn" aria-label="Pick a colour from the screen" onClick=${dropper}><${Icon} n="drop" s="18" /></button>`}<input class="hue" type="range" aria-label="Hue" min="0" max="359" value=${Math.round(h * 360) % 360} onInput=${e => put(+e.target.value / 360, s || 1, v || 1)} /></div>
    <div class="rgbfields">${['R', 'G', 'B'].map((n, i) => html`<label><${Num} label=${n} value=${[r, g, b][i]} min=${0} max=${255} step=${1} digits=${0} onChange=${x => { const c = [r, g, b]; c[i] = x; onChange(needHex(c)); }} /><span>${n}</span></label>`)}</div></div>`;
}
let recentTimer;
/** Remember a colour once the user has settled on it, not every step of a drag. */
function remember(c) {
  clearTimeout(recentTimer);
  recentTimer = setTimeout(() => { touch({ recent: [c, ...S.recent.filter(x => x !== c)].slice(0, 12) }); persist(); }, 900);
}
const Recent = ({ onPick }) => html`<h4>Recently used</h4><div class="swatches">${(S.recent.length ? S.recent : ['#ff0000', '#ff7700', '#ffe700', '#00ff87', '#00e3ff', '#0045ff', '#9f00ff', '#ff0091', '#ffffff']).map(c => html`<button type="button" aria-label=${`Use ${c}`} style=${`background:${c}`} onClick=${() => onPick(c)} />`)}</div>`;

function Settings({ fx, tag, change }) {
  return EFFECTS[fx.type].params.filter(p => !p.when || p.when(fx)).map(p => {
    const set = v => change({ [p.key]: v }, tag + p.key);
    if (p.options) return html`<div class="param"><div><span>${p.label}</span></div><${Tabs} value=${fx[p.key]} options=${p.options.map(o => [o, o])} onChange=${set} /></div>`;
    if (p.color) return html`<${Row} label=${p.label}><input type="color" aria-label=${p.label} value=${fx[p.key]} onInput=${e => set(e.target.value)} /><//>`;
    if (p.max === undefined) return html`<${Row} label=${p.label}><${Toggle} label=${p.label} on=${fx[p.key]} onChange=${set} /><//>`;
    return html`<${Param} label=${p.label} min=${p.min} max=${p.max} value=${fx[p.key]} shown=${p.show(fx[p.key])} unit=${p.unit} onChange=${set} />`;
  });
}
const strip = name => { const c = PRESETS[name]; const row = KEYS.map((k, i) => [k, i]).filter(([k]) => k.y === 1 || k.y === 2); return `linear-gradient(90deg,${row.filter(([k]) => k.y === 1).map(([k, i]) => `${c[i]} ${k.x / 16 * 100}% ${(k.x + k.w) / 16 * 100}%`).join()})`; };

export function Rgb() {
  useStore();
  const p = active();
  const L = p.lighting;
  const paint = usePreview(L);
  const [layer, setLayer] = useState(-1); // -1 is the base layer
  const [tab, setTab] = useState(L.engine === 'onboard' ? 'onboard' : 'effects');
  const lit = (f, tag) => edit(q => f(q.lighting), tag && 'light-' + tag);
  const first = [...S.sel][0];
  const colour = first ? L.colors[first] : S.recent[0] ?? '#ffffff';
  const paintKeys = c => { if (!S.sel.size) { toast('Select one or more keys to colour first.', true); return; } lit(l => S.sel.forEach(k => { l.colors[k] = c; }), 'colour'); remember(c); };
  const at = Math.min(layer, L.fx.length - 1);
  const fx = at < 0 ? L.base : L.fx[at];
  const change = (patch, tag) => lit(l => Object.assign(at < 0 ? l.base : l.fx[at], patch), tag);
  const swap = type => lit(l => { if (at < 0) l.base = baseEffect(type); else l.fx[at] = baseEffect(type); });
  const onboard = L.engine === 'onboard';
  const lampColour = l => (l.rainbow ? null : needHex(l.rgb));
  return html`${onboard ? html`<${Board} unit=${46} tone="rgb" face=${k => { const c = L.onboard; const x = BY(k); return { color: c.mode === 0 ? '#16181a' : c.rainbow ? needHex(hsv(x.cx / 16)) : lampColour(c) }; }} />` : html`<${Board} unit=${46} tone="rgb" paint=${paint} fps=${L.fx.length ? 60 : 30} />`}
    <div class="head"><div><h2>RGB Settings <${Help}>Select keys and pick a colour, or drag across the keyboard to select several. Type on your keyboard to see effects react.<//></h2><${Count} what="recolour them" /></div><${Tabs} value=${tab} options=${[['effects', 'Colours & Effects'], ['onboard', 'Keyboard Modes'], ['side', 'Light Bar']]} onChange=${v => { setTab(v); if (v !== 'side' && (v === 'onboard') !== onboard) lit(l => { l.engine = v; }); }} /><${SelectionBar} /></div>
    ${tab === 'effects' && html`<div class="cols rgb"><${Panel} title="Colours" right=${html`<${Menu} label="Presets" wide items=${Object.keys(PRESETS).map(n => ({ name: n, badge: html`<i class="strip" style=${`background:${strip(n)}`} />`, run: () => lit(l => { l.colors = presetColors(n); l.base = baseEffect('Static'); }) }))}><span class="selectlike">Presets<${Icon} n="down" s="18" /></span><//>`}>
        ${L.base.type !== 'Static' && html`<${Note} warn>Key colours only show with the Static base layer. <button type="button" class="link" onClick=${() => lit(l => { l.base = baseEffect('Static'); })}>Use Static</button><//>`}
        <${ColorPicker} value=${colour} onChange=${paintKeys} /><${Recent} onPick=${paintKeys} /><//>
      <${Panel} title="Effects" explain=${html`<${Explain} id="lighting" />`}><${Param} label="Global Brightness" min="0" max="1" step="0.05" value=${L.brightness} shown=${Math.round(L.brightness * 100)} unit="%" onChange=${v => lit(l => { l.brightness = v; }, 'bright')} />
        <h4>Base layer</h4><div class="list"><button type="button" aria-pressed=${at < 0} onClick=${() => setLayer(-1)}><b>${L.base.type}</b></button></div>
        <h4>Effect layers</h4><div class="list">${L.fx.map((f, i) => html`<div class="with"><button type="button" aria-pressed=${i === at} onClick=${() => setLayer(i)}><b>${f.type}</b></button><button type="button" class="iconbtn" disabled=${i === 0} aria-label=${`Move ${f.type} up`} onClick=${() => { lit(l => { [l.fx[i - 1], l.fx[i]] = [l.fx[i], l.fx[i - 1]]; }); setLayer(i - 1); }}><${Icon} n="up" s="18" /></button><button type="button" class="iconbtn" aria-label=${`Remove ${f.type}`} onClick=${() => { lit(l => l.fx.splice(i, 1)); setLayer(i - 1); }}><${Icon} n="trash" s="18" /></button></div>`)}</div>
        <${Button} icon="plus" disabled=${L.fx.length >= 8} onClick=${() => { lit(l => l.fx.push(baseEffect('Ripple'))); setLayer(L.fx.length); }}>Add RGB Fx Layer<//>
        ${S.kind === 'webhid' && (L.base.type !== 'Static' || L.fx.length > 0) && html`<${Note}>Effects play while this tab is open. For effects that keep running, use the mewtility app. Key colours and Keyboard Modes stay on the keyboard either way.<//>`}<//>
      <${Panel} title=${at < 0 ? 'Base layer settings' : 'Effect settings'}><h4>Effect</h4><div class="chips">${(at < 0 ? BASES : LAYERS).map(n => html`<button type="button" aria-pressed=${fx.type === n} onClick=${() => swap(n)}>${n}</button>`)}</div><${Settings} fx=${fx} tag=${at} change=${change} />
        ${fx.type === 'Static' && html`<p>Shows the colour you gave each key.</p>`}${fx.type === 'Touch' && html`<p>Lights up the number row as you press any key deeper.</p>`}${fx.type === 'Mixing' && html`<p>The left, down and right arrows mix red, green and blue across the keyboard.</p>`}${fx.type === 'RT display' && html`<p>Red while a key moves, green once it counts as pressed.</p>`}<//></div>`}
    ${tab === 'onboard' && html`<div class="cols two"><${Panel} title="Keyboard Modes" explain=${html`<${Explain} id="lighting" />`}><p>These run on the keyboard itself, on any computer. They replace Colours & Effects for this profile.</p><div class="chips">${MODES.map((n, i) => html`<button type="button" aria-pressed=${L.onboard.mode === i} onClick=${() => lit(l => { l.onboard.mode = i; })}>${n}</button>`)}</div><${Note}>The preview shows the colour only. The movement happens on the keyboard.<//><//><${Lamp} title="Mode settings" lamp=${L.onboard} max="20" change=${(x, t) => lit(l => Object.assign(l.onboard, x), 'onb' + t)} /></div>`}
    ${tab === 'side' && html`<div class="cols two"><${Panel} title="Light Bar"><p>For keyboards with a light bar. It always runs on the keyboard itself.</p><div class="chips">${SIDE_MODES.map((n, i) => html`<button type="button" aria-pressed=${L.side.mode === i} onClick=${() => lit(l => { l.side.mode = i; })}>${n}</button>`)}</div><//><${Lamp} title="Light bar settings" lamp=${L.side} max="4" change=${(x, t) => lit(l => Object.assign(l.side, x), 'side' + t)} /></div>`}`;
}
const BY = p => KEYS[POSITIONS.indexOf(p)];
const Lamp = ({ title, lamp, max, change }) => html`<${Panel} title=${title} off=${lamp.mode === 0}><${Row} label="Rainbow colours"><${Toggle} label="Rainbow colours" on=${lamp.rainbow} onChange=${v => change({ rainbow: v })} /><//>
  <${Row} label="Colour"><input type="color" aria-label="Colour" disabled=${lamp.rainbow} value=${needHex(lamp.rgb)} onInput=${e => change({ rgb: rgb(e.target.value) }, 'c')} /><//>
  <${Param} label="Brightness" min="0" max=${max} value=${lamp.brightness} shown=${Math.round(lamp.brightness / max * 100)} unit="%" onChange=${v => change({ brightness: v }, 'b')} /><${Param} label="Speed" min="0" max="4" value=${lamp.speed} shown=${lamp.speed + 1} unit="of 5" onChange=${v => change({ speed: v }, 's')} /><//>`;


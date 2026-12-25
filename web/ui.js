// Shared controls. Shapes and sizes follow what was measured in Wootility; icons and the
// keyboard drawing are our own.
import { html, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'htm/preact/standalone';
import { KEYS, COLS } from '../core/layout.js';
import { S, touch, useStore } from './store.js';
import { isLight, rgb } from './color.js';

// ---------- icons (24 grid, 1.6 stroke) ----------
const ICONS = {
  keyboard: 'M3 7h18v10H3zM6.5 10.2h.01M10 10.2h.01M13.8 10.2h.01M17.4 10.2h.01M8 13.8h8',
  gear: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.2 2.2M16.2 16.2l2.2 2.2M18.4 5.6l-2.2 2.2M7.8 16.2l-2.2 2.2',
  help: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM9.6 9.4a2.5 2.5 0 1 1 3.4 2.4c-.7.3-1 .8-1 1.6M12 16.6h.01',
  quick: 'M3 5h18v11H3zM8 20h8M7 9h4M7 12h7', profiles: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM17 14v6M14 17h6',
  actuation: 'M7 4h10M7 20h10M12 7v10M9.5 9.5 12 7l2.5 2.5M9.5 14.5 12 17l2.5-2.5', rapid: 'M8 4v11M5 12l3 3 3-3M16 20V9M13 12l3-3 3 3M5 20h5M14 4h5',
  rgb: 'M12 8a4 4 0 0 1 4 4H8a4 4 0 0 1 4-4zM5 16h14M12 3v2M4.8 6.8l1.4 1.4M19.2 6.8l-1.4 1.4M3 12h2M19 12h2M8 20h8',
  remap: 'M6 3h9l4 4v14H6zM15 3v4h4M9 12h7M13.5 9.5 16 12l-2.5 2.5M9 17h4', advanced: 'M4 4h16v16H4zM8 9h8M8 12h5M8 15h8',
  gamepad: 'M7 8h10a4 4 0 0 1 4 4.6l-.6 3.4a2.3 2.3 0 0 1-4 1L14.6 15H9.4l-1.8 2a2.3 2.3 0 0 1-4-1L3 12.600A4 4 0 0 1 7 8zM8.500 10.500v3M7 12h3M15.500 11h.01M17 12.800h.01',
  macro: 'M4 6h9M4 12h6M4 18h9M16 9l5 3.500-5 3.500z', undo: 'M8 5 4 9l4 4M4 9h10a5 5 0 0 1 0 10h-3', redo: 'M16 5l4 4-4 4M20 9H10a5 5 0 0 0 0 10h3',
  down: 'M6 9.500l6 6 6-6', up: 'M6 14.500l6-6 6 6', dots: 'M12 6h.01M12 12h.01M12 18h.01', plus: 'M12 5v14M5 12h14', check: 'M5 12.500l4.500 4.500L19 7.500', x: 'M6 6l12 12M18 6 6 18',
  import: 'M12 4v11M8 11l4 4 4-4M5 20h14', bolt: 'M13 3 5 13.500h6L10 21l8-10.500h-6z', info: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v5M12 8h.01', search: 'M10.500 4a6.500 6.500 0 1 0 0 13 6.500 6.500 0 0 0 0-13zM15.500 15.500 20 20',
  link: 'M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1', trash: 'M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13', drop: 'M14 4l6 6-3 1-8 8H5v-4l8-8z', left: 'M14.500 6l-6 6 6 6', panel: 'M4 5h16v14H4zM9 5v14',
  socd: 'M3 9h7v7H3zM14 9h7v7h-7zM6.500 5v2M17.500 18v2', snappy: 'M4 4h6v6H4zM14 7h6v6h-6zM7 13v6M17 16v3', dks: 'M4 6h16M7 6v6M12 6v12M17 6v6M10 15.500l2 2.500 2-2.500', mt: 'M4 5h7v7H4zM15 5v14M12.500 16.500 15 19l2.500-2.500M4 16h5', tgl: 'M8 8h8a4 4 0 0 1 0 8H8a4 4 0 0 1 0-8zM16 10.500a1.500 1.500 0 1 0 0 3 1.500 1.500 0 0 0 0-3z',
  mpt: 'M5 5h14M5 12h9M5 19h5M18 10v9M15.500 16.500 18 19l2.500-2.500', end: 'M5 19h14M12 15V5M8.500 8.500 12 5l3.500 3.500', star: 'M12 4l2.400 5 5.600.700-4.100 3.800 1.100 5.500-5-2.800-5 2.800 1.100-5.500L4 9.700 9.600 9z',
};
export const Icon = ({ n, s = 20 }) => html`<svg class="icon" width=${s} height=${s} viewBox="0 0 24 24" aria-hidden="true"><path d=${ICONS[n]} fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" /></svg>`;
export const PROFILE_ICONS = ['keyboard', 'bolt', 'gamepad', 'star', 'macro', 'rgb'];
export const Badge = ({ p, s = 40 }) => html`<span class="badge" style=${`--b:${p.color};width:${s}px;height:${s}px`}><${Icon} n=${PROFILE_ICONS.includes(p.icon) ? p.icon : 'keyboard'} s=${s * 0.55} /></span>`;

// ---------- basic controls ----------
export const Button = ({ kind = '', icon, children, ...r }) => html`<button type="button" class=${'btn ' + kind} ...${r}>${icon && html`<${Icon} n=${icon} s="18" />`}${children}</button>`;
export const Toggle = ({ on, onChange, label, disabled }) => html`<button type="button" role="switch" aria-checked=${!!on} aria-label=${label} class="toggle" disabled=${disabled} onClick=${() => onChange(!on)}><i /><${Icon} n=${on ? 'check' : 'x'} s="14" /></button>`;
export const Help = ({ children }) => html`<span class="help" tabindex="0" aria-label="Help"><${Icon} n="help" s="17" /><span role="tooltip">${children}</span></span>`;
export const Panel = ({ title, right, explain, children, off, ...r }) => html`<section class=${'panel ' + (off ? 'off' : '') + ' ' + (r.class ?? '')} >${title && html`<header><h3>${title}</h3>${explain}<span class="spacer" /><span class="right" inert=${off || undefined}>${right}</span></header>`}<div class="body" inert=${off || undefined}>${children}</div></section>`;
export const Note = ({ children, warn }) => html`<div class=${'note ' + (warn ? 'warn' : '')}><${Icon} n="info" s="20" /><p>${children}</p></div>`;
export const Row = ({ label, children, help, explain }) => html`<div class="row"><span>${label}${help && html` <${Help}>${help}<//>`} ${explain}</span>${children}</div>`;
export const Select = ({ value, options, onChange, label }) => html`<span class="select"><select aria-label=${label} value=${String(value)} onChange=${e => onChange(options.find(([v]) => String(v) === e.target.value)[0])}>${options.map(([v, n]) => html`<option value=${String(v)} selected=${v === value}>${n}</option>`)}</select><${Icon} n="down" s="18" /></span>`;
export const Tabs = ({ value, options, onChange }) => html`<div class="tabs" role="tablist">${options.map(([v, n]) => html`<button type="button" role="tab" aria-selected=${v === value} onClick=${() => onChange(v)}>${n}</button>`)}</div>`;

/** Number box that accepts free typing and settles on a valid value when left. */
export function Num({ value, min, max, step = 0.01, digits = 2, onChange, unit, label, mixed }) {
  const [text, set] = useState(null);
  const commit = t => { set(null); const v = parseFloat(String(t).replace(',', '.')); if (Number.isFinite(v)) onChange(+Math.min(max, Math.max(min, Math.round(v / step) * step)).toFixed(digits)); };
  return html`<label class="num"><input aria-label=${label} inputmode="decimal" value=${text ?? (mixed ? '' : value.toFixed(digits))} placeholder=${mixed ? 'mixed' : ''}
    onInput=${e => set(e.target.value)} onBlur=${e => text !== null && commit(e.target.value)} onFocus=${e => e.target.select()}
    onKeyDown=${e => { if (e.key === 'Enter') commit(e.target.value); if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); commit(value + (e.key === 'ArrowUp' ? step : -step)); } }} />${unit && html`<span>${unit}</span>`}</label>`;
}
export const Slider = ({ value, min, max, step = 1, onChange, label, vertical, ends }) => html`<div class=${'slider ' + (vertical ? 'vertical' : '')}>
  <input type="range" aria-label=${label} min=${min} max=${max} step=${step} value=${value} style=${`--p:${(Math.min(max, Math.max(min, value)) - min) / (max - min) * 100}%`} onInput=${e => onChange(+e.target.value)} />
  ${ends && html`<div class="ends"><b>${ends[0]}</b><b>${ends[1]}</b></div>`}</div>`;
/** Label, slider and value, as used by the effect settings. */
export const Param = ({ label, shown, unit, ...r }) => html`<div class="param"><div><span>${label}</span><b>${shown ?? r.value}${unit && html` <small>${unit}</small>`}</b></div><${Slider} label=${label} ...${r} /></div>`;

export function Menu({ items, icon = 'dots', label = 'More', children, wide }) {
  const [open, set] = useState(false);
  const ref = useRef();
  useEffect(() => {
    if (!open) return undefined;
    const close = e => { if (!ref.current?.contains(e.target)) set(false); };
    const esc = e => { if (e.key === 'Escape') set(false); };
    addEventListener('pointerdown', close, true); addEventListener('keydown', esc);
    return () => { removeEventListener('pointerdown', close, true); removeEventListener('keydown', esc); };
  }, [open]);
  return html`<span class="menu" ref=${ref}><button type="button" class=${children ? 'menu-open' : 'iconbtn'} aria-label=${children ? undefined : label} aria-haspopup="menu" aria-expanded=${open} onClick=${e => { e.stopPropagation(); set(!open); }}>${children ?? html`<${Icon} n=${icon} />`}</button>
    ${open && html`<div role="menu" class=${wide ? 'wide' : ''}>${items.filter(Boolean).map(i => html`<button type="button" role="menuitem" class=${i.bad ? 'bad' : i.on ? 'on' : ''} onClick=${e => { e.stopPropagation(); set(false); i.run(); }}>${i.icon && html`<${Icon} n=${i.icon} s="18" />`}${i.badge}<span>${i.name}</span>${i.note && html`<small>${i.note}</small>`}</button>`)}</div>`}</span>`;
}
export function Modal() {
  const { modal: m } = useStore();
  const ref = useRef();
  useLayoutEffect(() => { if (m) { ref.current.showModal(); ref.current.querySelector('input, .yellow')?.focus(); } }, [m]);
  if (!m) return null;
  const done = f => { ref.current.close(); touch({ modal: null }); f?.(); };
  return html`<dialog ref=${ref} onCancel=${e => { e.preventDefault(); done(m.onNo); }}><form method="dialog" onSubmit=${e => { e.preventDefault(); const v = new FormData(e.target); done(() => m.onYes?.(v)); }}>
    <h3>${m.title}</h3>${typeof m.body === 'string' ? html`<p>${m.body}</p>` : m.body}
    <footer>${m.onYes && html`<${Button} onClick=${() => done(m.onNo)}>Cancel<//>`}<button class=${'btn ' + (m.bad ? 'red' : 'yellow')}>${m.yes ?? 'OK'}</button></footer></form></dialog>`;
}

// ---------- the keyboard ----------
const LEGEND = Object.fromEntries(KEYS.map(k => [k.pos, k.label]));
/**
 * @param tone 'plain' | 'purple' | 'rgb'
 * @param face pos => {label?, top?, note?, color?, on?}
 * @param paint frame function for moving lights: (seconds) => {pos: [r, g, b]}
 */
export function Board({ unit = 46, tone = 'plain', face = () => ({}), paint, fps = 60, select = true, selected = S.sel, onPick, onDropKey, onClear, dragFrom }) {
  const ref = useRef();
  const drag = useRef(null);
  useEffect(() => {
    if (!paint) return undefined;
    // The colours go on one canvas below the keys. Colouring the keys themselves would make the browser
    // draw 68 labels again for every picture.
    const canvas = ref.current.querySelector('canvas'), g = canvas.getContext('2d');
    const labels = new Map([...ref.current.querySelectorAll('[data-pos]')].map(el => [+el.dataset.pos, el]));
    const shown = new Map();
    let id, timer, size = 0;
    const draw = t => {
      // At half speed the page sleeps in between, instead of waking up for every screen refresh.
      // Behind another window it waits. The keyboard itself keeps playing the effect.
      if (!document.hasFocus()) timer = setTimeout(() => { id = requestAnimationFrame(draw); }, 400);
      else if (fps < 60) timer = setTimeout(() => { id = requestAnimationFrame(draw); }, 1000 / fps - 4); else id = requestAnimationFrame(draw);
      const box = canvas.clientWidth, d = devicePixelRatio, u = box / COLS * d;
      if (box * d !== size) { size = box * d; canvas.width = size; canvas.height = size / COLS * 5; shown.clear(); }
      const f = paint(t / 1000);
      for (const k of KEYS) {
        const c = f[k.pos], was = shown.get(k.pos);
        if (was && was[0] === c[0] && was[1] === c[1] && was[2] === c[2]) continue;
        shown.set(k.pos, c);
        g.fillStyle = `rgb(${c})`;
        g.beginPath(); g.roundRect(k.x * u, k.y * u, k.w * u - 2 * d, u - 2 * d, 3 * d); g.fill();
        const light = isLight(c);
        if (!was || light !== isLight(was)) labels.get(k.pos).classList.toggle('light', light);
      }
    };
    id = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(id); clearTimeout(timer); };
  }, [paint, fps]);
  useEffect(() => {
    // Follow the whole line since the last event, because a quick drag jumps over keys.
    const move = e => {
      const d = drag.current;
      if (!d) return;
      const r = ref.current.querySelector('.board').getBoundingClientRect();
      const at = [(e.clientX - r.left) / r.width * COLS, (e.clientY - r.top) / r.height * 5];
      const n = Math.max(1, Math.ceil(Math.hypot(at[0] - d.at[0], at[1] - d.at[1]) * 4));
      const sel = new Set(S.sel);
      for (let i = 1; i <= n; i++) {
        const [x, y] = [0, 1].map(j => d.at[j] + (at[j] - d.at[j]) * i / n);
        const k = KEYS.find(q => x >= q.x && x < q.x + q.w && y >= q.y && y < q.y + 1);
        if (k) { if (d.on) sel.add(k.pos); else sel.delete(k.pos); }
      }
      d.at = at;
      if (sel.size !== S.sel.size) touch({ sel });
    };
    const up = () => { drag.current = null; };
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
    return () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); };
  }, []);
  const set = (p, on) => { const sel = new Set(S.sel); if (on) sel.add(p); else sel.delete(p); touch({ sel }); };
  return html`<div class=${`case tone-${tone} ${paint ? 'painted' : ''}`} style=${`--u:${unit}px`} ref=${ref}><div class="board" style=${`width:calc(${COLS} * var(--size));height:calc(5 * var(--size))`}>${paint && html`<canvas aria-hidden="true" />`}
    ${KEYS.map(k => {
      const f = face(k.pos) ?? {};
      const label = f.label ?? LEGEND[k.pos];
      return html`<button type="button" key=${k.pos} data-pos=${k.pos} class=${`key ${selected.has(k.pos) && select ? 'sel' : ''} ${f.on ? 'on' : ''} ${f.color && !paint && isLight(rgb(f.color)) ? 'light' : ''} ${/^[↑↓←→]$/.test(label) ? 'arrow' : ''} ${label.length > 7 && k.w < 2 ? 'tiny' : ''}`}
        aria-pressed=${select ? selected.has(k.pos) : undefined} aria-label=${`${LEGEND[k.pos]} key${f.top ? `, ${f.top}` : ''}${f.label !== undefined && f.label !== LEGEND[k.pos] ? `, set to ${f.label || 'nothing'}` : ''}`}
        style=${`left:calc(${k.x} * var(--size));top:calc(${k.y} * var(--size));width:calc(${k.w} * var(--size) - 2px);${f.color && !paint ? `--k:${f.color}` : ''}`} draggable=${!!dragFrom}
        onDragStart=${dragFrom && (e => e.dataTransfer.setData('text/plain', JSON.stringify(dragFrom(k.pos))))}
        onPointerDown=${e => { if (e.button || dragFrom || onPick) return; const on = !S.sel.has(k.pos); drag.current = { on, at: [k.x + k.w / 2, k.y + 0.5] }; set(k.pos, on); }}
        onClick=${e => { if (onPick) onPick(k.pos); else if (dragFrom || e.detail === 0) set(k.pos, !S.sel.has(k.pos)); }}
        onContextMenu=${onClear && (e => { e.preventDefault(); onClear(k.pos); })}
        onDragOver=${onDropKey && (e => { e.preventDefault(); e.currentTarget.classList.add('over'); })} onDragLeave=${onDropKey && (e => e.currentTarget.classList.remove('over'))}
        onDrop=${onDropKey && (e => { e.preventDefault(); e.currentTarget.classList.remove('over'); try { onDropKey(k.pos, JSON.parse(e.dataTransfer.getData('text/plain'))); } catch { /* something else was dropped */ } })}>
        ${f.top && html`<em>${f.top}</em>`}<span>${label}</span>${f.note && html`<i>${f.note}</i>`}</button>`;
    })}</div></div>`;
}
export const SelectionBar = ({ children }) => html`<div class="selbar">${children}<${Button} kind="small" onClick=${() => touch({ sel: new Set(KEYS.map(k => k.pos)) })}>Select all keys<//><${Button} kind="small" disabled=${!S.sel.size} onClick=${() => touch({ sel: new Set() })}>Discard selection<//></div>`;
export const Count = ({ what }) => html`<p class="count">${S.sel.size ? `${S.sel.size} ${S.sel.size === 1 ? 'key' : 'keys'} selected` : `To adjust ${what}, please select one or more keys first`}</p>`;

/** Cutaway of a magnetic switch. The stem sinks with `mm`. */
export function Switch({ mm = 0, travel = 3.4, mark }) {
  const d = Math.min(1, mm / travel) * 26;
  const m = mark === undefined ? null : 34 + Math.min(1, mark / travel) * 26;
  const coils = useMemo(() => Array.from({ length: 6 }, (_, i) => i), []);
  return html`<svg class="switch" viewBox="0 0 120 130" role="img" aria-label="Switch cutaway">
    <g transform=${`translate(0 ${d})`}><path d="M52 6h16v10h8v22H44V16h8z" fill="#57b8a0" /><path d="M52 6h16v4H52z" fill="#8fdcc8" /><path d="M54 38h12v34H54z" fill="#3f927e" /><rect x="55" y="60" width="10" height="12" rx="1.500" fill="#d7dce1" /></g>
    ${coils.map(i => html`<path d=${`M40 ${76 + d * 0.6 + i * (40 - d * 0.6) / 6}l40 3`} stroke="#9aa3ad" stroke-width="2.200" stroke-linecap="round" />`)}
    <path d="M22 44h20v10h36V44h20l6 62H16z" fill="#c9d0d6" fill-opacity=".16" stroke="#8d969f" stroke-width="1.500" /><path d="M18 104h84v14H18z" fill="#4a5056" /><path d="M34 118v9M86 118v9" stroke="#c6a24a" stroke-width="4" />
    ${m !== null && html`<path d=${`M10 ${m}h24M86 ${m}h24`} stroke="#ffd45c" stroke-width="2" stroke-dasharray="4 3" />`}</svg>`;
}

// The accent colour. The browser part keeps it by itself, so it is there before a keyboard is.
import { needHex, rgb } from './color.js';

const KEPT = 'mewtility-accent';
export const ACCENTS = [['Purple', '#a98ff0'], ['Blue', '#6ea8ff'], ['Teal', '#4fcfc0'], ['Green', '#82d17c'], ['Yellow', '#ffd45c'], ['Orange', '#ffa05c'], ['Red', '#ff7a7a'], ['Pink', '#f58cc8']];

const PANEL = [0x22, 0x24, 0x26], DARK = '#17131f';
const light = c => c.map(v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
/** How well two colours can be told apart, from 1 to 21 (WCAG). */
export const contrast = (a, b) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
/** The colour itself, or the first lighter shade of it that stands out enough on the panels. */
const lift = (c, need) => { for (let i = 0; ; i++) { const m = c.map(v => v + (255 - v) * i / 20); if (contrast(m, PANEL) >= need) return m; } };
export function shades(hex) {
  const accent = lift(rgb(hex), 1.7);
  return { '--accent': needHex(accent), '--ink': needHex(lift(rgb(hex), 4.5)), '--onaccent': contrast(accent, rgb(DARK)) >= contrast(accent, [255, 255, 255]) ? DARK : '#ffffff' };
}
export function readAccent() { const c = localStorage.getItem(KEPT); return /^#[0-9a-f]{6}$/.test(c) ? c : ACCENTS[0][1]; }
export function showAccent(hex) { for (const [k, v] of Object.entries(shades(hex))) document.documentElement.style.setProperty(k, v); }
export function keepAccent(hex) { localStorage.setItem(KEPT, hex); showAccent(hex); }

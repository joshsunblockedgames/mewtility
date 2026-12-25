import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const root = pathToFileURL(process.argv[2] + '/');
const { KEYS, POSITIONS } = await import(new URL('core/layout.js', root));
const { LightEngine, baseEffect, BASES, LAYERS, EFFECTS } = await import(new URL('core/effects.js', root));
const P = await import(new URL('core/protocol.js', root));
const { newProfile, toSlot, presetColors } = await import(new URL('core/profile.js', root));
const { KeyState, DeeperWins } = await import(new URL('core/keylogic.js', root));
const { padReport, PAD_INPUTS } = await import(new URL('core/gamepad.js', root));
const { MODELS } = await import(new URL('core/models.js', root));
// models.rs
writeFileSync(new URL('native/src/models.rs', root), `//! The keyboards mewtility knows. Generated from core/models.js by scripts/fixtures.mjs.
/// The ID a keyboard reports, and its name.
pub const MODELS: [(&str, &str); ${MODELS.length}] = [
${MODELS.map(m => `    ("${m.id}", "${m.name}"),`).join('\n')}
];
`);
// layout.rs
const by = [...KEYS].sort((a, b) => a.pos - b.pos); // ascending position: the order colours are sent in
const f = n => (Number.isInteger(n) ? n + '.0' : String(n));
writeFileSync(new URL('native/src/layout.rs', root), `//! The 68 keys in ascending firmware position. Generated from core/layout.js by scripts/fixtures.mjs.
pub struct Key { pub pos: u16, pub w: f64, pub cx: f64, pub cy: f64 }
const fn k(pos: u16, w: f64, cx: f64, cy: f64) -> Key { Key { pos, w, cx, cy } }
pub const N: usize = ${by.length};
#[rustfmt::skip]
pub static KEYS: [Key; N] = [
${Array.from({ length: Math.ceil(by.length / 4) }, (_, i) => '    ' + by.slice(i * 4, i * 4 + 4).map(q => `k(${q.pos}, ${f(q.w)}, ${f(q.cx)}, ${f(q.cy)}),`).join(' ')).join('\n')}
];
/** Reading order, used when asking the keyboard for its settings. */
pub static READING: [u16; N] = [${POSITIONS.join(', ')}];
/** Indexes of 1 to 0 on the number row. */
pub static NUMBER_ROW: [usize; 10] = [${KEYS.filter(q => /^Digit/.test(q.code)).map(q => by.indexOf(q)).join(', ')}];
/** Indexes of the left, down and right arrows. */
pub static RGB_ARROWS: [usize; 3] = [${['ArrowLeft', 'ArrowDown', 'ArrowRight'].map(c => by.findIndex(q => q.code === c)).join(', ')}];
pub fn index(pos: u16) -> Option<usize> { KEYS.binary_search_by_key(&pos, |k| k.pos).ok() }
`.replace(/\/\*\*(.*?)\*\//g, '///$1').replace(/\/\/\/(.*?) $/gm, '///$1'));
// effect fixtures
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const variants = type => { const out = [baseEffect(type)]; for (let i = 0; i < 3; i++) out.push(baseEffect(type, Object.fromEntries(EFFECTS[type].params.map(p => [p.key, p.options ? p.options[Math.floor(rnd() * p.options.length)] : p.color ? '#' + Math.floor(rnd() * 0xffffff).toString(16).padStart(6, '0') : p.max !== undefined ? Math.round(p.min + rnd() * (p.max - p.min)) : rnd() < 0.5])))); return out; };
const cases = [];
const realRandom = Math.random; Math.random = () => 0.25;
const add = (base, fx, bright = 1) => {
  const lighting = { engine: 'effects', brightness: bright, colors: presetColors('Miami FPS'), base, fx };
  const e = new LightEngine(lighting);
  const press = [[30, 1, true], [45, 1.1, true], [30, 1.25, false], [49, 1.3, true], [45, 1.5, false], [49, 1.9, false]];
  const travel = { 30: 0.4, 45: 0.9, 76: 0.5, 75: 0.25, 77: 1, 49: 0.03 };
  let i = 0; const frames = [];
  for (const t of [0.5, 1.12, 1.4, 1.77, 3.3]) { while (i < press.length && press[i][1] <= t) e.key(press[i][0], press[i][2], press[i++][1]); const d = t > 1 && t < 3 ? travel : {}; const o = e.frame(t, d); frames.push({ t, travel: d, rgb: by.map(q => o[q.pos]) }); }
  cases.push({ lighting, press, frames });
};
for (const b of BASES) for (const v of variants(b)) add(v, []);
for (const l of LAYERS) for (const v of variants(l)) add(baseEffect('Static'), [v]);
add(baseEffect('Wave'), [baseEffect('Ripple'), baseEffect('Breath')], 0.6);
Math.random = realRandom;
// live frame packing, including the merge above 32 colours
const live = [1, 9, 20, 68].map(n => { const map = Object.fromEntries(by.map((q, i) => [q.pos, n === 68 ? [Math.floor(rnd() * 256), Math.floor(rnd() * 256), i % 9 ? 40 : 0] : [i % n * 3, 10, 200 - i % n]])); return { rgb: by.map(q => map[q.pos]), packets: P.liveFrames(map).map(p => [...p]) }; });
// advanced keys and macros
const adv = [
  { type: 'TGL', keys: [30], action: 26, delay: 200 }, { type: 'MT', keys: [31], hold: 0x20000, tap: 8, delay: 180 },
  { type: 'DKS', keys: [32], depths: [1, 2.7, 2.6, 0.9], actions: [{ key: 21, steps: [6, 4, 12, 0] }, { key: 0x20000, steps: [10, 0, 0, 10] }, { key: 0, steps: [0, 0, 0, 0] }, { key: 0, steps: [0, 0, 0, 0] }] },
  { type: 'SOCD', keys: [43, 45], mode: 1 }, { type: 'MPT', keys: [33], points: [{ key: 23, mm: 0.6 }, { key: 0, mm: 1.4 }, { key: 5, mm: 2.4 }] }, { type: 'END', keys: [34], action: 28 },
].map(a => ({ a, packet: [...P.encodeAdvanced(a)] }));
const macros = [{ name: 'Héllo', repeat: 1, steps: [{ kind: 'key', key: 11, up: false, delay: 0 }, { kind: 'mod', key: 2, up: true, delay: 70000 }, { kind: 'mouse', key: 1, up: false, delay: 33.4 }] }, { name: 'B', steps: [] }];
// key logic
const track = Array.from({ length: 400 }, (_, i) => +Math.max(0, 1.7 + 1.7 * Math.sin(i / 9) * Math.cos(i / 31)).toFixed(3));
const logic = [[1.6, false, 0.4, 0.4, false, 0.1, 0.1], [0.8, true, 0.3, 0.2, false, 0.1, 0.1], [0.8, true, 0.3, 0.3, true, 0.75, 0.2]].map(([actuation, on, press, release, dz, top, bottom]) => { const s = new KeyState(); return { set: { actuation, on, press, release, dz, top, bottom }, down: track.map(m => s.update(m, { actuation, rapid: { on, press, release }, deadzone: { on: dz, top, bottom } }, 3) ? 1 : 0) }; });
const pairTrack = Array.from({ length: 300 }, (_, i) => [1.5 + 1.5 * Math.sin(i / 13), 1.5 + 1.5 * Math.cos(i / 17)].map(v => +v.toFixed(2)));
const dw = new DeeperWins(43, 45);
const pair = pairTrack.map(([a, b]) => dw.update({ mm: a, pressed: a > 1 }, { mm: b, pressed: b > 1 }).map(e => [e.key, e.down ? 1 : 0]));
const pads = [0, 1, 2, 3].map(n => { const g = { ...newProfile().gamepad, on: true, square: n === 1, snappy: n !== 2, curve: n === 3 ? [[0, 0], [0.3, 0.7], [1, 1]] : [[0, 0], [1, 1]], bind: Object.fromEntries(by.slice(0, PAD_INPUTS.length).map((q, i) => [q.pos, PAD_INPUTS[i]])) }; const travel = Object.fromEntries(by.slice(0, PAD_INPUTS.length).map((q, i) => [q.pos, { mm: +((i * 0.37 + n * 0.5) % 3).toFixed(2), pressed: (i + n) % 3 === 0 }])); return { g, travel, report: padReport(g, travel) }; });
writeFileSync(new URL('native/tests/fixtures.json', root), JSON.stringify({ cases, live, adv, macros, blob: P.macroBlob(macros), track, logic, pairTrack, pair, pads }));
console.log(cases.length, 'effect cases');

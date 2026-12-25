// Plain explanations of the settings that need one, each with a small moving picture. The pictures
// are worked out with the same key logic the driver uses (core/keylogic.js), and with the settings of
// the selected key where there is one.
import { html, useEffect, useLayoutEffect, useMemo, useRef } from 'htm/preact/standalone';
import { KeyState, DeeperWins, rapidDeadzone } from '../core/keylogic.js';
import { BY_POS } from '../core/layout.js';
import { S, active, touch, travelMax, useStore } from './store.js';
import { Button, Icon, Note } from './ui.js';

// ---------- pictures ----------
const N = 300;
const TIME = Array.from({ length: N }, (_, i) => i / (N - 1));
/** A finger's movement through [time, millimetres] points, slowing down at each one. */
const move = (...pts) => TIME.map(t => {
  const i = Math.max(0, pts.findLastIndex(p => p[0] <= t));
  const [[t0, a], [t1, b]] = [pts[i], pts[i + 1] ?? pts[i]];
  const u = t1 > t0 ? Math.min(1, Math.max(0, (t - t0) / (t1 - t0))) : 1;
  return a + (b - a) * u * u * (3 - 2 * u);
});
const press = (path, o, travel) => { const k = new KeyState(); return path.map(mm => k.update(mm, { actuation: 1.5, rapid: { on: false, press: 0.4, release: 0.4 }, deadzone: { on: false, top: 0, bottom: 0 }, ...o }, travel)); };
const during = (a, b) => TIME.map(t => t >= a && t < b);
const rapidOn = (p, r = p) => ({ on: true, press: p, release: r });

const WARN = 'Counter-Strike 2 kicks players from official servers for this, and other games may have similar rules.';
/** Each `figure` gets the selected key's own settings, or sensible examples. */
export const TOPICS = {
  actuation: {
    title: 'Actuation point', group: 'Keys',
    what: 'The depth at which a key counts as pressed. At 0.5 mm a light touch is enough. At 2.5 mm you have to press on purpose.',
    when: 'Go lower for keys that must react fast, such as WASD. Go higher if you keep pressing keys by accident.',
    start: '1.5 mm for typing. For movement keys, try 0.8 mm and lower it until you notice accidental presses.',
    figure: k => { const p = move([0, 0], [0.12, 0], [0.4, k.travel], [0.58, k.travel], [0.88, 0]); return { tracks: [p], lines: [[k.actuation, 'Actuation point']], outputs: [['Pressed', press(p, { actuation: k.actuation }, k.travel)]] }; },
  },
  rapid: {
    title: 'Rapid Trigger', group: 'Keys',
    what: 'Normally a key is released only when it rises above the actuation point. With Rapid Trigger it is released as soon as you lift your finger a little, and pressed again as soon as you push down a little, at any depth.',
    when: 'Shooters, where letting go of a movement key sooner means you stop sooner. You will not need it for typing.',
    start: '0.4 mm. Go lower if the key reacts too late. Go higher if it lets go while you are still holding it.',
    figure: k => { const p = move([0, 0], [0.18, 2.6], [0.32, 1.8], [0.44, 2.7], [0.58, 1.8], [0.7, 2.8], [0.92, 0]); return { tracks: [p], lines: [[k.actuation, 'Actuation point']], outputs: [['Normal', press(p, { actuation: k.actuation }, k.travel)], ['Rapid Trigger', press(p, { actuation: k.actuation, rapid: rapidOn(k.press) }, k.travel)]] }; },
  },
  split: {
    title: 'Split sensitivity', group: 'Keys',
    what: 'Rapid Trigger uses one distance for both directions. With split on you set two: how far you lift before the key is released, and how far you push before it is pressed again.',
    when: 'When releases feel right but the key presses itself again too easily, or the other way round.',
    start: '0.2 mm to release and 0.4 mm to press. Run test 2 under Settings, Keyboard Check first. It finds out which of the two your keyboard stores first.',
    figure: k => { const p = move([0, 0], [0.18, 2.4], [0.3, 2.1], [0.4, 2.4], [0.5, 2.1], [0.66, 2.9], [0.9, 0]); return { tracks: [p], outputs: [['0.2 both ways', press(p, { rapid: rapidOn(0.2) }, k.travel)], ['0.2 up, 0.5 down', press(p, { rapid: rapidOn(0.5, 0.2) }, k.travel)]] }; },
  },
  continuous: {
    title: 'Continuous Rapid Trigger', group: 'Keys',
    what: 'Decides where Rapid Trigger stops on the way up. With this off it stops at the actuation point, so the next press has to reach that point again. With this on it keeps going until the key is all the way up.',
    when: 'Turn it on to tap one key very fast with tiny movements. Leave it off if light touches near the top press the key.',
    start: 'Off.',
    figure: k => {
      const p = move([0, 0], [0.16, 2.4], [0.32, 0.4], [0.42, 1.1], [0.52, 0.4], [0.62, 1.1], [0.72, 0.4], [0.82, 1.1], [0.95, 0]);
      const one = c => press(p, { rapid: rapidOn(0.4), deadzone: rapidDeadzone({ on: false, top: 0, bottom: 0 }, 1.5, rapidOn(0.4), c, k.travel) }, k.travel);
      return { tracks: [p], lines: [[1.5, 'Actuation point']], outputs: [['Off', one(false)], ['On', one(true)]] };
    },
  },
  deadzones: {
    title: 'Dead zones', group: 'Keys',
    what: 'Movement the keyboard ignores at the very top and the very bottom of a key. The top zone keeps a resting finger from pressing the key. The bottom zone keeps the key pressed while you hold it all the way down, even if your finger trembles.',
    when: 'With a very low actuation point or a very short Rapid Trigger distance.',
    start: '0.1 mm at both ends. Add 0.05 mm at a time if a key still flickers.',
    figure: k => {
      const e = k.travel, p = move([0, 0], [0.07, 0.24], [0.12, 0.03], [0.17, 0.24], [0.22, 0], [0.38, e], [0.45, e - 0.2], [0.52, e], [0.59, e - 0.2], [0.66, e], [0.86, 0]);
      const one = on => press(p, { actuation: 0.15, rapid: rapidOn(0.1), deadzone: { on, top: 0.35, bottom: 0.35 } }, e);
      return { tracks: [p], lines: [[0.35, 'Top zone'], [e - 0.35, 'Bottom zone']], outputs: [['Without', one(false)], ['With zones', one(true)]] };
    },
  },
  tachyon: {
    title: 'Tachyon Mode', group: 'Keyboard',
    what: 'Cuts the delay as far as this keyboard can. It raises the polling rate to 8000 Hz, which saves up to 0.9 ms compared with 1000 Hz, and turns the lights off.',
    when: 'Competitive games on a fast PC. Most people cannot feel the difference, and handling 8000 reports a second costs the PC some processor time.',
    start: 'Off. Turn it on in one gaming profile and compare.', figure: () => reports(),
  },
  polling: {
    title: 'Polling rate', group: 'Keyboard',
    what: 'How many times per second the keyboard tells the PC which keys are down. At 1000 Hz a key press waits up to 1 ms for its turn. At 8000 Hz it waits up to 0.125 ms.',
    when: 'Go above 1000 Hz for competitive games on a fast PC. Go back down if a game stutters or the keyboard drops out.',
    start: '1000 Hz.', figure: () => reports(),
  },
  debounce: {
    title: 'Debounce filter', group: 'Keyboard',
    what: 'A key can flicker between pressed and released for a moment while you let it go. This filter ignores the flicker.',
    when: 'If one press sometimes types a letter twice. Filters like this can add a little delay.',
    start: 'Off.',
    figure: () => ({ outputs: [['Switch', TIME.map(t => (t > 0.2 && t < 0.6) || (t > 0.63 && t < 0.65) || (t > 0.68 && t < 0.69))], ['With the filter', during(0.2, 0.7)]] }),
  },
  calibration: {
    title: 'Calibration', group: 'Keyboard',
    what: 'The keyboard measures depth with a magnet in every switch, and no two switches read exactly the same. Calibration tells it where the top and bottom of each key are. The automatic kind keeps adjusting while you type. The manual kind measures every key again in one go.',
    when: 'Calibrate by hand after you swap switches, or when a key shows the wrong depth on the Actuation Point page.',
    start: 'Leave the automatic kind on. Calibrate by hand only when something is off, because the old measurements cannot be restored.',
  },
  RS: {
    title: 'Rappy Snappy', group: 'Advanced keys', warn: WARN,
    what: 'Watches two keys, usually A and D. While you hold both, only the one you press deeper counts. You can keep both fingers down and change direction by pressing one of them harder.',
    when: 'Games in which you move left and right quickly.',
    start: 'A and D, in a profile of its own.',
    figure: k => {
      const a = move([0, 0], [0.14, 2.6], [0.32, 1.7], [0.5, 1.7], [0.64, 2.9], [0.88, 0]), d = move([0, 0], [0.22, 0], [0.38, 2.7], [0.5, 2.7], [0.66, 1.6], [0.78, 0]);
      const [x, y] = [press(a, {}, k.travel), press(d, {}, k.travel)], w = new DeeperWins(1, 2);
      const out = TIME.map((_, i) => { w.update({ mm: a[i], pressed: x[i] }, { mm: d[i], pressed: y[i] }); return x[i] && y[i] ? w.sent : x[i] ? 1 : y[i] ? 2 : 0; });
      return { tracks: [a, d], outputs: [['A', out.map(v => v === 1)], ['D', out.map(v => v === 2), 1]] };
    },
  },
  SOCD: {
    title: 'Snappy Tappy (SOCD)', group: 'Advanced keys', warn: WARN,
    what: 'SOCD is short for simultaneous opposing cardinal directions, such as left and right held together. Most games then leave you standing still. Snappy Tappy picks the one key that the game gets to see.',
    when: 'Quick changes of direction, without having to lift the first finger in time.',
    start: 'Last input. The key you pressed last wins, and the other one takes over again when you let go.',
    figure: k => {
      const a = move([0, 0], [0.14, 2.8], [0.76, 2.8], [0.9, 0]), d = move([0, 0], [0.3, 0], [0.4, 2.8], [0.54, 2.8], [0.64, 0]);
      const [x, y] = [press(a, {}, k.travel), press(d, {}, k.travel)];
      return { tracks: [a, d], outputs: [['A', x.map((v, i) => v && !y[i])], ['D', y, 1]] };
    },
  },
  DKS: {
    title: 'Dynamic Keystroke (DKS)', group: 'Advanced keys',
    what: 'Puts up to four actions on one key and ties them to four moments: Press on the way down, Bottom out, Lift when it starts to rise, and Release near the top.',
    when: 'For example, walk with a light press of W and sprint by pushing it all the way down.',
    start: 'Put W on the first row and drag from Press to Release. Put Shift on the second row and drag from Bottom out to Lift.',
    figure: k => { const p = move([0, 0], [0.16, 1.5], [0.32, 1.5], [0.46, k.travel], [0.64, k.travel], [0.88, 0]), low = k.travel - 0.4; return { tracks: [p], lines: [[1, 'Press and Release'], [low, 'Bottom out and Lift']], outputs: [['W', p.map(v => v >= 1)], ['Shift', p.map(v => v >= low), 1]] }; },
  },
  MT: {
    title: 'Mod Tap', group: 'Advanced keys',
    what: 'One key with two jobs. A quick tap sends the first one, and holding the key sends the second.',
    when: 'To get more out of a small keyboard. Caps Lock can be Esc when you tap it and Ctrl when you hold it.',
    start: '200 ms. Raise it if fast typing sets off the hold action.',
    figure: k => { const p = move([0, 0], [0.08, 0], [0.13, 3], [0.17, 3], [0.22, 0], [0.42, 0], [0.47, 3], [0.84, 3], [0.89, 0]); return { tracks: [p], lines: [[1.5, 'Actuation point']], outputs: [['Tap: Esc', during(0.2, 0.24)], ['Hold: Ctrl', press(p, {}, k.travel).map((v, i) => v && TIME[i] > 0.6), 1]] }; },
  },
  TGL: {
    title: 'Toggle Key', group: 'Advanced keys',
    what: 'Tap the key and it stays pressed until you tap it again. Hold it longer than the set time and it works like a normal key.',
    when: 'Walking or crouching for a long time without holding a key down.',
    start: '200 ms.',
    figure: () => { const p = move([0, 0], [0.1, 0], [0.15, 3], [0.2, 0], [0.66, 0], [0.71, 3], [0.76, 0]); return { tracks: [p], lines: [[1.5, 'Actuation point']], outputs: [['Pressed', during(0.125, 0.685)]] }; },
  },
  MPT: {
    title: 'Multi-Point Trigger (MPT)', group: 'Advanced keys',
    what: 'Up to three actions on one key, each at its own depth. They go off one after another as the key travels down.',
    when: 'Actions you always do in the same order.',
    start: 'Keep the depths at least 0.5 mm apart, so that you can stop between them.',
    figure: () => { const p = move([0, 0], [0.08, 0], [0.6, 3], [0.86, 0]), at = [0.6, 1.4, 2.4]; const hit = mm => { const i = p.findIndex(v => v >= mm); return TIME.map((_, n) => n >= i && n < i + 9); }; return { tracks: [p], lines: at.map((v, i) => [v, `Action ${i + 1}`]), outputs: at.map((v, i) => [`Action ${i + 1}`, hit(v)]) }; },
  },
  END: {
    title: 'Release Key (END)', group: 'Advanced keys',
    what: 'Sends a key when you let go of this one.',
    when: 'When something should follow by itself, such as switching back to your first weapon after a throw.',
    start: 'Try it on a key you do not type with.',
    figure: k => { const p = move([0, 0], [0.12, 0], [0.24, 3], [0.56, 3], [0.7, 0]), i = press(p, {}, k.travel).lastIndexOf(true); return { tracks: [p], lines: [[1.5, 'Actuation point']], outputs: [['Sent', TIME.map((_, n) => n > i && n < i + 10)]] }; },
  },
  layers: {
    title: 'Layers', group: 'Keys',
    what: 'Each layer gives the keys another set of functions. Hold Fn 1 to use Fn Layer 1, which is where F1 to F12 are. Fn Layer 2 works once you have put Fn 2 on a key.',
    when: 'To reach keys that a 68-key keyboard has no room for.',
    start: 'Change Fn Layer 1 first, and keep one key set to Fn 1.',
  },
  lighting: {
    title: 'Where the lighting runs', group: 'Lighting',
    what: 'Key colours, Keyboard Modes and the light bar are stored on the keyboard, so they work on any computer. The animated effects are drawn on your PC and sent to the keyboard many times a second.',
    when: 'Pick Static or a Keyboard Mode if nothing should run on the PC. Pick effects for anything that reacts to your typing.',
    start: 'The app starts its lighting program only while a saved profile needs it. In the web driver, effects stop when you close the tab.',
  },
  curve: {
    title: 'Analog curve', group: 'Gamepad',
    what: 'Decides how far the stick moves for each depth of the key. On a straight line, half a press moves the stick halfway. Bend the line up and the stick moves sooner. Bend it down and light presses get finer control.',
    when: 'Bend it down for steering in racing games. Bend it up if you have to press too deep to walk at full speed.',
    start: 'A straight line.',
  },
  range: {
    title: 'Analog range', group: 'Gamepad',
    what: 'The part of the key travel that moves the stick. "Starts at" is where the stick begins to move, and "Full at" is where it reaches its end.',
    when: 'Raise "Starts at" if the stick moves while your fingers only rest on the keys. Lower "Full at" if you never reach full speed.',
    start: '0.10 mm and 2.70 mm.',
  },
  square: {
    title: 'Square stick', group: 'Gamepad',
    what: 'A real stick moves in a circle, so on a diagonal each direction reaches only about 70%. With a square stick both reach 100%.',
    when: 'If moving diagonally feels slow. Some games limit it themselves, and then you will see no change.',
    start: 'Off.',
  },
  deeper: {
    title: 'Deeper direction wins', group: 'Gamepad',
    what: 'When you hold two opposite directions, the key you press deeper decides where the stick goes. With this off, one is subtracted from the other, so equal pressure leaves the stick in the middle.',
    when: 'Leave it on for quick changes of direction. Turn it off to balance the stick between two keys.',
    start: 'On.',
  },
  typing: {
    title: 'Keyboard keys and mapping override', group: 'Gamepad',
    what: 'A key that controls the gamepad can also keep typing its letter. "Enable keyboard keys" decides that for all mapped keys. "Mapping override" stops mapped keys from typing even when the first option is on.',
    when: 'Stop the typing if a game keeps switching between keyboard and controller hints.',
    start: 'Keyboard keys on, override off.',
  },
};
/** Four milliseconds of reports at two polling rates, with a key pressed in the middle. */
function reports() {
  const at = 0.52, rate = per => TIME.map(t => (t * 4 / per) % 1 < (per < 0.5 ? 0.3 : 0.05));
  return { outputs: [['Key pressed', during(at, 1.01)], ['1000 Hz', rate(1)], ['8000 Hz', rate(0.125), 1]], span: '4 milliseconds' };
}

const COLORS = ['var(--ink)', '#63a4ff'];
const [W, LEFT, TOP, H, BAR] = [560, 128, 14, 150, 26];
const runs = on => { const out = []; for (let i = 0; i < N; i++) if (on[i] && !on[i - 1]) { let j = i; while (j < N && on[j]) j++; out.push([i, j]); } return out; };
function Figure({ topic, name, id }) {
  const ref = useRef();
  const f = useMemo(() => {
    const p = active(), k = [...S.sel][0];
    const key = k === undefined ? { travel: 3.4, actuation: 1.5, press: 0.4 } : { travel: travelMax(k), actuation: p.actuation[k], press: p.rapid[k].press };
    return { ...topic.figure(key), travel: key.travel };
  }, [id]);
  const h = f.tracks ? H : 0;
  const x = i => LEFT + 8 + i / (N - 1) * (W - LEFT - 16), y = mm => TOP + mm / f.travel * (H - TOP - 10);
  const foot = h + f.outputs.length * BAR + 12;
  useEffect(() => {
    const el = ref.current, head = el.querySelector('.head'), dots = [...el.querySelectorAll('.dot')], names = [...el.querySelectorAll('.out')];
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { head.remove(); dots.forEach(d => d.remove()); return undefined; }
    const t0 = performance.now();
    let raf;
    const step = t => {
      const i = Math.floor((t - t0) / 5000 % 1 * N);
      head.setAttribute('transform', `translate(${x(i)} 0)`);
      dots.forEach((d, n) => d.setAttribute('transform', `translate(${x(i)} ${y(f.tracks[n][i])})`));
      names.forEach((o, n) => o.classList.toggle('lit', !!f.outputs[n][1][i]));
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [f]);
  return html`<svg class="figure" viewBox=${`0 0 ${W} ${foot}`} ref=${ref} role="img" aria-label=${`Diagram for ${name}`}>
    ${f.tracks && html`<text x="8" y=${TOP + 5}>Key up</text><text x="8" y=${H - 8}>All the way down</text>${f.lines?.map(([mm]) => html`<path d=${`M${LEFT} ${y(mm)}H${W - 6}`} stroke="#8a939b" stroke-dasharray="4 4" />`)}
      ${f.tracks.map((p, n) => html`<path d=${'M' + p.map((v, i) => `${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('L')} fill="none" stroke=${COLORS[n]} stroke-width="2.500" stroke-linejoin="round" />`)}${f.lines?.map(([mm, n]) => html`<text class="line" x=${W - 8} y=${y(mm) + (y(mm) < TOP + 16 ? 14 : -5)} text-anchor="end">${n}</text>`)}`}
    ${f.outputs.map(([n, on, c = 0], r) => html`<g class="out" style=${`--c:${COLORS[c]}`}><text x="8" y=${h + r * BAR + 21}>${n}</text><rect x=${LEFT + 8} y=${h + r * BAR + 8} width=${W - LEFT - 16} height="16" rx="3" fill="var(--panel)" />${runs(on).map(([a, b]) => html`<rect class="bar" x=${x(a)} y=${h + r * BAR + 8} width=${Math.max(2, x(b) - x(a))} height="16" rx="3" />`)}</g>`)}
    <g class="head"><path d=${`M0 ${f.tracks ? 6 : 4}V${foot - 8}`} stroke="#ffffff66" /></g>${f.tracks?.map((_, n) => html`<circle class="dot" r="5.500" fill=${COLORS[n]} stroke="var(--well)" stroke-width="2" />`)}</svg>`;
}

// ---------- on the page ----------
/** A question mark that opens the explanation. */
export const Explain = ({ id }) => html`<button type="button" class="explain" title=${`Explain ${TOPICS[id].title}`} aria-label=${`Explain ${TOPICS[id].title}`} onClick=${e => { e.preventDefault(); touch({ explain: id }); }}><${Icon} n="help" s="18" /></button>`;
export function Explanation() {
  const { explain: id } = useStore();
  const ref = useRef();
  useLayoutEffect(() => { if (id) { ref.current.showModal(); ref.current.querySelector('.primary').focus(); } }, [id]);
  if (!id) return null;
  const t = TOPICS[id];
  const k = [...S.sel][0];
  const close = () => { ref.current?.close(); touch({ explain: null }); };
  return html`<dialog class="explanation" ref=${ref} aria-labelledby="explain-title" onCancel=${e => { e.preventDefault(); close(); }} onClick=${e => { if (e.target === ref.current) close(); }}><div>
    <h3 id="explain-title">${t.title}</h3>
    ${t.figure && html`<${Figure} topic=${t} name=${t.title} id=${id} />`}
    ${k !== undefined && (id === 'actuation' || id === 'rapid') && html`<p class="drawn">Drawn with the settings of your ${BY_POS.get(k).label} key.</p>`}
    <dl><dt>What it does</dt><dd>${t.what}</dd><dt>When to use it</dt><dd>${t.when}</dd><dt>Where to start</dt><dd>${t.start}</dd></dl>
    ${t.warn && html`<${Note} warn>${t.warn}<//>`}<footer><${Button} kind="primary" onClick=${close}>Close<//></footer></div></dialog>`;
}
/** Every explanation in one place, for the Help page. */
export const AllTopics = () => html`${[...new Set(Object.values(TOPICS).map(t => t.group))].map(g => html`<h4>${g}</h4><div class="chips">${Object.entries(TOPICS).filter(([, t]) => t.group === g).map(([id, t]) => html`<button type="button" onClick=${() => touch({ explain: id })}>${t.title}</button>`)}</div>`)}`;

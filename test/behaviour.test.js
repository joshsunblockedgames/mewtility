import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KeyState, DeeperWins, rapidDeadzone, deadzoneCap } from '../core/keylogic.js';
import { LightEngine, EFFECTS, BASES, LAYERS, baseEffect } from '../core/effects.js';
import { newProfile, toSlot, fromSlot, readProfile, needsProgram, presetColors, starterProfiles } from '../core/profile.js';
import { padReport, response } from '../core/gamepad.js';
import { Runtime } from '../core/runtime.js';
import { checkRapidOrder, checkDeeperMode } from '../core/check.js';
import { Keyboard, Link } from '../core/protocol.js';
import { SimulatedKeyboard } from '../core/simulator.js';
import { KEYS, POSITIONS, pos } from '../core/layout.js';
import { LAYOUT_ORDER, LAYOUT_PRESETS, keyName } from '../core/keycodes.js';
import { TAP, spansToSteps, stepsToSpans, setSpan } from '../core/dks.js';

const run = (cfg, path) => { const k = new KeyState(); return path.map(mm => +k.update(mm, cfg)).join(''); };
const wait = ms => new Promise(r => setTimeout(r, ms));
const rt = { on: true, press: 0.3, release: 0.3 };

test('rapid trigger releases and presses again on small movements', () => {
  assert.equal(run({ actuation: 1.5, rapid: { on: false } }, [1, 1.5, 3, 1.6, 1.4]), '01110');
  assert.equal(run({ actuation: 1.5, rapid: rt }, [1, 1.5, 3, 2.8, 2.6, 2.7, 2.95]), '0111001');
});

test('continuous on keeps going above the actuation point, continuous off ends there', () => {
  const own = { top: 0.1, bottom: 0.05, on: false };
  const path = [0.9, 2, 1.6, 0.6, 0.65, 0.95]; // rises above 0.8, then dips again without passing it
  const at = c => ({ actuation: 1.0, rapid: rt, deadzone: rapidDeadzone(own, 0.8, rt, c) });
  assert.equal(run({ ...at(true) }, [0.9, 2, 1.6, 0.6, 0.65, 0.95]).at(-1), '1');
  assert.equal(run({ ...at(false) }, path).at(-1), '0');
});

test('ending rapid trigger is capped by the firmware limit of a quarter of the travel', () => {
  const own = { top: 0.1, bottom: 0.1, on: true };
  assert.equal(rapidDeadzone(own, 0.6, rt, false, 3.4).top, 0.59);
  assert.equal(rapidDeadzone(own, 2.0, rt, false, 3.4).top, 0.85);
  assert.equal(deadzoneCap(2.8), 0.7);
  assert.equal(rapidDeadzone(own, 2.0, { ...rt, on: false }, false), own);
});

for (const rawBits of [true, false]) test(`Rappy Snappy: the deeper key is the only one down, and no key is ever left stuck (raw flags: ${rawBits})`, async t => {
  const sim = new SimulatedKeyboard({ rawBits });
  const kb = new Keyboard(new Link(sim)); await kb.identify();
  const [A, D] = [pos('KeyA'), pos('KeyD')];
  const p = newProfile(); p.advanced = [{ type: 'RS', keys: [A, D] }];
  await kb.writeSlot(0, toSlot(p, (await kb.readSlot()).types));
  // What a game sees: the last event for each key wins, wherever it came from.
  const pc = new Map();
  sim.keyListeners.add((u, d) => pc.set(u, d));
  const r = new Runtime(kb, { key: (u, d) => pc.set(u, d) });
  t.after(() => r.stop());
  await r.set(p, (await kb.readSlot()).types, { rawBits });
  const down = () => [...pc].filter(([, d]) => d).map(([u]) => u).sort().join();
  const step = async (a, d) => { sim.press(A, a); sim.press(D, d); await wait(12); return down(); };
  assert.equal(await step(2, 0), '4');
  assert.equal(await step(2, 3), '7', 'D is deeper');
  assert.equal(await step(3.0, 2), '4', 'A is deeper');
  assert.equal(await step(3.0, 0), '4', 'D let go, A stays');
  assert.equal(await step(3.0, 3.0), '4', 'equal depth keeps the current key');
  assert.equal(await step(0, 3.0), '7', 'the winner let go');
  assert.equal(await step(0, 0), '');
  await step(3, 2);
  sim.press(A, 0); sim.press(D, 0); // both at once, between two polls
  await wait(12);
  assert.equal(down(), '');
  await step(3, 2);
  await r.stop();
  assert.equal(down(), '', 'stopping mid-press lets go of what the PC was holding');
  // The keyboard's release arriving late must not leave the winner up.
  await step(0, 0);
  r.out.isDown = u => !!pc.get(u);
  await r.set(p, (await kb.getTypes()), { rawBits });
  await step(3, 2);
  pc.set(4, false);
  await wait(12);
  assert.equal(down(), '4', 'a late release from the keyboard is corrected');
});

test('deeper-wins needs no PC once the keyboard is known to do it itself', () => {
  const p = newProfile(); p.advanced = [{ type: 'RS', keys: [43, 45] }];
  assert.deepEqual(needsProgram(p), ['Rappy Snappy']);
  assert.deepEqual(needsProgram(p, { deeper: true }), []);
  assert.equal(toSlot(p, null, { deeper: true }).advanced[0].mode, 2);
  assert.deepEqual(Runtime.plan(p, { deeper: true }).pairs, []);
});

const fingers = (sim, moves) => { let on = true; (async () => { while (on) for (const m of moves) { for (const [p, mm] of m) sim.press(p, mm); await wait(1); if (!on) break; } })(); return () => { on = false; }; };
const ramp = (p, from, to, n = 60) => Array.from({ length: n + 1 }, (_, i) => [[p, from + (to - from) * i / n]]);
for (const rapidOrder of ['press', 'release']) test(`keyboard check finds the rapid trigger order: ${rapidOrder} first`, async () => {
  const sim = new SimulatedKeyboard({ rapidOrder });
  const kb = new Keyboard(new Link(sim)); await kb.identify();
  const k = pos('KeyJ');
  const before = JSON.stringify([sim.slot.rapid.get(k), sim.slot.actuation.get(k), sim.slot.dead.get(k)]);
  const stop = fingers(sim, [...ramp(k, 0, 3), ...ramp(k, 3, 0)]);
  const r = await checkRapidOrder(kb, k, { seconds: 15, interval: 0 }); stop();
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.pressFirst, rapidOrder === 'press');
  assert.equal(JSON.stringify([sim.slot.rapid.get(k), sim.slot.actuation.get(k), sim.slot.dead.get(k)]), before);
});
for (const [deeperMode, rawBits] of [[true, true], [false, false]]) test(`keyboard check: mode 2 compares depth ${deeperMode}, raw flags ${rawBits}`, async () => {
  const sim = new SimulatedKeyboard({ deeperMode, rawBits });
  const kb = new Keyboard(new Link(sim)); await kb.identify();
  const [A, D] = [pos('KeyA'), pos('KeyD')];
  await kb.setAdvanced({ type: 'MT', keys: [A], hold: 0x10000, tap: 4, delay: 200 });
  let last = null; const held = new Set();
  sim.keyListeners.add((u, d) => { d ? held.add(u) : held.delete(u); last = held.has(4) ? A : held.has(7) ? D : null; });
  const stop = fingers(sim, [[[A, 0], [D, 0]], [[A, 2], [D, 0]], ...Array(90).fill([[A, 3], [D, 2]]), ...Array(90).fill([[A, 2], [D, 3]])]);
  const r = await checkDeeperMode(kb, [A, D], () => last, { seconds: 15, interval: 0, settle: 8 }); stop();
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.deeper, deeperMode);
  assert.equal(r.rawBits, rawBits);
  assert.deepEqual(await kb.getAdvanced(), [{ type: 'MT', keys: [A], hold: 0x10000, tap: 4, delay: 200 }]);
});

test('tachyon turns the lights off on the keyboard but keeps them in the profile', () => {
  const p = newProfile(); p.tachyon = true;
  const s = toSlot(p);
  assert.deepEqual([s.light.mode, s.side.mode], [0, 0]);
  const back = fromSlot({ ...s, types: {} }, p);
  assert.equal(back.tachyon, true);
  assert.deepEqual(back.lighting, p.lighting);
});

test('every effect gives valid colours for every key, and reacts to what it should', () => {
  const travel = { [pos('KeyG')]: 1, [pos('ArrowDown')]: 0.5 };
  for (const type of [...BASES, ...LAYERS]) {
    const fx = baseEffect(type);
    const l = { engine: 'effects', brightness: 1, colors: presetColors('Rainbow'), base: EFFECTS[type].base ? fx : baseEffect('Static'), fx: EFFECTS[type].base ? [] : [fx] };
    const e = new LightEngine(l);
    const idle = e.frame(1);
    e.key(pos('KeyG'), true, 1);
    const f = e.frame(1.1, travel);
    const later = e.frame(1.9, {});
    for (const c of [idle, f, later].flatMap(o => { assert.equal(Object.keys(o).length, 68); return Object.values(o); }))
      assert.ok(c.length === 3 && c.every(v => Number.isInteger(v) && v >= 0 && v <= 255), `${type}: ${c}`);
    if (type !== 'Static') assert.notDeepEqual(f, idle, `${type} should change`);
  }
});
test('static lighting shows the preset exactly, and brightness scales it', () => {
  const p = newProfile(); p.lighting.colors = presetColors('Miami FPS');
  assert.deepEqual(new LightEngine(p.lighting).frame(0)[pos('KeyW')], [255, 231, 0]);
  p.lighting.brightness = 0.5;
  assert.deepEqual(new LightEngine(p.lighting).frame(0)[pos('KeyW')], [128, 116, 0]);
});

test('runtime streams lighting without writing to the keyboard, and hands back control', async () => {
  const sim = new SimulatedKeyboard();
  const kb = new Keyboard(new Link(sim)); await kb.identify();
  const p = newProfile(); p.lighting.base = baseEffect('Wave'); p.lighting.fx = [baseEffect('Ripple')];
  const r = new Runtime(kb);
  await r.set(p);
  await wait(400);
  assert.ok(sim.live, 'lights are streamed'); assert.equal(sim.writes, 0);
  assert.ok(sim.liveCount >= 15 && sim.liveCount <= 26, `${sim.liveCount} frames in 0.4 s`);
  assert.equal(r.error, null);
  await r.stop();
  assert.equal(sim.live, null);
});
test('runtime reports a disconnect instead of hanging', async () => {
  const sim = new SimulatedKeyboard();
  const kb = new Keyboard(new Link(sim)); await kb.identify();
  const p = newProfile(); p.lighting.fx = [baseEffect('Touch')];
  const r = new Runtime(kb); await r.set(p); await wait(30);
  sim.unplug(); await r.loop;
  assert.match(r.error, /disconnected/); await r.stop();
});

test('gamepad: curve, range, diagonal and opposite directions', () => {
  const g = { bind: { 1: 'LS↑', 2: 'LS→', 3: 'LS←', 4: 'A', 5: 'RT' }, curve: [[0, 0], [0.5, 0.2], [1, 1]], start: 0.2, full: 3.2, square: false, snappy: true };
  assert.equal(response(g, 0.1), 0); assert.ok(Math.abs(response(g, 1.7) - 0.2) < 1e-9); assert.equal(response(g, 4), 1);
  const at = (mm, pressed = true) => ({ mm, pressed });
  const d = padReport(g, { 1: at(3.4), 2: at(3.4), 4: at(3), 5: at(3.2) });
  assert.deepEqual([d.buttons, d.rt, d.lx, d.ly], [0x1000, 255, 23170, 23170]);
  assert.equal(padReport({ ...g, square: true }, { 1: at(3.4), 2: at(3.4) }).lx, 32767);
  assert.ok(padReport(g, { 2: at(3.4), 3: at(1.7) }).lx > 32000, 'deeper side wins outright');
  assert.ok(padReport({ ...g, snappy: false }, { 2: at(3.4), 3: at(1.7) }).lx < 27000, 'sides subtract');
});

test('profiles survive export and import; bad files cannot smuggle bad values in', () => {
  for (const p of starterProfiles()) {
    const back = readProfile(JSON.stringify({ format: 'mewtility-profile', profile: p }));
    assert.deepEqual({ ...back, id: 0 }, { ...p, id: 0 });
  }
  assert.throws(() => readProfile('{}'), /not a profile/);
  const evil = readProfile({ format: 'mewtility-profile', profile: { name: 5, actuation: { 1: 99, 15: 'x' }, keymap: [{ 1: -4 }], lighting: { colors: { 1: 'red;}' }, base: { type: '__proto__' }, fx: [{ type: '__proto__' }, { type: 'Ripple', speed: 1e9 }], onboard: { mode: 999 } }, advanced: [{ type: 'DKS', keys: [1] }, null, 7] } });
  assert.deepEqual([evil.actuation[1], evil.actuation[15], evil.keymap[0][1], evil.lighting.base.type, evil.lighting.fx[0].speed, evil.lighting.onboard.mode, evil.advanced.length], [4, 1.6, 0, 'Static', 50, 19, 0]);
  assert.match(evil.lighting.colors[1], /^#[0-9a-f]{6}$/);
  assert.equal(KEYS.length, POSITIONS.length);
});

test('DKS spans convert exactly as AULA\'s editor does', () => {
  const cases = [[[TAP, 0, 0, TAP], [10, 0, 0, 10]], [[1, 0, 1, 0], [14, 0, 14, 0]], [[2, 0, 0, 0], [6, 12, 0, 0]], [[0, 2, 0, 0], [0, 6, 12, 0]], [[3, 0, 0, 0], [6, 4, 12, 0]]];
  for (const [spans, steps] of cases) { assert.deepEqual(spansToSteps(spans), steps); assert.deepEqual(stepsToSpans(steps), spans); }
  assert.deepEqual(setSpan([3, 0, 0, 0], 1, TAP), [1, TAP, 0, 0]);
  assert.deepEqual(setSpan([0, TAP, 1, 0], 0, 3), [3, 0, 0, 0]);
  assert.deepEqual(setSpan([TAP, 0, 1, 0], 0, 0), [0, 0, 1, 0]);
});

test('layout presets match Wootility\'s, row by row', () => {
  const rows = { Dvorak: ["',.PYFGCRL/=", 'AOEUIDHTNS-', ';QJKXBMWVZ'], Colemak: ['QWFPGJLUY;[]', "ARSTDHNEIO'", 'ZXCVBKM,./'], Workman: ['QDRWBJFUP;[]', "ASHTGYNEOI'", 'ZXMCVKL,./'], 1337: ['QW3R7YUIOP[]', "45DF6HJKL;'", 'ZXCVBNM,./'], ABC: ['ABCDEFGHIJ[]', "KLMNOPQRS;'", 'TUVWXYZ,./'] };
  for (const [n, want] of Object.entries(rows)) {
    const m = LAYOUT_PRESETS[n]();
    const got = [1, 2, 3].map(y => KEYS.filter(k => k.y === y && /^(Key|Bracket|Semicolon|Quote|Comma|Period|Slash)/.test(k.code)).map(k => keyName(m[k.pos])[0]).join(''));
    assert.deepEqual(got, want, n);
  }
  assert.ok(LAYOUT_ORDER.every(n => Object.keys(LAYOUT_PRESETS[n]()).length === 68));
});

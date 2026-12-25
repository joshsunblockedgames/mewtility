import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Keyboard, Link, frame, checksum, assertSafe, encodeAdvanced, decodeAdvanced, liveFrames, macroBlob, diffSlot, FRAME } from '../core/protocol.js';
import { SimulatedKeyboard } from '../core/simulator.js';
import { newProfile, toSlot, fromSlot, validAdvanced } from '../core/profile.js';
import { POSITIONS, pos } from '../core/layout.js';
import { slowKeyboard } from './native.js';

const setup = async (opt) => { const sim = new SimulatedKeyboard(opt); const kb = new Keyboard(new Link(sim)); await kb.identify(); return { sim, kb }; };

test('packet layout and checksum', () => {
  const p = frame(0x82, 1);
  assert.equal(p.length, FRAME);
  assert.deepEqual([...p.slice(0, 6)], [0x82, 1, 0, 1, 0, 0]);
  // 9 (report id) + 0x82 + 1 + 1 = 141; 255 - 141 = 114
  assert.equal(p[62], 114);
  assert.throws(() => frame(3, 0, Array(57).fill(0)), RangeError);
});

test('dangerous commands are refused before they reach the keyboard', async () => {
  const { sim, kb } = await setup();
  for (const [cmd, sub, data] of [[0x11, 0, []], [0x11, 1, [1]], [0x0f, 0, []], [0x20, 0, []], [0x7f, 0, []], [0xff, 0, []], [0x04, 0x02, [1]], [0x08, 3, []], [0x10, 0, [3]], [0x98, 3, []]])
    assert.throws(() => assertSafe(frame(cmd, sub, data)), /Refused/, `0x${cmd.toString(16)}/${sub}`);
  assert.throws(() => assertSafe(frame(0x98, 1, Array(20).fill(0))), /too many keys/);
  const bad = frame(0x82, 1); bad[10] = 5;
  assert.throws(() => assertSafe(bad), /malformed/);
  const n = sim.log.length;
  assert.throws(() => kb.link.transact(frame(0x11, 0)));
  assert.equal(sim.log.length, n);
});

test('the simulator restarts on an oversized travel request, like the real one', async () => {
  const { sim } = await setup();
  await sim.send(frame(0x98, 1, POSITIONS.slice(0, 10).flatMap(p => [0, p])));
  assert.equal(sim.crashed, true);
});

test('late answers to a repeated question are not taken for the next one', async () => {
  const sim = slowKeyboard();
  const kb = new Keyboard(new Link(sim));
  await kb.identify();
  const right = await kb.getTypes();
  sim.slow = 4;
  assert.deepEqual(await kb.getTypes(), right);
});

test('identifies the keyboard, and refuses to write to an unknown one', async () => {
  const { kb } = await setup();
  assert.equal(kb.identity.model, 'HERO 68 MINI');
  assert.equal(kb.identity.firmware, '0320');
  const other = await setup({ model: '110000000099' });
  assert.equal(other.kb.identity.supported, false);
  const writes = other.sim.writes;
  await assert.rejects(other.kb.writeSlot(0, toSlot(newProfile())), /not recognised/);
  assert.equal(other.sim.writes, writes);
});

test('backup reads all three slots, changes nothing and returns to the active slot', async () => {
  const { sim, kb } = await setup();
  await kb.setSlot(2);
  const before = JSON.stringify(sim.slots.map(s => [...s.actuation, ...s.keymap[0]]));
  const b = await kb.backup();
  assert.equal(b.slots.length, 3);
  assert.equal(b.active, 2);
  assert.equal(sim.active, 2);
  assert.equal(sim.writes, 0);
  assert.equal(JSON.stringify(sim.slots.map(s => [...s.actuation, ...s.keymap[0]])), before);
});

test('saving writes only differences, sticks, and a backup restores the original exactly', async () => {
  const { sim, kb } = await setup();
  const b = await kb.backup();
  const p = newProfile();
  p.actuation[pos('KeyW')] = 0.7;
  p.rapid[pos('KeyW')] = { on: true, press: 0.15, release: 0.35 };
  p.split = true;
  p.keymap[0][pos('CapsLock')] = 0x29;
  p.advanced = [
    { type: 'SOCD', keys: [pos('KeyA'), pos('KeyD')], mode: 1 }, { type: 'RS', keys: [pos('KeyW'), pos('KeyS')] },
    { type: 'MT', keys: [pos('ShiftLeft')], hold: 0x20000, tap: 0x39, delay: 200 },
  ];
  assert.ok(await kb.writeSlot(1, toSlot(p)) > 0);
  const writes = sim.writes;
  assert.equal(await kb.writeSlot(1, toSlot(p)), 0);
  assert.equal(sim.writes, writes, 'an unchanged profile writes nothing');
  const back = fromSlot(await kb.readSlot(), p);
  const plain = x => ({ ...x, id: 0, advanced: x.advanced.map(({ id, ...a }) => JSON.stringify(a)).sort() });
  assert.deepEqual(plain(back), plain(p));
  p.actuation[pos('KeyW')] = 0.8;
  assert.equal(await kb.writeSlot(1, toSlot(p)), 1 + 1, 'the actuation point and the dead zone that ends Rapid Trigger there');
  await kb.writeSlot(1, b.slots[1]);
  assert.equal(diffSlot(await kb.readSlot(), b.slots[1]).count, 0);
});

test('a write the keyboard ignores is reported, not hidden', async () => {
  const { sim, kb } = await setup();
  const real = sim.handle.bind(sim);
  sim.handle = p => (p[0] === 0x13 ? real(frame(0x82, 2)) && p : real(p)); // echoes the write, stores nothing
  await assert.rejects(kb.writeSlot(0, toSlot(newProfile())), /did not stick: actuation points/);
});

test('retries a lost packet and gives a clear error when the keyboard goes away', async () => {
  const { sim, kb } = await setup();
  const real = sim.handle.bind(sim);
  let drop = 1;
  sim.handle = p => (drop-- > 0 ? null : real(p));
  assert.equal((await kb.link.transact(frame(0x90, 0, [0]), { timeout: 20 }))[6], 0);
  sim.handle = () => null;
  await assert.rejects(kb.link.transact(frame(0x90, 0, [0]), { timeout: 10 }), /did not answer/);
  sim.unplug();
  await assert.rejects(kb.link.transact(frame(0x90, 0, [0]), { timeout: 10 }), /disconnected/);
});

test('every advanced key type survives being written and read', () => {
  const k = pos('KeyQ');
  const all = [
    { type: 'TGL', keys: [k], action: 0x20000, delay: 180 }, { type: 'MT', keys: [k], hold: 0x10000, tap: 0x29, delay: 200 },
    { type: 'DKS', keys: [k], depths: [0.5, 2.5, 2.4, 0.4], actions: [{ key: 4, steps: [14, 0, 0, 0] }, { key: 5, steps: [0, 14, 0, 0] }, { key: 0, steps: [0, 0, 0, 0] }, { key: 0, steps: [0, 0, 0, 0] }] },
    { type: 'SOCD', keys: [k, pos('KeyE')], mode: 3 }, { type: 'MPT', keys: [k], points: [{ key: 4, mm: 0.5 }, { key: 5, mm: 1.5 }, { key: 6, mm: 2.5 }] },
    { type: 'END', keys: [k], action: 0x0d000000 },
  ];
  for (const a of all) { assert.ok(validAdvanced(a), a.type); assert.deepEqual(decodeAdvanced(encodeAdvanced(a)), a); }
  assert.equal(validAdvanced({ ...all[3], keys: [k, k] }), false);
  assert.equal(validAdvanced({ ...all[4], points: [all[4].points[1], all[4].points[0], all[4].points[2]] }), false);
});

test('live colours stay within the packet limit, use every key once and keep dark keys dark', () => {
  const colours = Object.fromEntries(POSITIONS.map((p, i) => [p, i < 4 ? [0, 0, 0] : [i * 3, 255 - i * 2, (i * 37) % 256]]));
  const frames = liveFrames(colours);
  const body = frames.flatMap(f => [...f.slice(6, 6 + f[5])]);
  assert.ok(frames.length <= 4 && body.length <= 196, `${frames.length} packets, ${body.length} bytes`);
  const seen = [];
  for (let i = 0; i < body.length;) { const n = body[i + 3]; const ks = body.slice(i + 4, i + 4 + n); if (ks.includes(POSITIONS[0])) assert.deepEqual([body.slice(i, i + 3), ks.length], [[0, 0, 0], 4]); seen.push(...ks); i += 4 + n; }
  assert.deepEqual(seen.sort((a, b) => a - b), [...POSITIONS].sort((a, b) => a - b));
  frames.forEach((f, i) => { assert.equal(f[62], checksum(f)); assert.deepEqual([f[3], f[4]], [frames.length, i]); });
});

test('macro table offsets point at the macro bodies', () => {
  const b = macroBlob([{ name: 'ab', steps: [{ kind: 'key', key: 4, up: false, delay: 0 }, { kind: 'key', key: 4, up: true, delay: 70000 }] }, { name: 'c', steps: [] }]);
  assert.deepEqual(b.slice(0, 8), [8, 0, 11, 0, 19, 0, 2, 0]);
  assert.deepEqual(b.slice(8, 19), [2, 97, 98, 0x00, 0, 0, 4, 0x81, 0x11, 0x70, 4]);
  assert.throws(() => macroBlob([{ name: 'x', steps: Array(151).fill({ kind: 'key', key: 4, up: false, delay: 0 }) }]), /150/);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { rig, slowKeyboard, until, wait } from './native.js';
import { SimulatedKeyboard } from '../core/simulator.js';
import { Keyboard, Link, diffSlot } from '../core/protocol.js';
import { newProfile, toSlot } from '../core/profile.js';
import { baseEffect } from '../core/effects.js';

const stateWith = (...ps) => ({ version: 1, profiles: ps, saved: Object.fromEntries(ps.map(p => [p.id, p])), onboard: [ps[0]?.id ?? null, ps[1]?.id ?? null, ps[2]?.id ?? null], macros: [] });
const parallel = { concurrency: true };

test('Rust background program', parallel, async t => {
  await t.test('nothing is written until a backup is on disk, and the backup equals the JavaScript one', async t => {
    const { sim, call, api, dir } = await rig(t);
    const types = await call('getTypes');
    const want = toSlot(newProfile(), types);
    await assert.rejects(call('writeSlot', 0, want), /before a backup/);
    assert.equal(sim.writes, 0);
    const b = await call('backup');
    const twin = new Keyboard(new Link(new SimulatedKeyboard()));
    await twin.identify();
    assert.deepEqual(b, JSON.parse(JSON.stringify(await twin.backup())));
    await assert.rejects(api('POST', 'backups', { ...b, slots: [] }), /not a complete/);
    const { name } = await api('POST', 'backups', b);
    assert.match(name, /^11000000000f-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z\.json$/);
    assert.deepEqual(await api('POST', 'backup', { name }), b);
    await assert.rejects(api('POST', 'backup', { name: '../state.json' }), /No such backup/);
    assert.equal((await api('GET', 'status')).backups, 1);
    assert.ok(fs.existsSync(path.join(dir, 'backups', name)));
    const n = await call('writeSlot', 0, want);
    assert.ok(n > 0);
    assert.equal(await call('writeSlot', 0, want), 0, 'a second save has nothing left to write');
  });
  await t.test('writes the same bytes as the JavaScript driver for a profile that uses everything', async t => {
    const { sim, call, api } = await rig(t);
    await api('POST', 'backups', await call('backup'));
    const p = newProfile('All');
    p.actuation[30] = 0.75; p.rapid[43] = { on: true, press: 0.25, release: 0.4 }; p.split = true; p.deadzones[45] = { on: true, top: 0.2, bottom: 0.15 };
    p.keymap[0][60] = 0x010006; p.keymap[2][61] = 0x020000e9; p.lighting.colors[30] = '#123456'; p.lighting.brightness = 0.55; p.lighting.side = { mode: 1, rainbow: true, rgb: [9, 8, 7], brightness: 3, speed: 1 };
    p.advanced = [{ id: 'a', type: 'SOCD', keys: [43, 45], mode: 1 }, { id: 'b', type: 'MT', keys: [50], hold: 0x20000, tap: 4, delay: 180 }, { id: 'c', type: 'DKS', keys: [31], depths: [1, 2.7, 2.6, 0.9], actions: [{ key: 8, steps: [6, 4, 12, 0] }, { key: 9, steps: [0, 10, 0, 0] }, { key: 0, steps: [0, 0, 0, 0] }, { key: 0, steps: [0, 0, 0, 0] }] },
      { id: 'd', type: 'TGL', keys: [32], action: 9, delay: 200 }, { id: 'e', type: 'END', keys: [33], action: 10 }, { id: 'f', type: 'MPT', keys: [34], points: [{ key: 4, mm: 0.6 }, { key: 5, mm: 1.4 }, { key: 0, mm: 2.4 }] }];
    const types = await call('getTypes');
    const want = toSlot(p, types);
    const other = new SimulatedKeyboard();
    const js = new Keyboard(new Link(other));
    await js.identify();
    assert.equal(await call('writeSlot', 1, want), await js.writeSlot(1, want));
    assert.deepEqual(sim.slots, other.slots);
    assert.equal(diffSlot(await call('readSlot'), { types, ...want }).count, 0);
    const macros = [{ name: 'Hi', repeat: 1, steps: [{ kind: 'key', key: 11, up: false, delay: 0 }, { kind: 'key', key: 11, up: true, delay: 40 }] }];
    await call('setMacros', macros); await js.setMacros(macros);
    assert.deepEqual(sim.macros, other.macros);
    p.advanced = [];
    await call('writeSlot', 1, toSlot(p, types));
    assert.equal(sim.slots[1].advanced.size, 0, 'removed bindings are cleared on the keyboard');
  });
  await t.test('late answers to a repeated question are not taken for the next one', async t => {
    const sim = slowKeyboard();
    const { call } = await rig(t, { sim });
    const right = await call('getTypes');
    sim.slow = 4;
    assert.deepEqual(await call('getTypes'), right);
  });
  await t.test('settings, ranges and names read the same', async t => {
    const { call, api, sim } = await rig(t);
    const js = new Keyboard(new Link(new SimulatedKeyboard()));
    await js.identify();
    for (const m of ['getSettings', 'getRanges', 'getRapid', 'getDeadzones', 'getActuation', 'getAdvanced', 'getSlot']) assert.deepEqual(await call(m), JSON.parse(JSON.stringify(await js[m]())), m);
    await api('POST', 'backups', await call('backup'));
    await call('setSetting', 0x13, 20);
    assert.equal(sim.settings[0x13], 20);
    await call('setPolling', 8000);
    assert.equal((await call('getSettings')).polling, 8000);
    sim.press(30, 1.23);
    assert.deepEqual((await call('travel', [30, 31]))[30], { mm: 1.23, pressed: false });
  });
  await t.test('only listed requests are accepted', async t => {
    const { call, api, sim } = await rig(t);
    await api('POST', 'backups', await call('backup'));
    for (const m of ['ask', 'constructor', 'identify', 'liveColors', '', 'setLight']) await assert.rejects(call(m, 0x11, 0), /Unknown request/, m);
    await assert.rejects(call('setSlot', 7), /only 3/);
    await assert.rejects(call('writeSlot', 3, {}), /only 3/);
    await assert.rejects(call('travel', Array.from({ length: 10 }, (_, i) => i + 15)), /one and nine/);
    await assert.rejects(call('setSetting', 2, 0), /Refused/);
    await assert.rejects(call('setActuation', { 30: 99 }), /out of range/);
    await assert.rejects(call('setActuation', { 999: 1 }), /no such key/);
    assert.ok(!sim.log.includes(0x11) && !sim.crashed);
  });
  await t.test('switches profile with the program in front, and back again', async t => {
    const { api, sim } = await rig(t);
    const app = a => api('POST', 'simulate', { app: a });
    await api('PUT', 'state', stateWith(newProfile('A'), newProfile('B', { links: ['cs2.exe'] })));
    await app('explorer.exe'); assert.equal(sim.active, 0);
    await app('cs2.exe'); assert.equal(sim.active, 1); assert.equal((await api('GET', 'status')).slot, 1);
    await app('explorer.exe'); assert.equal(sim.active, 0);
    sim.active = 2;
    await until(async () => (await api('GET', 'status')).slot === 2);
    await app('cs2.exe'); assert.equal(sim.active, 1); await app(null); assert.equal(sim.active, 2, 'follows a change made on the keyboard');
  });
  await t.test('runs effects for the active saved profile, pauses for checks, survives a replug', async t => {
    const { api, sim, dev, call, events } = await rig(t);
    const p = newProfile('Wave'); p.lighting.base = baseEffect('Wave');
    await api('PUT', 'state', stateWith(p));
    await until(() => sim.live);
    const st = (await api('GET', 'status')).runtime;
    assert.equal(st.running && st.lights, true);
    await api('POST', 'hold', { on: true }); await wait(30); assert.equal(sim.live, null);
    await api('POST', 'hold', { on: false }); await until(() => sim.live);
    await call('setSlot', 1); assert.equal((await api('GET', 'status')).runtime.running, false, 'an empty slot has nothing to run');
    await call('setSlot', 0);
    await dev.unplug();
    await until(async () => !(await api('GET', 'status')).connected);
    await until(() => events.at(-1).connected === false); // the window is told, on a line of its own that may be a moment behind
    const again = new SimulatedKeyboard();
    await dev.plug(again);
    await until(() => again.live);
  });
  await t.test('streams a static picture with a reacting layer only when something changes', async t => {
    const { api, sim } = await rig(t);
    const p = newProfile('Quiet'); p.lighting.fx = [baseEffect('Ripple')];
    await api('PUT', 'state', stateWith(p));
    await until(() => sim.live); await wait(300);
    const at = sim.liveCount; await wait(1000);
    assert.ok(sim.liveCount - at <= 6, `${sim.liveCount - at} pictures while nothing happens`);
    const before = sim.liveCount; sim.press(30, 3); await wait(300);
    assert.ok(sim.liveCount - before >= 8, `${sim.liveCount - before} pictures after a key press`);
    sim.press(30, 0);
    await wait(2500); const calm = sim.liveCount; await wait(1000); assert.ok(sim.liveCount - calm <= 6, 'quiet again after the ripple');
  });
  await t.test('Rappy Snappy sends the deeper key, also without the pressed flag', async t => {
    for (const rawBits of [true, false]) {
      const { api, sim, call } = await rig(t, { sim: new SimulatedKeyboard({ rawBits }) });
      const p = newProfile('RS'); p.advanced = [{ id: 'x', type: 'RS', keys: [43, 45] }];
      await api('POST', 'backups', await call('backup'));
      await call('writeSlot', 0, toSlot(p, await call('getTypes')));
      await api('PUT', 'state', { ...stateWith(p), facts: { rawBits } });
      const keys = async () => (await api('GET', 'simulate')).keys;
      sim.press(43, 2); await wait(60); assert.deepEqual(await keys(), [], 'a single key is left to the keyboard');
      sim.press(45, 2.6); await until(async () => (await keys()).length === 1); assert.deepEqual(await keys(), [[p.keymap[0][45], true]]);
      sim.press(43, 2.95); await until(async () => (await keys()).length === 3); assert.deepEqual((await keys()).slice(1), [[p.keymap[0][45], false], [p.keymap[0][43], true]]);
      await call('setSlot', 1); assert.deepEqual((await keys()).at(-1), [p.keymap[0][43], false], 'nothing stays held');
    }
  });
  await t.test('gamepad gets reports while its profile is active', async t => {
    const { api, sim, call } = await rig(t);
    const p = newProfile('Pad'); p.gamepad.on = true; p.gamepad.bind = { 30: 'LS↑', 70: 'A' };
    await api('PUT', 'state', stateWith(p));
    sim.press(30, 3); sim.press(70, 3);
    const pad = await until(async () => { const { pad } = await api('GET', 'simulate'); return pad?.buttons && pad.ly > 30000 && pad; });
    assert.equal(pad.buttons, 0x1000);
    await call('setSlot', 1); assert.equal((await api('GET', 'simulate')).pad, null);
  });
  await t.test('keeps a damaged state file, and saves drafts without restarting the lights', async t => {
    const { api, dir, sim } = await rig(t);
    assert.equal(await api('GET', 'state'), null);
    const p = newProfile('Wave'); p.lighting.base = baseEffect('Cycle');
    const s = stateWith(p); await api('PUT', 'state', s); assert.deepEqual(await api('GET', 'state'), JSON.parse(JSON.stringify(s)));
    await until(() => sim.live);
    const ends = () => sim.log.length;
    await api('PUT', 'state', { ...s, recent: ['#ffffff'], profiles: [{ ...p, name: 'Draft' }] });
    assert.ok(sim.live && ends() > 0);
    await assert.rejects(api('PUT', 'state', { nonsense: 1 }), /not valid/);
    fs.writeFileSync(path.join(dir, 'state.json'), '{broken');
    assert.equal(await api('GET', 'state'), null);
    assert.equal(fs.readdirSync(dir).filter(f => f.includes('damaged')).length, 1);
  });
  await t.test('leaves when nothing needs it, stays when a saved profile does', async t => {
    const quiet = await rig(t, { state: stateWith(newProfile('Static')) });
    const busy = await rig(t, { state: stateWith(newProfile('Static'), newProfile('Wave', { links: ['a.exe'] })) });
    quiet.close(); busy.close();
    assert.equal(await Promise.race([quiet.exited, wait(9000).then(() => 'still running')]), 0);
    assert.equal(busy.proc.exitCode, null);
  });
  await t.test('a second background program gives way to the first, and quit ends it', async t => {
    const { dir, dev, api, exited } = await rig(t);
    const { spawn } = await import('node:child_process'); const { EXE } = await import('./native.js');
    const second = spawn(EXE, ['--background', '--data', dir, '--device', dev.pipe]);
    assert.equal(await new Promise(r => second.on('exit', r)), 0);
    assert.equal((await api('GET', 'status')).connected, true);
    await api('POST', 'quit'); assert.equal(await exited, 0);
  });
});

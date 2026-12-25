// Runs the real Rust background program against the pretend keyboard: the program opens a named
// pipe in place of the USB device, and SimulatedKeyboard answers on the other end of it.
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { SimulatedKeyboard } from '../core/simulator.js';
import { REPORT_ID, FRAME } from '../core/protocol.js';

export const EXE = process.env.MEWTILITY_EXE ?? path.resolve(import.meta.dirname, '../dist/mewtility.exe');
export const wait = ms => new Promise(r => setTimeout(r, ms));
export async function until(f, ms = 5000) { const end = Date.now() + ms; for (;;) { const v = await f(); if (v) return v; if (Date.now() > end) throw new Error('Timed out waiting for ' + f); await wait(20); } }

/** Serves a pretend keyboard on a named pipe, 64 bytes per report. */
export function device(sim, name = `mewtility-sim-${process.pid}-${Math.random().toString(36).slice(2)}`) {
  const pipe = `\\\\.\\pipe\\${name}`;
  const box = { sim, pipe, open: new Set(), reports: 0 };
  const server = net.createServer(sock => {
    box.open.add(sock);
    let buf = Buffer.alloc(0);
    const out = r => sock.write(Buffer.from([REPORT_ID, ...r]));
    box.sim.onReport(out);
    sock.on('data', d => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= FRAME + 1) { const p = new Uint8Array(buf.subarray(1, FRAME + 1)); buf = buf.subarray(FRAME + 1); box.reports++; box.sim.send(p).catch(() => {}); }
    });
    sock.on('error', () => {});
    sock.on('close', () => { box.open.delete(sock); box.sim.listeners = box.sim.listeners.filter(f => f !== out); });
  });
  box.unplug = () => new Promise(r => { for (const s of box.open) s.destroy(); server.close(r); });
  box.plug = next => { box.sim = next ?? box.sim; return new Promise(r => server.listen(pipe, r)); };
  return box;
}
/** A pretend keyboard that can take 600 ms for its next answers, longer than the driver waits before it asks again. */
export function slowKeyboard() {
  const sim = new SimulatedKeyboard();
  sim.slow = 0;
  const on = sim.onReport.bind(sim);
  sim.onReport = f => on(p => { if (sim.slow > 0) { sim.slow--; setTimeout(() => f(p), 600); } else f(p); });
  return sim;
}
/** The pipe name the program derives from its data folder (native/src/ipc.rs). */
async function pipeName(dir) {
  let h = 0xcbf29ce484222325n;
  for (const b of Buffer.from(dir.toLowerCase())) h = ((h ^ BigInt(b)) * 0x100000001b3n) & 0xffffffffffffffffn;
  const end = `-${h.toString(16).padStart(16, '0')}`;
  return until(() => { const n = fs.readdirSync('\\\\.\\pipe\\').find(x => x.startsWith('mewtility-') && x.endsWith(end)); return n && `\\\\.\\pipe\\${n}`; });
}
export async function client(dir) {
  const pipe = await pipeName(dir);
  const line = onMessage => new Promise((resolve, reject) => {
    const s = net.connect(pipe, () => resolve(s));
    s.on('error', reject);
    let buf = Buffer.alloc(0);
    s.on('data', d => { buf = Buffer.concat([buf, d]); while (buf.length >= 4 && buf.length >= 4 + buf.readUInt32LE()) { const n = buf.readUInt32LE(); onMessage(JSON.parse(buf.toString('utf8', 4, 4 + n))); buf = buf.subarray(4 + n); } });
  });
  const send = (s, text) => { const b = Buffer.from(text); const h = Buffer.alloc(4); h.writeUInt32LE(b.length); s.write(Buffer.concat([h, b])); };
  const waiting = new Map();
  let n = 0;
  const rpc = await line(m => { const w = waiting.get(m.id); waiting.delete(m.id); 'e' in m ? w.reject(new Error(m.e)) : w.resolve(m.r); });
  const events = [];
  const ev = await line(m => events.push(m.status));
  const api = (m, p, b) => new Promise((resolve, reject) => { waiting.set(++n, { resolve, reject }); send(rpc, JSON.stringify({ id: n, m, p, b })); });
  await api('GET', 'ping');
  send(ev, 'events');
  return { pipe, api, events, call: (method, ...args) => api('POST', 'call', { method, args }), close: () => { rpc.destroy(); ev.destroy(); } };
}
export async function rig(t, { sim = new SimulatedKeyboard(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mewtility-')), state } = {}) {
  if (state) { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify(state)); }
  const dev = device(sim);
  await dev.plug();
  const proc = spawn(EXE, ['--background', '--data', dir, '--device', dev.pipe], { stdio: 'ignore' });
  const exited = new Promise(r => proc.on('exit', r));
  const c = await client(dir);
  t?.after(async () => { c.close(); if (proc.exitCode === null) proc.kill(); await exited; await dev.unplug(); fs.rmSync(dir, { recursive: true, force: true }); });
  await until(async () => (await c.api('GET', 'status')).connected);
  return { dir, sim, dev, proc, exited, ...c };
}

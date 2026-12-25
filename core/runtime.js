// Everything that needs a computer while you type: streamed lighting, Rappy Snappy and the
// gamepad. The background program runs it with real key and gamepad outputs. A browser tab
// that talks to the keyboard directly runs it for lighting only.
import { POSITIONS } from './layout.js';
import { LightEngine, wantsTravel, isAnimated } from './effects.js';
import { chunk, MAX_TRAVEL_KEYS, switchTravel } from './protocol.js';
import { DeeperWins, KeyState } from './keylogic.js';
import { padReport } from './gamepad.js';
import { toSlot } from './profile.js';

export const FPS = 60;
export class Runtime {
  /**
   * @param kb Keyboard
   * @param out {key(usage, down), isDown(usage), pad(report|null)} any may be missing
   */
  constructor(kb, out = {}, now = () => performance.now() / 1000) {
    Object.assign(this, { kb, out, now, running: false, travel: {}, fps: 0, polls: 0 });
  }
  /** Which jobs a profile needs. */
  static plan(profile, { deeper = false } = {}) {
    const lights = !profile.tachyon && isAnimated(profile.lighting);
    return {
      lights, lightTravel: lights && wantsTravel(profile.lighting),
      pairs: deeper ? [] : profile.advanced.filter(a => a.type === 'RS').map(a => a.keys),
      pad: profile.gamepad.on ? Object.keys(profile.gamepad.bind).map(Number) : [],
    };
  }
  async set(profile, types = {}, options = {}) {
    await this.stop();
    if (!profile) return;
    this.profile = profile;
    this.types = types;
    this.job = Runtime.plan(profile, options);
    if (!this.out.key) this.job.pairs = [];
    if (!this.out.pad) this.job.pad = [];
    const { lights, pairs, pad } = this.job;
    if (!lights && !pairs.length && !pad.length) return;
    this.pairs = pairs.map(([a, b]) => new DeeperWins(a, b));
    // If the pressed flag turns out to be cancelled together with a neutral pair, work it out from depth.
    this.states = options.rawBits === false ? new Map(pairs.flat().map(p => [p, new KeyState()])) : null;
    this.stored = this.states && toSlot(profile, types, options);
    this.engine = lights ? new LightEngine(profile.lighting) : null;
    this.fast = chunk([...new Set([...pairs.flat(), ...pad])], MAX_TRAVEL_KEYS);
    const rest = this.job.lightTravel ? POSITIONS.filter(p => !this.fast.flat().includes(p)) : [];
    this.slow = chunk(rest, MAX_TRAVEL_KEYS);
    this.travel = {};
    this.error = null;
    this.running = true;
    this.loop = this.run().catch(e => { this.error = e.message; }).finally(() => { this.running = false; this.letGo(); });
  }
  async stop() {
    if (!this.running) return;
    this.running = false;
    await this.loop;
    if (this.engine && !this.kb.link.closed) await this.kb.endLive().catch(() => {});
    this.engine = null;
  }
  /** Never leave a key or stick held when the loop ends, however it ends. */
  letGo() {
    for (const pair of this.pairs ?? []) this.send(pair.release());
    if (this.job?.pad.length) this.out.pad?.(null);
  }
  send(events) { for (const e of events) this.out.key(this.profile.keymap[0][e.key], e.down); }

  async run() {
    let nextFrame = 0, turn = 0, frames = 0, misses = 0, since = this.now();
    while (this.running) {
      const start = this.now();
      try {
        for (const part of this.fast) await this.read(part);
        // Lighting keys are read a packet at a time between frames, so they never hold up the fast keys.
        if (this.slow.length) await this.read(this.slow[turn++ % this.slow.length]);
        misses = 0;
      } catch (e) {
        // One lost answer is normal. Several in a row means the keyboard is gone or busy.
        if (this.kb.link.closed || ++misses > 5) throw e;
      }
      if (!this.running) break;
      for (const pair of this.pairs) {
        this.send(pair.update(...pair.keys.map(k => this.finger(k))));
        // The keyboard's own release can reach Windows just after our press and undo it.
        if (pair.both && this.out.isDown && !this.out.isDown(this.profile.keymap[0][pair.sent])) this.send([{ key: pair.sent, down: true }]);
      }
      if (this.job.pad.length) this.out.pad(padReport(this.profile.gamepad, this.travel));
      const t = this.now();
      if (this.engine && t >= nextFrame) {
        nextFrame = Math.max(t, nextFrame + 1 / FPS);
        const depth = Object.fromEntries(Object.entries(this.travel).map(([p, v]) => [p, v.mm / switchTravel(this.types[p])]));
        await this.kb.liveColors(this.engine.frame(t, depth));
        frames++;
      }
      if (t - since >= 1) { this.fps = Math.round(frames / (t - since)); this.polls = Math.round(this.count / (t - since)); frames = this.count = 0; since = t; }
      const busy = this.fast.length || this.slow.length;
      const spare = busy ? 0 : Math.max(0, nextFrame - this.now());
      // Always give the event loop a turn, so saving settings and stopping stay responsive.
      if (spare > 0.002 || this.now() - start < 0.0004) await new Promise(r => setTimeout(r, spare * 1000));
      else await new Promise(r => (typeof setImmediate === 'function' ? setImmediate(r) : setTimeout(r, 0)));
    }
  }
  finger(k) {
    const t = this.travel[k] ?? { mm: 0, pressed: false };
    if (!this.states) return t;
    const s = this.stored;
    return { mm: t.mm, pressed: this.states.get(k).update(t.mm, { actuation: s.actuation[k], rapid: s.rapid[k], deadzone: s.deadzones[k] }, switchTravel(this.types[k])) };
  }
  count = 0;
  async read(part) {
    const got = await this.kb.travel(part);
    this.count++;
    const t = this.now();
    for (const p of part) this.engine?.key(p, got[p].pressed, t);
    Object.assign(this.travel, got);
  }
}

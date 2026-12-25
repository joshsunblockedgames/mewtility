//! Everything that needs the PC while you type: streamed lighting, Rappy Snappy and the gamepad.
use crate::effects::{Engine, Frame, Lighting};
use crate::gamepad::{Input, Pad, Report};
use crate::keylogic::{rapid_deadzone, DeeperWins, Finger, KeySet, KeyState};
use crate::layout::{index, KEYS, N};
use crate::protocol::{switch_travel, Keyboard, Res, MAX_TRAVEL_KEYS};
use crate::vigem::VirtualPad;
use serde_json::Value;
use std::collections::BTreeMap;
use std::time::Instant;

/// What one saved profile needs from the PC.
pub struct Plan { profile: Value, links: Vec<String>, pub lights: bool, pub pairs: usize, pub pad: bool }
impl Plan {
    pub fn new(profile: &Value, deeper: bool) -> Plan {
        // Only what runs here is kept in memory, and compared to see whether anything changed.
        let mut p = Value::Object(Default::default());
        for k in ["lighting", "advanced", "gamepad", "tachyon", "actuation", "rapid", "deadzones", "split", "continuous"] { p[k] = profile[k].clone(); }
        p["keymap"] = Value::Array(vec![profile["keymap"][0].clone()]);
        let l = &p["lighting"];
        let lights = l["engine"] == "effects" && p["tachyon"] != true && Lighting::read(l).animated();
        if !lights { p["lighting"] = Value::Null; }
        let pairs = if deeper { 0 } else { p["advanced"].as_array().into_iter().flatten().filter(|a| a["type"] == "RS").count() };
        let pad = p["gamepad"]["on"] == true;
        if pairs == 0 { for k in ["advanced", "actuation", "rapid", "deadzones", "keymap"] { p[k] = Value::Null; } }
        if !pad { p["gamepad"] = Value::Null; }
        Plan { profile: p, lights, pairs, pad, links: profile["links"].as_array().into_iter().flatten().filter_map(|l| l.as_str().map(str::to_lowercase)).collect() }
    }
    pub fn runs(&self) -> bool { self.lights || self.pairs > 0 || self.pad }
    pub fn linked(&self) -> bool { !self.links.is_empty() }
    pub fn links_to(&self, app: Option<&str>) -> bool { app.is_some_and(|a| self.links.iter().any(|l| l == a)) }
    pub fn same(&self, other: &Plan) -> bool { self.profile == other.profile }
}

/// Where key presses go. The tests write them down instead of typing them.
pub enum Keys { Windows, Recorded(Vec<(u32, bool)>) }
impl Keys {
    fn send(&mut self, usage: u32, down: bool) { match self { Keys::Windows => crate::win::send_key(usage, down), Keys::Recorded(l) => l.push((usage, down)) } }
    fn is_down(&self, usage: u32) -> bool { match self { Keys::Windows => crate::win::is_down(usage), Keys::Recorded(l) => l.iter().rev().find(|e| e.0 == usage).is_none_or(|e| e.1) } }
}

struct Pair { logic: DeeperWins, usage: [u32; 2], sets: Option<[(KeySet, KeyState); 2]> }
pub struct Runtime {
    engine: Option<Engine>, pairs: Vec<Pair>, pad: Option<Pad>,
    fast: Vec<Vec<u16>>, slow: Vec<Vec<u16>>, turn: usize,
    max: [f64; N], fingers: [Finger; N], depth: [f64; N],
    start: Instant, next_frame: f64, next_slow: f64, next_fast: f64, shown: Option<Frame>, sent_at: f64, dirty: bool, active: bool, idle: bool, idle_at: f64,
    misses: u32, frames: u32, count: u32, since: f64, pub fps: u32, pub polls: u32, buf: Vec<Finger>,
}
fn chunks(l: &[u16]) -> Vec<Vec<u16>> { l.chunks(MAX_TRAVEL_KEYS).map(<[u16]>::to_vec).collect() }

impl Runtime {
    pub fn new(plan: &Plan, types: &BTreeMap<u16, u8>, raw_bits: bool, now: Instant) -> Runtime {
        let p = &plan.profile;
        let max = std::array::from_fn(|i| switch_travel(types.get(&KEYS[i].pos).copied().unwrap_or(28)));
        let engine = plan.lights.then(|| Engine::new(Lighting::read(&p["lighting"])));
        let set = |k: u16| {
            let (id, travel) = (k.to_string(), index(k).map_or(3.4, |i| max[i]));
            let n = |v: &Value, d: f64| v.as_f64().unwrap_or(d);
            let (r, z) = (&p["rapid"][&id], &p["deadzones"][&id]);
            let press = n(&r["press"], 0.4);
            let actuation = n(&p["actuation"][&id], 1.6);
            let mut s = KeySet { actuation, rapid: r["on"] == true, press, release: if p["split"] == true { n(&r["release"], press) } else { press }, dead: z["on"] == true, top: n(&z["top"], 0.1), bottom: n(&z["bottom"], 0.1) };
            rapid_deadzone(&mut s, p["continuous"] == true, travel);
            s.actuation = actuation.min(travel);
            (s, KeyState::default())
        };
        let pairs: Vec<Pair> = if plan.pairs == 0 { Vec::new() } else {
            p["advanced"].as_array().into_iter().flatten().filter(|a| a["type"] == "RS").filter_map(|a| {
                let k = [a["keys"][0].as_u64()? as u16, a["keys"][1].as_u64()? as u16];
                (index(k[0]).is_some() && index(k[1]).is_some()).then(|| Pair {
                    logic: DeeperWins::new(k), usage: k.map(|k| p["keymap"][0][k.to_string()].as_u64().unwrap_or(0) as u32),
                    // If the pressed flag turns out to be cancelled together with a neutral pair, work it out from depth.
                    sets: (!raw_bits).then(|| k.map(set)),
                })
            }).collect()
        };
        let pad = plan.pad.then(|| Pad::read(&p["gamepad"]));
        let mut quick: Vec<u16> = pairs.iter().flat_map(|p| p.logic.keys).chain(pad.iter().flat_map(|p| p.bind.iter().map(|b| b.0))).filter(|k| index(*k).is_some()).collect();
        quick.sort_unstable();
        quick.dedup();
        let rest: Vec<u16> = if engine.as_ref().is_some_and(|e| e.l.wants_travel()) { crate::layout::READING.iter().copied().filter(|k| !quick.contains(k)).collect() } else { Vec::new() };
        Runtime {
            engine, pairs, pad, fast: chunks(&quick), slow: chunks(&rest), turn: 0, max, fingers: [(0.0, false); N], depth: [0.0; N], start: now,
            next_frame: 0.0, next_slow: 0.0, next_fast: 0.0, shown: None, sent_at: -1.0, dirty: true, active: false, idle: false, idle_at: 0.0, misses: 0, frames: 0, count: 0, since: 0.0, fps: 0, polls: 0, buf: Vec::with_capacity(9),
        }
    }
    /// Key presses depend on this loop, so it may not be slowed down.
    pub fn urgent(&self) -> bool { !self.fast.is_empty() }

    fn read(&mut self, kb: &mut Keyboard, part: &[u16], t: f64) -> Res<bool> {
        kb.travel(part, &mut self.buf)?;
        self.count += 1;
        let mut held = false;
        for (p, f) in part.iter().zip(&self.buf) {
            let i = index(*p).expect("known key");
            if let Some(e) = &mut self.engine { e.key(*p, f.1, t); }
            if self.fingers[i] != *f { self.fingers[i] = *f; self.depth[i] = f.0 / self.max[i]; self.dirty = true; }
            held |= f.0 > 0.05 || f.1;
        }
        Ok(held)
    }
    /// Does whatever is due and returns how many seconds may pass before the next call.
    pub fn tick(&mut self, kb: &mut Keyboard, keys: &mut Keys, pad: Option<&mut VirtualPad>, sim_pad: &mut Option<Report>) -> Res<f64> {
        let t = self.start.elapsed().as_secs_f64();
        if let Err(e) = self.poll(kb, t) {
            // One lost answer is normal. Several in a row means the keyboard is gone or busy.
            self.misses += 1;
            if kb.pipe.closed() || self.misses > 5 { return Err(e); }
        } else { self.misses = 0; }
        for p in &mut self.pairs {
            let f = p.logic.keys.map(|k| {
                let i = index(k).expect("known key");
                (i, self.fingers[i])
            });
            let [a, b] = match &mut p.sets {
                None => f.map(|x| x.1),
                Some(s) => std::array::from_fn(|n| { let (i, (mm, _)) = f[n]; (mm, s[n].1.update(mm, &s[n].0, self.max[i])) }),
            };
            let (second, codes) = (p.logic.keys[1], p.usage);
            let usage = |k: u16| codes[(k == second) as usize];
            for (k, down) in p.logic.update(a, b) { keys.send(usage(k), down); }
            // The keyboard's own release can reach Windows just after our press and undo it.
            if let (true, Some(k)) = (p.logic.both, p.logic.sent) { if !keys.is_down(usage(k)) { keys.send(usage(k), true); } }
        }
        if let Some(g) = &self.pad {
            let r = g.report(|p| index(p).map(|i| self.fingers[i]));
            match pad { Some(pad) => pad.send(r), None => *sim_pad = Some(r) }
        }
        let t = self.start.elapsed().as_secs_f64();
        if t >= self.next_frame { self.draw(kb, t)?; }
        if t - self.since >= 1.0 {
            let span = t - self.since;
            self.fps = (self.frames as f64 / span).round() as u32;
            self.polls = (self.count as f64 / span).round() as u32;
            (self.frames, self.count, self.since) = (0, 0, t);
        }
        let mut next = if self.engine.is_some() { self.next_frame } else { t + 1.0 };
        if !self.slow.is_empty() { next = next.min(self.next_slow); }
        if !self.fast.is_empty() { next = next.min(self.next_fast); }
        Ok((next - self.start.elapsed().as_secs_f64()).max(0.0))
    }
    fn poll(&mut self, kb: &mut Keyboard, t: f64) -> Res<()> {
        if !self.fast.is_empty() && t >= self.next_fast {
            let parts = std::mem::take(&mut self.fast);
            let held: Res<bool> = parts.iter().try_fold(false, |h, p| Ok(h | self.read(kb, p, t)?));
            self.fast = parts;
            // As fast as the keyboard answers while a key is down, every 2 ms otherwise.
            self.next_fast = t + if held? { 0.0 } else { 0.002 };
        }
        if !self.slow.is_empty() && t >= self.next_slow {
            // A packet at a time between frames, so lighting never holds up the fast keys.
            let part = std::mem::take(&mut self.slow[self.turn]);
            let r = self.read(kb, &part, t);
            self.slow[self.turn] = part;
            self.turn = (self.turn + 1) % self.slow.len();
            if t >= self.idle_at { self.idle = crate::win::idle_seconds() > 3.0; self.idle_at = t + 0.05; }
            // Nobody at the PC: look less often. A key that types wakes this up straight away.
            self.next_slow = t + if self.active { 0.002 } else if self.idle { 0.012 } else { 0.004 };
            r?;
        }
        Ok(())
    }
    fn draw(&mut self, kb: &mut Keyboard, t: f64) -> Res<()> {
        let Some(e) = &mut self.engine else { self.next_frame = t + 1.0; return Ok(()) };
        let moving = self.depth.iter().any(|d| *d > 0.01);
        let fps = e.rate(moving);
        // One more picture after movement ends, so nothing is left half lit.
        if fps > 0.0 || self.dirty || self.active {
            let f = e.frame(t, &self.depth);
            self.dirty = false;
            if self.shown != Some(f) { self.shown = Some(f); self.sent_at = -1.0; }
        }
        self.active = fps >= 60.0;
        // Unchanged pictures are not sent again, except now and then in case the keyboard lets go of them.
        if t - self.sent_at >= 0.25 { if let Some(f) = &self.shown { kb.live(f)?; self.sent_at = t; self.frames += 1; } }
        let gap = 1.0 / if fps > 0.0 { fps } else if self.slow.is_empty() && self.fast.is_empty() { 4.0 } else { 60.0 };
        self.next_frame = t.max(self.next_frame + gap).min(t + gap);
        Ok(())
    }
    /// Never leaves a key or stick held, however the loop ends.
    pub fn stop(&mut self, kb: Option<&mut Keyboard>, keys: &mut Keys, pad: Option<&mut VirtualPad>, sim_pad: &mut Option<Report>) {
        for p in &mut self.pairs { for (k, down) in p.logic.release() { keys.send(p.usage[(k == p.logic.keys[1]) as usize], down); } }
        if self.pad.is_some() { match pad { Some(p) => p.send(Report::default()), None => *sim_pad = None } }
        if let (Some(_), Some(kb)) = (&self.engine, kb) { let _ = kb.end_live(); }
    }
    pub fn pad_keys(&self) -> usize { self.pad.as_ref().map_or(0, |p| p.bind.iter().filter(|b| matches!(b.1, Input::Axis(_) | Input::Button(_))).count()) }
}

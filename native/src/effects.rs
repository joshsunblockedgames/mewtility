//! Streamed lighting: one base layer, then effect layers on top. Mirrors core/effects.js, which
//! draws the preview, and is checked against it frame by frame in tests/parity.rs.
use crate::layout::{index, KEYS, N, NUMBER_ROW, RGB_ARROWS};
use serde_json::Value;
use std::f64::consts::PI;

pub type Rgb = [f64; 3];
pub type Frame = [[u8; 3]; N];

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Kind { Static, Wave, Cycle, Noise, Spiral, Jelly, Scan, Breath, Ripple, Touch, Aoe, Mixing, Trail, RtDisplay }
use Kind::*;

/// One layer. Settings a layer does not have stay at zero.
#[derive(Clone, Debug)]
pub struct Layer {
    pub kind: Kind,
    speed: f64, scale: f64, spin: f64, twist: f64, width: f64, fade: f64, floor: f64,
    primary: Rgb, secondary: Rgb,
    spin_cw: bool, twist_cw: bool, curve: bool, random: bool, inverted: bool,
    /// Wave: left. Scan: horizontal. Trail: inverted.
    flag: bool,
    /// Trail: 0 base layer, 1 random, 2 single colour.
    colour: u8,
}
pub fn hex(s: &str) -> Option<Rgb> {
    let v = u32::from_str_radix(s.strip_prefix('#').filter(|h| h.len() == 6)?, 16).ok()?;
    Some([(v >> 16 & 255) as f64, (v >> 8 & 255) as f64, (v & 255) as f64])
}
impl Layer {
    pub fn read(v: &Value) -> Layer {
        let kind = match v["type"].as_str().unwrap_or("") {
            "Wave" => Wave, "Cycle" => Cycle, "Noise" => Noise, "Spiral" => Spiral, "Jelly" => Jelly, "Scan" => Scan, "Breath" => Breath,
            "Ripple" => Ripple, "Touch" => Touch, "AOE" => Aoe, "Mixing" => Mixing, "Trail" => Trail, "RT display" => RtDisplay, _ => Static,
        };
        let n = |k: &str| v[k].as_f64().unwrap_or(0.0);
        let b = |k: &str| v[k].as_bool().unwrap_or(false);
        let c = |k: &str| v[k].as_str().and_then(hex).unwrap_or([255.0; 3]);
        Layer {
            kind, speed: n("speed").max(1.0), scale: n("scale"), spin: n("spin"), twist: n("twist"), width: n("width"), fade: n("fade"), floor: n("floor") / 255.0,
            primary: c("primary"), secondary: c("secondary"), spin_cw: b("spinCw"), twist_cw: b("twistCw"), curve: b("curve"), random: b("random"), inverted: b("inverted"),
            flag: matches!(v["direction"].as_str(), Some("Left" | "Horizontal" | "Inverted")),
            colour: match v["colour"].as_str() { Some("Random Colours") => 1, Some("Single Colour") => 2, _ => 0 },
        }
    }
    /// Does it react to keys, so that key travel has to be read?
    pub fn wants_travel(&self) -> bool { matches!(self.kind, Jelly | Touch | Aoe | Mixing | RtDisplay | Ripple | Trail) }
}
pub struct Lighting { pub base: Layer, pub fx: Vec<Layer>, pub colors: [Rgb; N], pub brightness: f64 }
impl Lighting {
    pub fn read(l: &Value) -> Lighting {
        Lighting {
            base: Layer::read(&l["base"]), fx: l["fx"].as_array().map(|a| a.iter().map(Layer::read).collect()).unwrap_or_default(),
            colors: std::array::from_fn(|i| l["colors"][KEYS[i].pos.to_string()].as_str().and_then(hex).unwrap_or([0.0; 3])), brightness: l["brightness"].as_f64().unwrap_or(1.0),
        }
    }
    pub fn animated(&self) -> bool { self.base.kind != Static || !self.fx.is_empty() }
    pub fn wants_travel(&self) -> bool { self.fx.iter().any(Layer::wants_travel) }
}

fn clamp(v: f64) -> f64 { v.clamp(0.0, 1.0) }
fn smooth(v: f64) -> f64 { let v = clamp(v); v * v * (3.0 - 2.0 * v) }
fn mix(a: Rgb, b: Rgb, t: f64) -> Rgb { std::array::from_fn(|i| a[i] + (b[i] - a[i]) * t) }
fn hue(h: f64) -> Rgb {
    let h = h.rem_euclid(1.0) * 6.0;
    let f = |n: f64| { let k = (n + h) % 6.0; 255.0 * (1.0 - k.min(4.0 - k).clamp(0.0, 1.0)) };
    [f(5.0), f(3.0), f(1.0)]
}
fn hash(x: f64, y: f64, z: f64) -> f64 { let n = (x * 127.1 + y * 311.7 + z * 74.7).sin() * 43758.5453; n - n.floor() }
fn noise(x: f64, y: f64, z: f64) -> f64 {
    let (i, j, k) = (x.floor(), y.floor(), z.floor());
    let (u, v, w) = (smooth(x - i), smooth(y - j), smooth(z - k));
    let l = |a: f64, b: f64, t: f64| a + (b - a) * t;
    let face = |d: f64| l(l(hash(i, j, k + d), hash(i + 1.0, j, k + d), u), l(hash(i, j + 1.0, k + d), hash(i + 1.0, j + 1.0, k + d), u), v);
    l(face(0.0), face(1.0), w)
}

struct Press { key: usize, t: f64, up: Option<f64>, hue: f64 }
pub struct Engine { pub l: Lighting, presses: Vec<Press>, down: [bool; N], seed: u32, pub fixed_hue: Option<f64> }

impl Engine {
    pub fn new(l: Lighting) -> Engine { Engine { l, presses: Vec::new(), down: [false; N], seed: 0x9e37_79b9, fixed_hue: None } }
    fn random(&mut self) -> f64 {
        self.seed ^= self.seed << 13; self.seed ^= self.seed >> 17; self.seed ^= self.seed << 5;
        self.fixed_hue.unwrap_or(self.seed as f64 / u32::MAX as f64)
    }
    /// Record a key going down or up. `t` is in seconds.
    pub fn key(&mut self, pos: u16, down: bool, t: f64) {
        let Some(key) = index(pos) else { return };
        if self.down[key] == down { return; }
        self.down[key] = down;
        if down {
            let hue = self.random();
            self.presses.push(Press { key, t, up: None, hue });
            if self.presses.len() > 48 { self.presses.remove(0); }
        } else { for p in self.presses.iter_mut().filter(|p| p.key == key && p.up.is_none()) { p.up = Some(t); } }
    }
    /// How many new pictures a second are worth drawing right now. Zero means nothing is moving.
    pub fn rate(&self, moving: bool) -> f64 {
        let fx = |k: &[Kind]| self.l.fx.iter().any(|f| k.contains(&f.kind));
        if moving || !self.presses.is_empty() && fx(&[Ripple, Trail]) || fx(&[Scan]) { 60.0 }
        else if self.l.base.kind != Static || fx(&[Breath]) { 30.0 } else { 0.0 }
    }
    /// `travel` is how far each key is pressed, from 0 to 1.
    pub fn frame(&mut self, t: f64, travel: &[f64; N]) -> Frame {
        let l = &self.l;
        let held: Vec<(usize, f64)> = travel.iter().enumerate().filter(|(_, v)| **v > 0.0).map(|(i, v)| (i, clamp(*v))).collect();
        let mut out = [[0; 3]; N];
        for i in 0..N {
            let mut c = base(&l.base, i, t, &l.colors);
            for f in &l.fx { c = self.layer(f, i, c, t, travel, &held); }
            out[i] = c.map(|v| (v.clamp(0.0, 255.0) * l.brightness + 0.5).floor() as u8);
        }
        self.presses.retain(|p| p.t > t - 6.0 || p.up.is_none());
        out
    }
    /// Most layers dim the base to its floor and light it back up where the effect is.
    fn layer(&self, f: &Layer, i: usize, c: Rgb, t: f64, travel: &[f64; N], held: &[(usize, f64)]) -> Rgb {
        let k = &KEYS[i];
        let shape = |v: f64| if f.curve { v * v } else { v };
        let depth = |i: usize| shape(clamp(travel[i]));
        let lit = |m: f64, color: Rgb| mix(c.map(|v| v * f.floor), color, clamp(m));
        let away = |j: usize| (k.cx - KEYS[j].cx).hypot(k.cy - KEYS[j].cy);
        let near = |g: &dyn Fn(f64, f64) -> f64| held.iter().map(|&(j, v)| (j, shape(v))).filter(|(_, d)| *d > 0.02).fold(0.0, |m: f64, (j, d)| m.max(g(d, away(j))));
        match f.kind {
            Jelly => lit(near(&|d, r| clamp(1.0 + d * 3.5 - r)), c),
            Aoe => lit(near(&|d, r| d * smooth(1.35 - r / 2.6)), c),
            Scan => {
                let span = if f.flag { 16.0 } else { 5.0 };
                let at = (t * f.speed) % (span * 2.0);
                let head = if at < span { at } else { span * 2.0 - at };
                let gap = (((if f.flag { k.cx } else { k.cy }) - head).abs() - if f.flag { k.w / 2.0 } else { 0.5 }).max(0.0);
                lit(1.0 - (gap - (f.width - 1.0) / 2.0).max(0.0), c)
            }
            Breath => lit(0.5 + 0.5 * (t / (f.speed / 4.0) * PI * 2.0).cos(), c),
            Ripple => {
                let (mut m, mut color) = (0.0, c);
                let life = f.fade * 0.015 + 0.35;
                for p in &self.presses {
                    let age = t - p.t;
                    if age >= life { continue; }
                    let ring = clamp(1.2 - (away(p.key) - age * f.speed).abs()) * clamp(1.0 - age / life);
                    if ring > m { m = ring; if f.random { color = hue(p.hue); } }
                }
                if f.inverted { lit(1.0 - m, c) } else { lit(m, color) }
            }
            Trail => {
                let (mut m, mut h) = (0.0, 0.0);
                for p in self.presses.iter().filter(|p| p.key == i) {
                    let v = p.up.map_or(1.0, |up| clamp(1.0 - (t - up) / (f.speed / 4.0)));
                    if v >= m { m = v; h = p.hue; }
                }
                let color = match f.colour { 1 => hue(h), 2 => f.primary, _ => c };
                if f.flag { lit(1.0 - m, c) } else { lit(m, color) }
            }
            Touch => match NUMBER_ROW.iter().position(|&n| n == i) {
                Some(n) => lit(held.iter().fold(0.0, |m: f64, &(_, v)| m.max(shape(v))) * 10.0 - n as f64, c),
                None => lit(0.0, c),
            },
            Mixing => RGB_ARROWS.map(|a| depth(a) * 255.0),
            RtDisplay => if depth(i) < 0.03 { lit(0.0, c) } else if self.down[i] { [0.0, 255.0, 60.0] } else { [255.0, 30.0, 30.0] },
            _ => c,
        }
    }
}
fn base(b: &Layer, i: usize, t: f64, colors: &[Rgb; N]) -> Rgb {
    let k = &KEYS[i];
    match b.kind {
        Wave => hue(k.cx / 16.0 + if b.flag { 1.0 } else { -1.0 } * t / (b.speed / 4.0)),
        Cycle => hue(t / (b.speed / 4.0)),
        Noise => {
            let s = 0.08 + b.scale / 100.0 * 0.9;
            mix(b.primary, b.secondary, smooth((noise(k.cx * s, k.cy * s, t * b.speed / 60.0) - 0.2) / 0.6))
        }
        Spiral => {
            let (x, y) = (k.cx - 8.0, (k.cy - 2.5) * 1.6);
            let phase = if b.spin_cw { -1.0 } else { 1.0 } * t * b.spin / 127.0 * 6.0 + y.atan2(x) * 2.0 + if b.twist_cw { 1.0 } else { -1.0 } * x.hypot(y) * b.twist / 127.0;
            mix(b.primary, b.secondary, smooth(0.5 + 0.5 * phase.sin()))
        }
        _ => colors[i],
    }
}

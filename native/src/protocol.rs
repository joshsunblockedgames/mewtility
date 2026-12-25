//! AULA HERO wire protocol. Every packet is 63 bytes on HID report 9. See PROTOCOL.md for the layout,
//! where each fact comes from, and what is still unproven on a MINI.
use crate::effects::Frame;
use crate::layout::{KEYS, READING};
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;
use std::time::{Duration, Instant};

pub const VENDOR_ID: u16 = 0x372e;
pub const REPORT_ID: u8 = 9;
pub const FRAME: usize = 63;
pub const SLOTS: u8 = 3;
/// Asking for more than nine keys' travel in one packet has restarted a real keyboard.
pub const MAX_TRAVEL_KEYS: usize = 9;
pub type Packet = [u8; FRAME];
pub type Res<T> = Result<T, String>;

const POLLING: [(u64, u8); 7] = [(1000, 0), (500, 1), (250, 2), (125, 3), (8000, 4), (4000, 5), (2000, 6)];
const ADV: [&str; 6] = ["TGL", "MT", "DKS", "SOCD", "MPT", "END"];

pub fn switch_travel(kind: u8) -> f64 {
    match kind { 0 => 4.0, 2 | 6 => 3.7, 7 | 10 | 18 | 34 => 3.5, 25 => 2.8, 27 | 60 | 63 => 3.3, 28 | 32 | 40 => 3.0, _ => 3.4 }
}
pub fn checksum(p: &Packet) -> u8 { 255 - p[..FRAME - 1].iter().fold(REPORT_ID, |s, b| s.wrapping_add(*b)) }

#[derive(Clone, Copy)]
pub struct Opt { ty: u8, total: u8, index: u8, len: Option<u8>, timeout: u64, tries: u8, keyed: bool }
const OPT: Opt = Opt { ty: 0, total: 1, index: 0, len: None, timeout: 500, tries: 3, keyed: false };
/// For answers that start with the key asked about. A slow keyboard can answer a repeated question twice,
/// and the second answer must not pass for the one to the next question.
const KEYED: Opt = Opt { keyed: true, ..OPT };
const WRITE: Opt = Opt { timeout: 1000, ..OPT };

pub fn frame(cmd: u8, sub: u8, data: &[u8], o: Opt) -> Packet {
    assert!(data.len() <= 56, "a packet holds at most 56 data bytes");
    let mut p = [0; FRAME];
    p[..6].copy_from_slice(&[cmd, sub, o.ty, o.total, o.index, o.len.unwrap_or(data.len() as u8)]);
    p[6..6 + data.len()].copy_from_slice(data);
    p[62] = checksum(&p);
    p
}
/// Only commands this driver understands may reach the keyboard. Factory reset (0x11), firmware
/// updates and anything unknown are refused here, and nothing can send a packet without passing it.
pub fn assert_safe(p: &Packet) -> Res<()> {
    if p[62] != checksum(p) { return Err("Refused: malformed packet".into()); }
    let ok = match (p[0], p[1]) {
        (0x82 | 0x83 | 0x84 | 0x86 | 0x87 | 0x90 | 0x92 | 0x93 | 0x95 | 0x96 | 0x99 | 0x9a, _) => true,
        (0x03 | 0x05 | 0x06 | 0x10 | 0x12 | 0x13 | 0x15 | 0x16 | 0x19 | 0x1a, _) => true,
        (0x04, 0x01 | 0x06 | 0x11 | 0x13 | 0x15 | 0x17 | 0x18 | 0x19) => true,
        (0x08, 1 | 2) | (0x94, 0 | 4 | 5) | (0x98, 0..=2) => true,
        _ => false,
    };
    if !ok { return Err(format!("Refused: command 0x{:x} is not allowed", p[0])); }
    if matches!(p[0], 0x98 | 0x94) && p[5] as usize > MAX_TRAVEL_KEYS * 2 { return Err("Refused: too many keys in one travel request".into()); }
    if p[0] == 0x10 && p[6] >= SLOTS { return Err("Refused: no such profile slot".into()); }
    Ok(())
}

/// Moves raw packets. The real keyboard and the simulated one both sit behind this.
pub trait Pipe {
    fn send(&mut self, p: &Packet) -> Res<()>;
    fn recv(&mut self, wait: Duration) -> Res<Option<Packet>>;
    fn closed(&self) -> bool { false }
}
fn matches(q: &Packet, r: &Packet) -> bool {
    if r[0] != q[0] || r[3] != q[3] || r[4] != q[4] { return false; }
    // Travel reports also arrive unasked; ours is the one listing exactly the keys we asked for.
    if q[0] == 0x98 && q[1] == 1 {
        let n = q[5] as usize;
        return r[1] == 1 && r[5] as usize == n * 3 && (0..n).step_by(2).all(|i| r[6 + i * 3..8 + i * 3] == q[6 + i..8 + i]);
    }
    q[0] != 0x94 || r[1] == q[1]
}

#[derive(Clone, Copy, PartialEq, Debug, Default)]
pub struct Rapid { pub on: bool, pub press: u16, pub release: u16 }
#[derive(Clone, Copy, PartialEq, Debug, Default)]
pub struct Dead { pub on: bool, pub top: u16, pub bottom: u16 }
#[derive(Clone, Copy, PartialEq, Debug, Default)]
pub struct Light { pub mode: u8, pub rainbow: bool, pub rgb: [u8; 3], pub brightness: u8, pub speed: u8 }
/// Distances are kept in the keyboard's own steps, so comparing them is exact.
#[derive(Clone, PartialEq, Debug)]
pub enum Advanced {
    Tgl { key: u16, action: u32, delay: u16 },
    Mt { key: u16, hold: u32, tap: u32, delay: u16 },
    Dks { key: u16, depths: [u16; 4], actions: [(u32, [u8; 4]); 4] },
    Socd { keys: [u16; 2], mode: u8 },
    Mpt { key: u16, points: Vec<(u32, u16)> },
    End { key: u16, action: u32 },
}
type Table<T> = BTreeMap<u16, T>;
/// Everything stored in one profile slot.
#[derive(Clone, Default)]
pub struct Slot {
    pub types: Table<u8>, pub actuation: Table<u16>, pub rapid: Table<Rapid>, pub dead: Table<Dead>, pub keymap: [Table<u32>; 3],
    pub advanced: Option<Vec<Advanced>>, pub light: Option<Light>, pub side: Option<Light>, pub colors: Table<[u8; 3]>,
}

fn rd16(d: &[u8], i: usize) -> u16 { u16::from_be_bytes([d[i], d[i + 1]]) }
fn rd32(d: &[u8], i: usize) -> u32 { u32::from_be_bytes([d[i], d[i + 1], d[i + 2], d[i + 3]]) }
fn flat(ps: &[u16]) -> Vec<u8> { ps.iter().flat_map(|p| p.to_be_bytes()).collect() }
fn join<const A: usize>(p: u16, rest: [u8; A]) -> Vec<u8> { let mut v = p.to_be_bytes().to_vec(); v.extend(rest); v }

pub struct Keyboard {
    pub pipe: Box<dyn Pipe>,
    /// Millimetres per step, read from the keyboard.
    pub unit: f64,
    /// Which Rapid Trigger distance is stored first. Published write-ups disagree, so the keyboard check measures it.
    pub press_first: bool,
    pub model: Option<&'static str>,
    pub id: String,
    pub identity: Value,
}
impl Keyboard {
    pub fn new(pipe: Box<dyn Pipe>) -> Self { Keyboard { pipe, unit: 0.01, press_first: true, model: None, id: String::new(), identity: Value::Null } }

    fn transact(&mut self, p: &Packet, o: Opt) -> Res<Packet> {
        assert_safe(p)?;
        for _ in 0..o.tries {
            self.pipe.send(p)?;
            let end = Instant::now() + Duration::from_millis(o.timeout);
            loop {
                let left = end.saturating_duration_since(Instant::now());
                match self.pipe.recv(left)? { Some(r) if matches(p, &r) && (!o.keyed || r[6..8] == p[6..8]) => return Ok(r), Some(_) => {} None => break }
            }
        }
        Err(format!("The keyboard did not answer command 0x{:x}", p[0]))
    }
    fn ask(&mut self, cmd: u8, sub: u8, data: &[u8], o: Opt) -> Res<Vec<u8>> { Ok(self.transact(&frame(cmd, sub, data, o), o)?[6..62].to_vec()) }
    /// Live lighting is not acknowledged, so it is sent without waiting for an answer.
    fn post(&mut self, p: &Packet) -> Res<()> { assert_safe(p)?; self.pipe.send(p) }
    pub fn steps(&self, mm: f64) -> u16 { (mm / self.unit).round() as u16 }
    pub fn mm(&self, steps: u16) -> f64 { (steps as f64 * self.unit * 1000.0).round() / 1000.0 }

    pub fn identify(&mut self) -> Res<()> {
        let id: String = self.ask(0x82, 1, &[], OPT)?[..6].iter().map(|b| format!("{b:02x}")).collect();
        let fw = self.ask(0x82, 2, &[], OPT)?;
        let rt = self.ask(0x82, 6, &[], OPT)?[0];
        let ap = self.ask(0x82, 8, &[], OPT)?[0];
        let bits = self.ask(0x82, 4, &[], OPT)?[1];
        self.unit = [ap, rt, 10].into_iter().find(|v| *v > 0).unwrap() as f64 / 1000.0;
        self.model = crate::models::MODELS.iter().find(|m| m.0 == id).map(|m| m.1);
        self.identity = json!({
            "id": id, "model": self.model.unwrap_or("Unknown keyboard"), "supported": self.model.is_some(), "firmware": format!("{:02x}{:02x}", fw[1], fw[0]), "unit": self.unit,
            "advanced": ADV.iter().enumerate().filter(|(i, _)| bits >> i & 1 == 1).map(|a| *a.1).collect::<Vec<_>>(),
        });
        self.id = id;
        Ok(())
    }
    pub fn slot(&mut self) -> Res<u8> { Ok(self.ask(0x90, 0, &[0], OPT)?[0]) }
    pub fn set_slot(&mut self, i: u8) -> Res<()> { self.ask(0x10, 0, &[i], OPT).map(drop) }

    fn records<T>(&mut self, cmd: u8, sub: u8, ps: &[u16], per: usize, size: usize, decode: impl Fn(&[u8]) -> T) -> Res<Table<T>> {
        let mut out = Table::new();
        for part in ps.chunks(per) {
            let d = self.ask(cmd, sub, &flat(part), KEYED)?;
            for (p, r) in part.iter().zip(d.chunks(size)) {
                if rd16(r, 0) != *p { return Err("The keyboard answered for a different key".into()); }
                out.insert(*p, decode(r));
            }
        }
        Ok(out)
    }
    fn write_records(&mut self, cmd: u8, sub: u8, records: Vec<Vec<u8>>, per: usize) -> Res<()> {
        for part in records.chunks(per) { self.ask(cmd, sub, &part.concat(), WRITE)?; }
        Ok(())
    }
    pub fn name(&mut self, slot: u8) -> Res<String> {
        let d = self.ask(0x9a, slot, &[], OPT)?;
        let n = d[0] as usize;
        Ok(if (1..=55).contains(&n) { String::from_utf8_lossy(&d[1..1 + n]).replace(['\0', '\u{fffd}'], "").trim().to_string() } else { String::new() })
    }
    /// Calibration: repeat start about once a second, press every key fully, then stop. It cannot be undone.
    pub fn start_calibration(&mut self) -> Res<()> { self.ask(0x94, 0, &[], OPT).map(drop) }
    pub fn stop_calibration(&mut self) -> Res<()> { for _ in 0..3 { self.ask(0x94, 4, &[], OPT)?; } Ok(()) }
    fn ranges(&mut self, ps: &[u16]) -> Res<Table<[u16; 2]>> { self.records(0x94, 5, ps, 9, 6, |r| [rd16(r, 2), rd16(r, 4)]) }

    pub fn types(&mut self, ps: &[u16]) -> Res<Table<u8>> { self.records(0x95, 0, ps, 18, 3, |r| r[2]) }
    fn actuation(&mut self, ps: &[u16]) -> Res<Table<u16>> { self.records(0x93, 0, ps, 11, 5, |r| rd16(r, 2)) }
    fn set_actuation(&mut self, m: &Table<u16>) -> Res<()> { self.write_records(0x13, 0, m.iter().map(|(p, v)| { let [a, b] = v.to_be_bytes(); join(*p, [a, b, 1]) }).collect(), 11) }
    fn rapid(&mut self, ps: &[u16]) -> Res<Table<Rapid>> {
        let first = self.press_first;
        self.records(0x99, 0, ps, 6, 8, |r| { let (a, b) = (rd16(r, 3), rd16(r, 5)); Rapid { on: r[2] == 1, press: if first { a } else { b }, release: if first { b } else { a } } })
    }
    fn set_rapid(&mut self, m: &Table<Rapid>) -> Res<()> {
        let first = self.press_first;
        self.write_records(0x19, 0, m.iter().map(|(p, v)| {
            let (a, b) = if first { (v.press, v.release) } else { (v.release, v.press) };
            let ([a, b], [c, d]) = (a.max(1).to_be_bytes(), b.max(1).to_be_bytes());
            join(*p, [v.on as u8, a, b, c, d, 1])
        }).collect(), 6)
    }
    fn dead(&mut self, ps: &[u16]) -> Res<Table<Dead>> { self.records(0x96, 0, ps, 6, 8, |r| Dead { top: rd16(r, 2), bottom: rd16(r, 4), on: r[7] == 1 }) }
    fn set_dead(&mut self, m: &Table<Dead>) -> Res<()> {
        self.write_records(0x16, 0, m.iter().map(|(p, v)| { let ([a, b], [c, d]) = (v.top.to_be_bytes(), v.bottom.to_be_bytes()); join(*p, [a, b, c, d, 1, v.on as u8]) }).collect(), 6)
    }
    fn keymap(&mut self, layer: u8, ps: &[u16]) -> Res<Table<u32>> { self.records(0x83, layer, ps, 9, 6, |r| rd32(r, 2)) }
    fn set_keymap(&mut self, layer: u8, m: &Table<u32>) -> Res<()> { self.write_records(0x03, layer, m.iter().map(|(p, v)| join(*p, v.to_be_bytes())).collect(), 9) }
    fn light(&mut self, sub: u8) -> Res<Light> {
        let d = self.ask(0x84, sub, &[], OPT)?;
        Ok(Light { mode: d[0], rainbow: d[1] == 7, rgb: [d[2], d[3], d[4]], brightness: d[5], speed: d[6] })
    }
    fn set_light(&mut self, sub: u8, l: &Light) -> Res<()> {
        // The light bar declares 4 bytes when multicoloured, exactly as AULA's driver does.
        let len = Some(if sub == 6 && l.rainbow { 4 } else { 7 });
        self.ask(0x04, sub, &[l.mode, if l.rainbow { 7 } else { 0 }, l.rgb[0], l.rgb[1], l.rgb[2], l.brightness, l.speed], Opt { len, ..OPT }).map(drop)
    }
    fn colors(&mut self, ps: &[u16]) -> Res<Table<[u8; 3]>> { self.records(0x86, 0, ps, 11, 5, |r| [r[2], r[3], r[4]]) }
    fn set_colors(&mut self, m: &Table<[u8; 3]>) -> Res<()> {
        let records: Vec<_> = m.iter().map(|(p, c)| join(*p, *c)).collect();
        let total = records.len().div_ceil(11) as u8;
        for (i, part) in records.chunks(11).enumerate() { self.ask(0x06, 0, &part.concat(), Opt { total, index: i as u8, ..WRITE })?; }
        Ok(())
    }
    pub fn live(&mut self, f: &Frame) -> Res<()> { for p in live_frames(f) { self.post(&p)?; } Ok(()) }
    pub fn end_live(&mut self) -> Res<()> { self.post(&frame(0x08, 2, &[0, 0, 0], OPT)) }

    fn setting(&mut self, sub: u8) -> Res<u8> { Ok(self.ask(0x84, sub, &[0], OPT)?[0]) }
    fn set_setting(&mut self, sub: u8, v: u8) -> Res<()> { self.ask(0x04, sub, &[v], OPT).map(drop) }
    fn settings(&mut self) -> Res<Value> {
        let hz = self.setting(0x17)?;
        Ok(json!({
            "polling": POLLING.iter().find(|p| p.1 == hz).map_or(1000, |p| p.0), "mac": self.setting(0x11)? != 0, "winLock": self.setting(0x15)? != 0,
            "sleep": self.setting(0x13)?, "debounce": self.setting(0x18)? != 0, "autoCalibrate": self.setting(0x19)? != 0,
        }))
    }
    /// Depth in mm and the pressed flag of up to nine keys. Writes into `out` in the order asked.
    pub fn travel(&mut self, ps: &[u16], out: &mut Vec<(f64, bool)>) -> Res<()> {
        let o = Opt { timeout: 120, tries: 2, ..OPT };
        let r = self.transact(&frame(0x98, 1, &flat(ps), o), o)?;
        out.clear();
        out.extend((0..ps.len()).map(|i| (self.mm(rd16(&r, 8 + i * 6)), r[10 + i * 6] & 0x80 != 0)));
        Ok(())
    }
    fn advanced(&mut self) -> Res<Vec<Advanced>> {
        let r = self.transact(&frame(0x92, 0, &[], OPT), OPT)?;
        let (mut list, mut seen) = (Vec::<Advanced>::new(), Vec::new());
        for i in (0..(r[5] as usize).min(56)).step_by(2) {
            let p = rd16(&r, 6 + i);
            if seen.contains(&p) { continue; }
            let a = Advanced::decode(&self.transact(&frame(0x92, 0, &p.to_be_bytes(), OPT), OPT)?)?;
            seen.extend(a.keys());
            list.push(a);
        }
        Ok(list)
    }
    fn set_advanced(&mut self, a: &Advanced) -> Res<()> { self.transact(&a.encode(), WRITE).map(drop) }
    fn clear_advanced(&mut self, keys: &[u16]) -> Res<()> { for p in keys { self.ask(0x12, 0, &join(*p, [0]), WRITE)?; } Ok(()) }
    /// Replaces every macro on the keyboard. It cannot send them back, so the PC keeps the originals.
    fn set_macros(&mut self, macros: &Value) -> Res<()> {
        let blob = macro_blob(macros)?;
        let total = blob.len().div_ceil(56) as u8;
        for (i, part) in blob.chunks(56).enumerate() { self.ask(0x05, 0, part, Opt { total, index: i as u8, ..WRITE })?; }
        Ok(())
    }

    /// Everything stored in the active slot.
    pub fn read_slot(&mut self) -> Res<Slot> {
        let ps = &READING;
        Ok(Slot {
            types: self.types(ps)?, actuation: self.actuation(ps)?, rapid: self.rapid(ps)?, dead: self.dead(ps)?, keymap: [self.keymap(0, ps)?, self.keymap(1, ps)?, self.keymap(2, ps)?],
            advanced: Some(self.advanced()?), light: Some(self.light(1)?), side: Some(self.light(6)?), colors: self.colors(ps)?,
        })
    }
    fn backup(&mut self) -> Res<Value> {
        let active = self.slot()?;
        let mut slots = Vec::new();
        let read = (0..SLOTS).try_for_each(|i| { self.set_slot(i)?; let s = self.read_slot()?; slots.push(self.slot_json(&s)); Ok(()) });
        self.set_slot(active)?;
        read.map_err(|e: String| e)?;
        Ok(json!({ "format": "mewtility-backup", "version": 1, "identity": self.identity, "active": active, "settings": self.settings()?, "slots": slots }))
    }
    /// Writes only what differs, then reads everything back. Returns how many values changed.
    pub fn write_slot(&mut self, slot: u8, want: &Slot) -> Res<usize> {
        if self.slot()? != slot { self.set_slot(slot)?; }
        let have = self.read_slot()?;
        let d = Diff::new(&have, want);
        // A key can hold only one advanced binding, so old ones go first.
        for a in &d.removed { self.clear_advanced(&a.keys())?; }
        for i in 0..3 { if !d.keymap[i].is_empty() { self.set_keymap(i as u8, &d.keymap[i])?; } }
        self.set_actuation(&d.actuation)?;
        self.set_rapid(&d.rapid)?;
        self.set_dead(&d.dead)?;
        for a in &d.added { self.set_advanced(a)?; }
        self.set_colors(&d.colors)?;
        if let Some(l) = &d.light { self.set_light(1, l)?; }
        if let Some(l) = &d.side { self.set_light(6, l)?; }
        let n = d.count();
        if n > 0 {
            let left = Diff::new(&self.read_slot()?, want);
            if left.count() > 0 { return Err(format!("{} of {n} changes did not stick: {}", left.count(), left.what())); }
        }
        Ok(n)
    }

    /// Carries out one request from the interface. Method names and shapes match core/protocol.js.
    pub fn call(&mut self, method: &str, a: &Value) -> Res<Value> {
        let ps: Vec<u16> = a[0].as_array().map_or_else(|| READING.to_vec(), |l| l.iter().filter_map(|v| v.as_u64().map(|n| n as u16)).collect());
        if ps.iter().any(|p| crate::layout::index(*p).is_none()) { return Err("There is no such key".into()); }
        let byte = |v: &Value| v.as_u64().filter(|n| *n < 256).map(|n| n as u8).ok_or_else(|| "That value is out of range".to_string());
        Ok(match method {
            "getSlot" => json!(self.slot()?),
            "getName" => json!(self.name(byte(&a[0])?)?),
            "getTypes" => table(&self.types(&ps)?, |v| json!(v)),
            "getActuation" => { let t = self.actuation(&ps)?; table(&t, |v| json!(self.mm(*v))) }
            "getRapid" => { let t = self.rapid(&ps)?; table(&t, |v| self.rapid_json(v)) }
            "getDeadzones" => { let t = self.dead(&ps)?; table(&t, |v| self.dead_json(v)) }
            "getAdvanced" => { let l = self.advanced()?; json!(l.iter().map(|v| v.json(self)).collect::<Vec<_>>()) }
            "getSettings" => self.settings()?,
            "getRanges" => table(&self.ranges(&ps)?, |v| json!({ "low": v[0], "high": v[1] })),
            "travel" => {
                if ps.is_empty() || ps.len() > MAX_TRAVEL_KEYS { return Err("Between one and nine keys at a time".into()); }
                let mut out = Vec::new();
                self.travel(&ps, &mut out)?;
                Value::Object(ps.iter().zip(out).map(|(p, (mm, pressed))| (p.to_string(), json!({ "mm": mm, "pressed": pressed }))).collect())
            }
            "readSlot" => { let s = self.read_slot()?; self.slot_json(&s) }
            "backup" => self.backup()?,
            "setActuation" => { let t = read_table(&a[0], |v| self.dist(v))?; self.set_actuation(&t)?; Value::Null }
            "setRapid" => { let t = read_table(&a[0], |v| self.rapid_of(v))?; self.set_rapid(&t)?; Value::Null }
            "setDeadzones" => { let t = read_table(&a[0], |v| self.dead_of(v))?; self.set_dead(&t)?; Value::Null }
            "setAdvanced" => { let v = Advanced::read(&a[0], self)?; self.set_advanced(&v)?; Value::Null }
            "clearAdvanced" => { let keys: Vec<u16> = a[0]["keys"].as_array().into_iter().flatten().filter_map(|v| v.as_u64().map(|n| n as u16)).collect(); self.clear_advanced(&keys)?; Value::Null }
            "setSetting" => { self.set_setting(byte(&a[0])?, byte(&a[1])?)?; Value::Null }
            // The keyboard drops off USB for about 1.5 s after this and does not answer.
            "setPolling" => { let hz = POLLING.iter().find(|p| Some(p.0) == a[0].as_u64()).ok_or("There is no such polling rate")?; self.post(&frame(0x04, 0x17, &[hz.1], OPT))?; Value::Null }
            "setMacros" => { self.set_macros(&a[0])?; Value::Null }
            "writeSlot" => { let want = self.slot_of(&a[1])?; json!(self.write_slot(byte(&a[0]).ok().filter(|s| *s < SLOTS).ok_or("There are only 3 profile slots")?, &want)?) }
            "startCalibration" => { self.start_calibration()?; Value::Null }
            "stopCalibration" => { self.stop_calibration()?; Value::Null }
            _ => return Err(format!("Unknown request: {method}")),
        })
    }

    // ---------- to and from the interface's JSON ----------
    fn dist(&self, v: &Value) -> Res<u16> { v.as_f64().filter(|m| (0.0..=5.0).contains(m)).map(|m| self.steps(m)).ok_or_else(|| "That distance is out of range".to_string()) }
    fn rapid_json(&self, v: &Rapid) -> Value { json!({ "on": v.on, "press": self.mm(v.press), "release": self.mm(v.release) }) }
    fn dead_json(&self, v: &Dead) -> Value { json!({ "on": v.on, "top": self.mm(v.top), "bottom": self.mm(v.bottom) }) }
    fn rapid_of(&self, v: &Value) -> Res<Rapid> { Ok(Rapid { on: v["on"] == true, press: self.dist(&v["press"])?.max(1), release: self.dist(&v["release"])?.max(1) }) }
    fn dead_of(&self, v: &Value) -> Res<Dead> { Ok(Dead { on: v["on"] == true, top: self.dist(&v["top"])?, bottom: self.dist(&v["bottom"])? }) }
    fn slot_json(&self, s: &Slot) -> Value {
        let light = |l: &Option<Light>| l.map_or(Value::Null, |l| json!({ "mode": l.mode, "rainbow": l.rainbow, "rgb": l.rgb, "brightness": l.brightness, "speed": l.speed }));
        json!({
            "types": table(&s.types, |v| json!(v)), "actuation": table(&s.actuation, |v| json!(self.mm(*v))), "rapid": table(&s.rapid, |v| self.rapid_json(v)), "deadzones": table(&s.dead, |v| self.dead_json(v)),
            "keymap": s.keymap.iter().map(|m| table(m, |v| json!(v))).collect::<Vec<_>>(), "advanced": s.advanced.iter().flatten().map(|a| a.json(self)).collect::<Vec<_>>(),
            "light": light(&s.light), "side": light(&s.side), "colors": table(&s.colors, |c| json!(format!("#{:02x}{:02x}{:02x}", c[0], c[1], c[2]))),
        })
    }
    fn slot_of(&self, v: &Value) -> Res<Slot> {
        let light = |v: &Value| -> Res<Option<Light>> {
            if v.is_null() { return Ok(None); }
            let n = |v: &Value| v.as_u64().filter(|n| *n < 256).map(|n| n as u8).ok_or("A light setting is out of range");
            Ok(Some(Light { mode: n(&v["mode"])?, rainbow: v["rainbow"] == true, rgb: [n(&v["rgb"][0])?, n(&v["rgb"][1])?, n(&v["rgb"][2])?], brightness: n(&v["brightness"])?, speed: n(&v["speed"])? }))
        };
        let code = |v: &Value| v.as_u64().and_then(|n| u32::try_from(n).ok()).ok_or_else(|| "A key function is not valid".to_string());
        Ok(Slot {
            types: Table::new(), actuation: read_table(&v["actuation"], |x| self.dist(x))?, rapid: read_table(&v["rapid"], |x| self.rapid_of(x))?, dead: read_table(&v["deadzones"], |x| self.dead_of(x))?,
            keymap: [read_table(&v["keymap"][0], code)?, read_table(&v["keymap"][1], code)?, read_table(&v["keymap"][2], code)?],
            advanced: match v["advanced"].as_array() { Some(l) => Some(l.iter().map(|a| Advanced::read(a, self)).collect::<Res<_>>()?), None => None },
            light: light(&v["light"])?, side: light(&v["side"])?,
            colors: read_table(&v["colors"], |x| x.as_str().and_then(crate::effects::hex).map(|c| c.map(|v| v as u8)).ok_or_else(|| "A colour is not valid".to_string()))?,
        })
    }
}
fn table<T>(m: &Table<T>, f: impl Fn(&T) -> Value) -> Value { Value::Object(m.iter().map(|(p, v)| (p.to_string(), f(v))).collect::<Map<_, _>>()) }
fn read_table<T>(v: &Value, f: impl Fn(&Value) -> Res<T>) -> Res<Table<T>> {
    v.as_object().into_iter().flatten().map(|(p, v)| {
        let p = p.parse().ok().filter(|p| crate::layout::index(*p).is_some()).ok_or("There is no such key")?;
        Ok((p, f(v)?))
    }).collect()
}

/// What has to be written to turn one slot into another.
struct Diff { actuation: Table<u16>, rapid: Table<Rapid>, dead: Table<Dead>, keymap: [Table<u32>; 3], colors: Table<[u8; 3]>, light: Option<Light>, side: Option<Light>, removed: Vec<Advanced>, added: Vec<Advanced> }
impl Diff {
    fn new(have: &Slot, want: &Slot) -> Diff {
        fn pick<T: PartialEq + Clone>(a: &Table<T>, b: &Table<T>) -> Table<T> { b.iter().filter(|(k, v)| a.get(k) != Some(v)).map(|(k, v)| (*k, v.clone())).collect() }
        // The keyboard keeps its previous colour when a light is set to rainbow, so that is not a difference.
        let light = |a: &Option<Light>, b: &Option<Light>| b.filter(|b| a.is_none_or(|a| Light { rgb: if b.rainbow { b.rgb } else { a.rgb }, ..a } != *b));
        let none = Vec::new();
        let now = have.advanced.as_ref().unwrap_or(&none);
        let next = want.advanced.as_ref().unwrap_or(now);
        Diff {
            actuation: pick(&have.actuation, &want.actuation), rapid: pick(&have.rapid, &want.rapid), dead: pick(&have.dead, &want.dead), colors: pick(&have.colors, &want.colors),
            keymap: std::array::from_fn(|i| pick(&have.keymap[i], &want.keymap[i])), light: light(&have.light, &want.light), side: light(&have.side, &want.side),
            removed: now.iter().filter(|a| !next.contains(a)).cloned().collect(), added: next.iter().filter(|a| !now.contains(a)).cloned().collect(),
        }
    }
    fn parts(&self) -> [(&'static str, usize); 7] {
        [("actuation points", self.actuation.len()), ("rapid trigger", self.rapid.len()), ("dead zones", self.dead.len()), ("key functions", self.keymap.iter().map(|m| m.len()).sum()),
            ("colours", self.colors.len()), ("lighting", self.light.is_some() as usize + self.side.is_some() as usize), ("advanced keys", self.removed.len() + self.added.len())]
    }
    fn count(&self) -> usize { self.parts().iter().map(|p| p.1).sum() }
    fn what(&self) -> String { self.parts().iter().filter(|p| p.1 > 0).map(|p| p.0).collect::<Vec<_>>().join(", ") }
}

impl Advanced {
    pub fn keys(&self) -> Vec<u16> {
        match self { Self::Tgl { key, .. } | Self::Mt { key, .. } | Self::Dks { key, .. } | Self::Mpt { key, .. } | Self::End { key, .. } => vec![*key], Self::Socd { keys, .. } => keys.to_vec() }
    }
    pub fn encode(&self) -> Packet {
        let mut d: Vec<u8> = Vec::new();
        if let Self::Socd { .. } = self { d.push(2); }
        d.extend(flat(&self.keys()));
        let ty = match self {
            Self::Tgl { action, delay, .. } => { d.extend(action.to_be_bytes()); d.extend(delay.to_be_bytes()); 1 }
            Self::Mt { hold, tap, delay, .. } => { d.extend(hold.to_be_bytes()); d.extend(tap.to_be_bytes()); d.extend(delay.to_be_bytes()); 2 }
            Self::Dks { depths, actions, .. } => { d.extend(flat(depths)); for (k, s) in actions { d.extend(k.to_be_bytes()); d.extend(s); } 3 }
            Self::Socd { mode, .. } => { d.push(*mode); 4 }
            Self::Mpt { points, .. } => { d.push(points.len() as u8); for (k, mm) in points { d.extend(k.to_be_bytes()); d.extend(mm.to_be_bytes()); } 5 }
            Self::End { action, .. } => { d.extend(action.to_be_bytes()); 6 }
        };
        frame(0x12, 0, &d, Opt { ty, ..OPT })
    }
    pub fn decode(r: &Packet) -> Res<Advanced> {
        let d = &r[6..];
        let key = rd16(d, 0);
        Ok(match r[2] {
            1 => Self::Tgl { key, action: rd32(d, 2), delay: rd16(d, 6) },
            2 => Self::Mt { key, hold: rd32(d, 2), tap: rd32(d, 6), delay: rd16(d, 10) },
            3 => Self::Dks { key, depths: [2, 4, 6, 8].map(|i| rd16(d, i)), actions: [10, 18, 26, 34].map(|i| (rd32(d, i), [d[i + 4], d[i + 5], d[i + 6], d[i + 7]])) },
            4 => Self::Socd { keys: [rd16(d, 1), rd16(d, 3)], mode: d[5] },
            5 if d[2] <= 8 => Self::Mpt { key, points: (0..d[2] as usize).map(|i| (rd32(d, 3 + i * 6), rd16(d, 7 + i * 6))).collect() },
            6 => Self::End { key, action: rd32(d, 2) },
            t => return Err(format!("Unknown advanced key type {t} on the keyboard. Nothing was changed.")),
        })
    }
    fn json(&self, kb: &Keyboard) -> Value {
        let mut v = match self {
            Self::Tgl { action, delay, .. } => json!({ "type": "TGL", "action": action, "delay": delay }),
            Self::Mt { hold, tap, delay, .. } => json!({ "type": "MT", "hold": hold, "tap": tap, "delay": delay }),
            Self::Dks { depths, actions, .. } => json!({ "type": "DKS", "depths": depths.map(|d| kb.mm(d)), "actions": actions.iter().map(|(k, s)| json!({ "key": k, "steps": s })).collect::<Vec<_>>() }),
            Self::Socd { mode, .. } => json!({ "type": "SOCD", "mode": mode }),
            Self::Mpt { points, .. } => json!({ "type": "MPT", "points": points.iter().map(|(k, d)| json!({ "key": k, "mm": kb.mm(*d) })).collect::<Vec<_>>() }),
            Self::End { action, .. } => json!({ "type": "END", "action": action }),
        };
        v["keys"] = json!(self.keys());
        v
    }
    pub fn read(v: &Value, kb: &Keyboard) -> Res<Advanced> {
        let bad = || "An advanced key is not valid".to_string();
        let keys: Vec<u16> = v["keys"].as_array().into_iter().flatten().filter_map(|k| k.as_u64().map(|k| k as u16)).filter(|k| crate::layout::index(*k).is_some()).collect();
        let code = |v: &Value| v.as_u64().and_then(|n| u32::try_from(n).ok()).ok_or_else(bad);
        let delay = || v["delay"].as_u64().and_then(|n| u16::try_from(n).ok()).ok_or_else(bad);
        let kind = v["type"].as_str().unwrap_or("");
        if keys.len() != if kind == "SOCD" { 2 } else { 1 } { return Err(bad()); }
        let key = keys[0];
        Ok(match kind {
            "TGL" => Self::Tgl { key, action: code(&v["action"])?, delay: delay()? },
            "MT" => Self::Mt { key, hold: code(&v["hold"])?, tap: code(&v["tap"])?, delay: delay()? },
            "DKS" => {
                let mut depths = [0; 4];
                let mut actions = [(0, [0; 4]); 4];
                for i in 0..4 {
                    depths[i] = kb.dist(&v["depths"][i])?;
                    actions[i].0 = code(&v["actions"][i]["key"])?;
                    for j in 0..4 { actions[i].1[j] = v["actions"][i]["steps"][j].as_u64().filter(|n| *n < 16).ok_or_else(bad)? as u8; }
                }
                Self::Dks { key, depths, actions }
            }
            "SOCD" => Self::Socd { keys: [keys[0], keys[1]], mode: v["mode"].as_u64().filter(|m| *m < 5).ok_or_else(bad)? as u8 },
            "MPT" => Self::Mpt { key, points: v["points"].as_array().filter(|p| p.len() <= 8).ok_or_else(bad)?.iter().map(|p| Ok((code(&p["key"])?, kb.dist(&p["mm"])?))).collect::<Res<_>>()? },
            "END" => Self::End { key, action: code(&v["action"])? },
            _ => return Err(bad()),
        })
    }
}

/// Live colours travel as groups [r, g, b, count, ...positions], at most 32 groups per frame.
pub fn live_frames(f: &Frame) -> Vec<Packet> {
    struct Group { c: [f64; 3], keys: Vec<u8> }
    let mut list: Vec<Group> = Vec::with_capacity(32);
    let mut seen: Vec<[u8; 3]> = Vec::with_capacity(32);
    for (i, c) in f.iter().enumerate() {
        match seen.iter().position(|s| s == c) {
            Some(g) => list[g].keys.push(KEYS[i].pos as u8),
            None => { seen.push(*c); list.push(Group { c: c.map(f64::from), keys: vec![KEYS[i].pos as u8] }); }
        }
    }
    while list.len() > 32 {
        // Merge the two closest colours, weighted by key count. Unlit keys never brighten.
        let (mut best, mut a, mut b) = (f64::INFINITY, 0, 1);
        for i in 0..list.len() {
            if list[i].c == [0.0; 3] { continue; }
            for j in i + 1..list.len() {
                let (x, y) = (&list[i], &list[j]);
                if y.c == [0.0; 3] { continue; }
                let (m, n) = (x.keys.len() as f64, y.keys.len() as f64);
                let cost = m * n / (m + n) * (0..3).map(|k| (x.c[k] - y.c[k]).powi(2)).sum::<f64>();
                if cost < best { (best, a, b) = (cost, i, j); }
            }
        }
        let y = list.remove(b);
        let x = &mut list[a];
        let (m, n) = (x.keys.len() as f64, y.keys.len() as f64);
        x.c = std::array::from_fn(|k| (x.c[k] * m + y.c[k] * n) / (m + n));
        x.keys.extend(y.keys);
    }
    let bytes: Vec<u8> = list.iter().flat_map(|g| g.c.map(|v| (v + 0.5).floor() as u8).into_iter().chain([g.keys.len() as u8]).chain(g.keys.iter().copied())).collect();
    let total = bytes.len().div_ceil(56) as u8;
    bytes.chunks(56).enumerate().map(|(i, d)| frame(0x08, 1, d, Opt { total, index: i as u8, ..OPT })).collect()
}

/// Macro steps: {key: HID usage | modifier bit | mouse button, kind: 'key'|'mod'|'mouse', up, delay}.
pub fn macro_blob(macros: &Value) -> Res<Vec<u8>> {
    let mut bodies = Vec::new();
    for m in macros.as_array().ok_or("Those are not macros")? {
        let name = m["name"].as_str().unwrap_or("");
        let steps = m["steps"].as_array().map_or(&[][..], |s| s);
        if steps.len() > 150 { return Err(format!("\"{name}\" has more than 150 steps")); }
        let short = &name.as_bytes()[..name.len().min(32)];
        let mut b = vec![short.len() as u8];
        b.extend(short);
        for s in steps {
            let t = (s["delay"].as_f64().unwrap_or(0.0) + 0.5).floor().clamp(0.0, 0xfffff as f64) as u32;
            let kind = match s["kind"].as_str() { Some("mod") => 0x10, Some("mouse") => 0x20, _ => 0 };
            b.extend([kind | if s["up"] == true { 0x80 } else { 0 } | (t >> 16) as u8, (t >> 8) as u8, t as u8, s["key"].as_u64().unwrap_or(0) as u8]);
        }
        bodies.push(b);
    }
    let mut at = bodies.len() * 4;
    let mut out = Vec::new();
    for b in &bodies { out.extend((at as u16).to_le_bytes()); out.extend((b.len() as u16).to_le_bytes()); at += b.len(); }
    if at > 0xffff { return Err("The macros are too long for the keyboard".into()); }
    Ok(out.into_iter().chain(bodies.concat()).collect())
}

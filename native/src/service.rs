//! Owns the keyboard: finds it, runs what the active profile needs, switches profiles with the
//! program in front, and carries out what the window asks for. One thread does all of it, so a
//! program switch can never land in the middle of a save.
use crate::gamepad::Report;
use crate::hid::{self, Device};
use crate::protocol::{Keyboard, Res, SLOTS};
use crate::runtime::{Keys, Plan, Runtime};
use crate::store::Store;
use crate::vigem::{self, VirtualPad};
use crate::win::{self, Autostart, Owned};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::sync::{atomic::{AtomicBool, Ordering}, mpsc::{Receiver, Sender}, Arc};
use std::time::{Duration, Instant};
use windows::Win32::Devices::DeviceAndDriverInstallation::*;
use windows::Win32::Foundation::HANDLE;
use windows::Win32::System::Threading::{CreateWaitableTimerExW, SetWaitableTimer, CREATE_WAITABLE_TIMER_HIGH_RESOLUTION, INFINITE, TIMER_ALL_ACCESS};
use windows::Win32::UI::Accessibility::{SetWinEventHook, UnhookWinEvent, HWINEVENTHOOK};
use windows::Win32::UI::WindowsAndMessaging::*;

/// Anything that changes the keyboard needs a recognised model and a backup on disk first.
const WRITES: [&str; 11] = ["setActuation", "setRapid", "setDeadzones", "setAdvanced", "clearAdvanced", "setSetting", "setPolling", "setMacros", "writeSlot", "startCalibration", "stopCalibration"];
const VERSION: &str = env!("CARGO_PKG_VERSION");

pub enum Cmd { Call { id: Value, method: String, path: String, body: Value, reply: Sender<String> }, Events(Sender<String>), Joined, Left }
#[derive(Default)]
pub struct Signals { pub device: AtomicBool }

pub struct Options { pub store: Store, pub autostart: Autostart, pub simulate: Option<String> }
pub struct Service {
    o: Options, kb: Option<Keyboard>, product: u16, types: BTreeMap<u16, u8>, slot: u8, manual: u8, plans: [Option<Plan>; 3], deeper: bool, raw_bits: bool,
    runtime: Option<Runtime>, error: Option<String>, run_error: Option<String>, pad: Option<VirtualPad>, pad_error: Option<String>, sim_pad: Option<Report>, keys: Keys,
    app: Option<String>, sim_app: Option<String>, held: Option<Instant>, failed: HashMap<String, (Instant, u32)>, clients: usize, watchers: Vec<Sender<String>>, quit: bool, eco: bool,
    hook: Option<HWINEVENTHOOK>,
}

thread_local!(static FRONT: std::cell::Cell<bool> = const { std::cell::Cell::new(false) });
unsafe extern "system" fn front_changed(_: HWINEVENTHOOK, _: u32, _: windows::Win32::Foundation::HWND, _: i32, _: i32, _: u32, _: u32) { FRONT.set(true); }
struct Wake { signals: Arc<Signals>, event: Arc<Owned> }
unsafe extern "system" fn device_changed(_: HCMNOTIFICATION, context: *const core::ffi::c_void, _: CM_NOTIFY_ACTION, _: *const CM_NOTIFY_EVENT_DATA, _: u32) -> u32 {
    let w = &*(context as *const Wake);
    w.signals.device.store(true, Ordering::Relaxed);
    w.event.set();
    0
}

impl Service {
    pub fn new(o: Options) -> Service {
        let keys = if o.simulate.is_some() { Keys::Recorded(Vec::new()) } else { Keys::Windows };
        let mut s = Service {
            o, kb: None, product: 0, types: BTreeMap::new(), slot: 0, manual: 0, plans: [None, None, None], deeper: false, raw_bits: true, runtime: None, error: None, run_error: None, pad: None, pad_error: None,
            sim_pad: None, keys, app: None, sim_app: None, held: None, failed: HashMap::new(), clients: 0, watchers: Vec::new(), quit: false, eco: false, hook: None,
        };
        if let Some((_, v)) = s.o.store.read() { s.learn(&v); }
        s
    }
    /// Does any profile on the keyboard need this program?
    pub fn needed(&self) -> bool { self.plans.iter().flatten().any(|p| p.runs() || p.linked()) }

    pub fn run(mut self, commands: Receiver<Cmd>, event: Arc<Owned>) {
        let signals = Arc::new(Signals::default());
        let wake = Box::new(Wake { signals: signals.clone(), event: event.clone() });
        if self.o.simulate.is_none() { unsafe {
            let mut f = CM_NOTIFY_FILTER { cbSize: std::mem::size_of::<CM_NOTIFY_FILTER>() as u32, FilterType: CM_NOTIFY_FILTER_TYPE_DEVICEINTERFACE, ..std::mem::zeroed() };
            f.u.DeviceInterface.ClassGuid = windows::Win32::Devices::HumanInterfaceDevice::HidD_GetHidGuid();
            let mut h = HCMNOTIFICATION::default();
            CM_Register_Notification(&f, Some((&raw const *wake).cast()), Some(device_changed), &mut h);
        } }
        let timer = Owned(unsafe { CreateWaitableTimerExW(None, None, CREATE_WAITABLE_TIMER_HIGH_RESOLUTION, TIMER_ALL_ACCESS.0) }.unwrap_or_default());
        self.follow_front();
        self.scan();
        let (mut look, mut alone) = (Instant::now(), Some(Instant::now()));
        loop {
            while let Ok(c) = commands.try_recv() { self.handle(c); if self.quit { break; } }
            alone = if self.clients > 0 { None } else { alone.or(Some(Instant::now())) };
            // Nothing to do and nobody asking: leave, and use nothing at all.
            let grace = Duration::from_secs(4);
            let leaving = alone.filter(|_| !self.needed()).map(|a| a + grace);
            if self.quit || leaving.is_some_and(|l| Instant::now() >= l) { break; }
            if self.held.is_some_and(|h| Instant::now() >= h) { self.hold(false); }

            if signals.device.swap(false, Ordering::Relaxed) { self.failed.clear(); if self.kb.is_none() { self.scan(); } else { self.check_slot(); } }
            if FRONT.replace(false) { self.follow_app(); }
            let mut wait = leaving.map(|l| l.saturating_duration_since(Instant::now()));
            let mut within = |d: Duration| wait = Some(wait.map_or(d, |w| w.min(d)));
            if let Some(h) = self.held { within(h.saturating_duration_since(Instant::now())); }
            if self.kb.is_some() {
                // The profile can also be changed on the keyboard itself.
                let every = Duration::from_secs(2);
                if look.elapsed() >= every { look = Instant::now(); self.check_slot(); }
                within(every.saturating_sub(look.elapsed()));
            } else if let Some(next) = self.failed.values().map(|f| f.0).min() {
                if Instant::now() >= next { self.scan(); }
                within(next.saturating_duration_since(Instant::now()).max(Duration::from_millis(100)));
            }
            if let (Some(r), Some(kb)) = (&mut self.runtime, &mut self.kb) {
                match r.tick(kb, &mut self.keys, self.pad.as_mut(), &mut self.sim_pad) {
                    Ok(s) => within(Duration::from_secs_f64(s)),
                    Err(e) => { self.run_error = Some(e); self.halt(); self.lost_check(); self.changed(); }
                }
            }
            pause(wait, event.0, timer.0);
        }
        self.halt();
    }

    // ---------- finding the keyboard ----------
    fn scan(&mut self) {
        if self.kb.is_some() { return; }
        let found = match &self.o.simulate { Some(p) => vec![hid::simulated(p)], None => hid::find() };
        self.failed.retain(|p, _| found.iter().any(|i| i.path == *p));
        for info in found {
            if self.failed.get(&info.path).is_some_and(|f| f.0 > Instant::now()) { continue; }
            let open = || -> Res<_> {
                let mut kb = Keyboard::new(Box::new(Device::open(&info)?));
                kb.identify()?;
                let types = kb.types(&crate::layout::READING)?;
                let slot = kb.slot()?;
                Ok((kb, types, slot))
            };
            match open() {
                Ok((kb, types, slot)) => {
                    (self.types, self.slot, self.manual, self.product) = (types, slot, slot, info.product);
                    self.kb = Some(kb);
                    self.error = None;
                    self.failed.clear();
                    self.refresh();
                    self.follow_app();
                    return;
                }
                Err(e) => {
                    // A receiver without a keyboard, or one that is asleep, does not answer. Try it less and less often.
                    let n = self.failed.get(&info.path).map_or(0, |f| f.1);
                    self.failed.insert(info.path, (Instant::now() + Duration::from_secs([1, 2, 10, 30][n.min(3) as usize]), n + 1));
                    if self.error.as_ref() != Some(&e) { self.error = Some(e); self.changed(); }
                }
            }
        }
    }
    fn lost_check(&mut self) {
        if self.kb.as_ref().is_some_and(|k| k.pipe.closed()) {
            self.halt();
            self.kb = None;
            self.pad = None;
            // The path may still be listed for a moment. The next arrival clears this.
            if let Some(p) = &self.o.simulate { self.failed.insert(p.clone(), (Instant::now() + Duration::from_millis(300), 0)); }
            self.changed();
        }
    }

    // ---------- running a profile ----------
    fn learn(&mut self, v: &Value) {
        self.deeper = v["facts"]["deeper"] == true;
        self.raw_bits = v["facts"]["rawBits"] != false;
        self.plans = std::array::from_fn(|i| v["onboard"][i].as_str().map(|id| &v["saved"][id]).filter(|p| p.is_object()).map(|p| Plan::new(p, self.deeper)));
    }
    fn halt(&mut self) {
        if let Some(mut r) = self.runtime.take() { r.stop(self.kb.as_mut().filter(|k| !k.pipe.closed()), &mut self.keys, self.pad.as_mut(), &mut self.sim_pad); }
    }
    /// Start whatever the active saved profile needs.
    fn refresh(&mut self) {
        self.halt();
        (self.pad_error, self.run_error) = (None, None);
        let Some(kb) = &self.kb else { self.pad = None; return };
        let plan = self.plans.get(self.slot as usize).and_then(Option::as_ref).filter(|p| self.held.is_none() && kb.model.is_some() && p.runs());
        if plan.is_some_and(|p| p.pad) { if self.pad.is_none() && self.o.simulate.is_none() { match VirtualPad::open() { Ok(p) => self.pad = Some(p), Err(e) => self.pad_error = Some(e) } } } else { self.pad = None; }
        self.runtime = plan.map(|p| Runtime::new(p, &self.types, self.raw_bits, Instant::now()));
        let eco = !self.runtime.as_ref().is_some_and(Runtime::urgent);
        if eco != self.eco { self.eco = eco; win::eco(eco); }
        self.changed();
    }
    /// Pause PC features while the window runs a hardware test. Ends by itself if the window goes away.
    fn hold(&mut self, on: bool) { self.held = on.then(|| Instant::now() + Duration::from_secs(120)); self.refresh(); }
    fn go(&mut self, slot: u8) -> Res<()> {
        let kb = self.kb.as_mut().ok_or("No keyboard is connected")?;
        kb.set_slot(slot)?;
        self.slot = slot;
        self.refresh();
        Ok(())
    }
    fn check_slot(&mut self) {
        if self.held.is_some() { return; }
        let Some(kb) = &mut self.kb else { return };
        match kb.slot() {
            Ok(s) if s != self.slot => { (self.slot, self.manual) = (s, s); self.refresh(); }
            Ok(_) => {}
            Err(_) => self.lost_check(),
        }
        if self.o.simulate.is_some() { self.follow_app(); }
    }
    /// Listen for a change of the program in front only while a profile is linked to one.
    fn follow_front(&mut self) {
        let want = self.plans.iter().flatten().any(Plan::linked) && self.o.simulate.is_none();
        unsafe {
            if want && self.hook.is_none() { self.hook = Some(SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND, None, Some(front_changed), 0, 0, WINEVENT_OUTOFCONTEXT)); FRONT.set(true); }
            else if !want { if let Some(h) = self.hook.take() { let _ = UnhookWinEvent(h); } self.app = None; }
        }
    }
    fn follow_app(&mut self) {
        if self.held.is_some() || self.kb.is_none() || !self.plans.iter().flatten().any(Plan::linked) { return; }
        self.app = if self.o.simulate.is_some() { self.sim_app.clone() } else { win::foreground_app() };
        let want = self.plans.iter().position(|p| p.as_ref().is_some_and(|p| p.links_to(self.app.as_deref()))).map_or(self.manual, |i| i as u8);
        if want != self.slot && self.go(want).is_err() { self.lost_check(); }
    }

    // ---------- requests ----------
    fn handle(&mut self, c: Cmd) {
        match c {
            Cmd::Joined => self.clients += 1,
            Cmd::Left => { self.clients -= 1; if self.clients == 0 { self.watchers.clear(); if self.held.is_some() { self.hold(false); } } }
            Cmd::Events(w) => { let _ = w.send(json!({ "status": self.status() }).to_string()); self.watchers.push(w); }
            Cmd::Call { id, method, path, body, reply } => {
                // The saved profiles can be large and are passed on as they are.
                let _ = reply.send(if (method.as_str(), path.as_str()) == ("GET", "state") { format!("{{\"id\":{id},\"r\":{}}}", self.o.store.read().map_or("null".into(), |s| s.0)) }
                    else { match self.answer(&method, &path, &body) { Ok(r) => json!({ "id": id, "r": r }), Err(e) => json!({ "id": id, "e": e }) }.to_string() });
                self.lost_check();
            }
        }
    }
    fn answer(&mut self, method: &str, path: &str, b: &Value) -> Res<Value> {
        Ok(match (method, path) {
            ("GET", "ping") => json!({ "app": "mewtility", "version": VERSION }),
            ("PUT", "state") => {
                if !b["profiles"].is_array() || !b["onboard"].is_array() { return Err("That is not valid program data".into()); }
                self.o.store.write(b)?;
                let facts = (self.deeper, self.raw_bits);
                let old = std::mem::take(&mut self.plans);
                self.learn(b);
                self.follow_front();
                // Drafts are saved often. Only restart the lighting when what is running has changed.
                let i = self.slot as usize;
                let same = match (&old[i.min(2)], &self.plans[i.min(2)]) { (Some(a), Some(b)) => a.same(b), (None, None) => true, _ => false };
                if !same || facts != (self.deeper, self.raw_bits) { self.refresh(); }
                Value::Null
            }
            ("GET", "status") => { let mut s = self.status(); s["version"] = json!(VERSION); s["autostart"] = json!(self.o.autostart.enabled()); s }
            ("POST", "call") => self.call(b)?,
            ("POST", "hold") => { self.hold(b["on"] == true); Value::Null }
            ("POST", "autostart") => json!({ "autostart": self.o.autostart.set(b["on"] == true) }),
            ("GET", "backups") => json!(self.o.store.backups("")),
            ("POST", "backups") => json!({ "name": self.o.store.add_backup(b)? }),
            ("POST", "backup") => self.o.store.read_backup(b["name"].as_str().unwrap_or(""))?,
            ("POST", "quit") => { self.quit = true; Value::Null }
            // Only while a test plays the keyboard.
            ("POST", "simulate") if self.o.simulate.is_some() => { self.sim_app = b["app"].as_str().map(String::from); self.follow_app(); Value::Null }
            ("GET", "simulate") if self.o.simulate.is_some() => json!({
                "keys": match &self.keys { Keys::Recorded(l) => json!(l), Keys::Windows => Value::Null },
                "pad": self.sim_pad.map(|r| json!({ "buttons": r.buttons, "lt": r.lt, "rt": r.rt, "lx": r.lx, "ly": r.ly, "rx": r.rx, "ry": r.ry })),
            }),
            _ => return Err("Not found".into()),
        })
    }
    fn call(&mut self, b: &Value) -> Res<Value> {
        let method = b["method"].as_str().unwrap_or("");
        let args = &b["args"];
        let id = match &self.kb { Some(kb) => (kb.id.clone(), kb.model.is_some()), None => return Err("No keyboard is connected".into()) };
        if method == "setSlot" {
            let s = args[0].as_u64().filter(|s| *s < SLOTS as u64).ok_or("There are only 3 profile slots")? as u8;
            self.go(s)?;
            self.manual = s;
            return Ok(Value::Null);
        }
        if WRITES.contains(&method) {
            if !id.1 { return Err("This keyboard model is not recognised, so nothing will be written to it".into()); }
            if self.o.store.backups(&id.0).is_empty() { return Err("Nothing is written before a backup exists".into()); }
        }
        let long = matches!(method, "writeSlot" | "backup" | "readSlot");
        if long { self.halt(); }
        let kb = self.kb.as_mut().expect("checked above");
        kb.press_first = b["pressFirst"] != false;
        let r = kb.call(method, args);
        if long {
            if let Ok(s) = kb.slot() { self.slot = s; if method == "writeSlot" { self.manual = s; } }
            self.refresh();
        }
        r
    }
    fn changed(&mut self) { if !self.watchers.is_empty() { let s = json!({ "status": self.status() }).to_string(); self.watchers.retain(|w| w.send(s.clone()).is_ok()); } }
    fn status(&self) -> Value {
        let kb = self.kb.as_ref();
        let plan = self.plans.get(self.slot as usize).and_then(Option::as_ref);
        json!({
            "connected": kb.is_some(), "identity": kb.map(|k| &k.identity), "wireless": matches!(self.product, 0x1000 | 0x106c), "slot": kb.map(|_| self.slot),
            "error": if kb.is_some() { None } else { self.error.as_ref() }, "app": self.app, "needed": self.needed(),
            "runtime": kb.map(|_| match &self.runtime {
                Some(r) => json!({ "running": true, "fps": r.fps, "polls": r.polls, "error": null, "lights": plan.is_some_and(|p| p.lights), "pairs": plan.map_or(0, |p| p.pairs), "pad": self.pad.is_some(), "padKeys": r.pad_keys() }),
                None => json!({ "running": false, "fps": 0, "polls": 0, "error": self.run_error, "lights": self.run_error.is_some() && plan.is_some_and(|p| p.lights), "pairs": 0, "pad": false }),
            }),
            "padDriver": self.o.simulate.is_none() && vigem::available(), "padError": self.pad_error, "backups": kb.map_or(0, |k| self.o.store.backups(&k.id).len()),
        })
    }
}
/// Sleeps until something happens or the time is up. Times under 15 ms need the precise timer.
fn pause(wait: Option<Duration>, event: HANDLE, timer: HANDLE) {
    unsafe {
        let ms = match wait {
            Some(d) if d.is_zero() => 0,
            Some(d) if d < Duration::from_millis(40) && !timer.is_invalid() => { let _ = SetWaitableTimer(timer, &-(d.as_nanos() as i64 / 100).max(1), 0, None, None, false); INFINITE }
            Some(d) => d.as_millis() as u32 + 1,
            None => INFINITE,
        };
        let handles = [event, timer];
        MsgWaitForMultipleObjectsEx(Some(&handles[..if ms == INFINITE && wait.is_some() { 2 } else { 1 }]), ms, QS_ALLINPUT, MWMO_INPUTAVAILABLE);
        let mut m = MSG::default();
        while PeekMessageW(&mut m, None, 0, 0, PM_REMOVE).as_bool() { DispatchMessageW(&m); }
    }
}

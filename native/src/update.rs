//! Keeps the installed app up to date. Asks GitHub for the newest release, downloads its setup program,
//! compares it with the SHA-256 that GitHub publishes, and lets that program do the installing.
//! Only the window does this. The background program never uses the network.
use crate::install::{Places, APP};
use crate::win::Signal;
use serde_json::{json, Value};
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{SystemTime, UNIX_EPOCH};
use std::{fs, process::{Child, Command}};
use windows::core::{w, HSTRING, PCWSTR};
use windows::Win32::Networking::WinHttp::*;
use windows::Win32::Security::Cryptography::{BCryptHash, BCRYPT_SHA256_ALG_HANDLE};

pub const LATEST: &str = "https://api.github.com/repos/joshsunblockedgames/mewtility/releases/latest";
const FILES: &str = "https://github.com/joshsunblockedgames/mewtility/releases/download/";
const SETUP: &str = "mewtility-setup.exe";
const DAY: u64 = 24 * 60 * 60;
const LIMIT: usize = 64 << 20;
type Res<T> = Result<T, String>;
/// Sends JSON to the page.
pub type Say = Arc<dyn Fn(String) + Send + Sync>;

/// Where to look. Tests use a server on this computer, and nothing else is accepted in its place.
#[derive(Clone)]
pub struct Source { latest: String, files: String }
impl Source {
    pub fn github() -> Source { Source { latest: LATEST.into(), files: FILES.into() } }
    pub fn local(url: &str) -> Option<Source> { url.starts_with("http://127.0.0.1:").then(|| Source { latest: format!("{url}/latest"), files: format!("{url}/") }) }
}
#[derive(Clone, Debug, PartialEq)]
pub struct Release { pub version: String, pub notes: String, pub url: String, pub sha256: String, pub size: usize }

pub fn numbers(v: &str) -> Option<[u32; 3]> {
    let mut p = v.strip_prefix('v').unwrap_or(v).split('.').map(|n| n.parse().ok());
    let r = [p.next()??, p.next()??, p.next()??];
    p.next().is_none().then_some(r)
}
pub fn newer(a: &str, than: &str) -> bool { matches!((numbers(a), numbers(than)), (Some(a), Some(b)) if a > b) }
fn now() -> u64 { SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs()) }
pub fn sha256(data: &[u8]) -> String {
    let mut h = [0u8; 32];
    if unsafe { BCryptHash(BCRYPT_SHA256_ALG_HANDLE, None, data, &mut h) }.is_err() { return String::new(); }
    h.iter().map(|b| format!("{b:02x}")).collect()
}

struct Net(*mut core::ffi::c_void);
impl Drop for Net { fn drop(&mut self) { unsafe { let _ = WinHttpCloseHandle(self.0); } } }
impl Net { fn new(h: *mut core::ffi::c_void) -> Res<Net> { if h.is_null() { Err(OFFLINE.into()) } else { Ok(Net(h)) } } }
const OFFLINE: &str = "mewtility could not reach GitHub. Check your internet connection and try again.";
/// Windows' own web client, which also knows the PC's proxy and certificates. It follows GitHub's
/// redirects, but never from https to http.
fn fetch(url: &str, progress: &mut dyn FnMut(usize)) -> Res<Vec<u8>> {
    let (secure, rest) = match url.split_once("://") { Some(("https", r)) => (true, r), Some(("http", r)) if r.starts_with("127.0.0.1:") => (false, r), _ => return Err("The address of the update is not valid.".into()) };
    let (host, path) = rest.split_once('/').unwrap_or((rest, ""));
    let (host, port) = host.split_once(':').map_or((host, if secure { 443 } else { 80 }), |(h, p)| (h, p.parse().unwrap_or(0)));
    let offline = |_| OFFLINE.to_string();
    unsafe {
        let session = Net::new(WinHttpOpen(w!("mewtility"), WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, PCWSTR::null(), PCWSTR::null(), 0))?;
        let _ = WinHttpSetTimeouts(session.0, 10_000, 10_000, 15_000, 15_000);
        let line = Net::new(WinHttpConnect(session.0, &HSTRING::from(host), port, 0))?;
        let ask = Net::new(WinHttpOpenRequest(line.0, w!("GET"), &HSTRING::from(format!("/{path}")), PCWSTR::null(), PCWSTR::null(), std::ptr::null(), if secure { WINHTTP_FLAG_SECURE } else { WINHTTP_OPEN_REQUEST_FLAGS(0) }))?;
        WinHttpSendRequest(ask.0, None, None, 0, 0, 0).map_err(offline)?;
        WinHttpReceiveResponse(ask.0, std::ptr::null_mut()).map_err(offline)?;
        let (mut status, mut n) = (0u32, 4u32);
        WinHttpQueryHeaders(ask.0, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, PCWSTR::null(), Some((&raw mut status).cast()), &mut n, std::ptr::null_mut()).map_err(offline)?;
        if status != 200 { return Err(format!("GitHub answered with error {status}. Try again later.")); }
        let (mut out, mut buf) = (Vec::new(), vec![0u8; 64 << 10]);
        loop {
            let mut n = 0;
            WinHttpReadData(ask.0, buf.as_mut_ptr().cast(), buf.len() as u32, &mut n).map_err(|_| "The connection to GitHub broke off. Try again.".to_string())?;
            if n == 0 { return Ok(out); }
            if out.len() + n as usize > LIMIT { return Err("The update is far larger than it should be, so mewtility did not download it.".into()); }
            out.extend_from_slice(&buf[..n as usize]);
            progress(out.len());
        }
    }
}
/// The newest release, or None when `current` is already that or newer.
pub fn latest(source: &Source, current: &str) -> Res<Option<Release>> {
    let odd = || "GitHub's answer could not be read. Try again later.".to_string();
    let v: Value = serde_json::from_slice(&fetch(&source.latest, &mut |_| {})?).map_err(|_| odd())?;
    let version = v["tag_name"].as_str().filter(|t| numbers(t).is_some()).ok_or_else(odd)?.trim_start_matches('v').to_string();
    if !newer(&version, current) { return Ok(None); }
    let missing = || format!("Version {version} has no setup program that mewtility can check.");
    let file = v["assets"].as_array().and_then(|l| l.iter().find(|a| a["name"] == SETUP)).ok_or_else(missing)?;
    let url = file["browser_download_url"].as_str().filter(|u| u.starts_with(&source.files)).ok_or_else(missing)?.into();
    let sha256 = file["digest"].as_str().and_then(|d| d.strip_prefix("sha256:")).filter(|d| d.len() == 64).ok_or_else(missing)?.to_lowercase();
    let size = file["size"].as_u64().unwrap_or(0) as usize;
    Ok(Some(Release { size, notes: v["body"].as_str().unwrap_or("").into(), url, sha256, version }))
}
pub fn download(r: &Release, progress: &mut dyn FnMut(usize)) -> Res<Vec<u8>> {
    let data = fetch(&r.url, progress)?;
    if sha256(&data) != r.sha256 { return Err("The download does not match what GitHub published, so mewtility deleted it. Try again.".into()); }
    Ok(data)
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Phase { Idle, Checking, Current, Found, Downloading, Ready, Installing, Failed }
struct State { auto: bool, last: u64, phase: Phase, release: Option<Release>, percent: usize, error: String, tried: String, updated: bool }
pub struct Updater { places: Places, test: Option<PathBuf>, source: Source, current: &'static str, installed: bool, state: Mutex<State> }

impl Updater {
    /// `installed` is false for a copy that setup did not put here. There is nothing to update then,
    /// but it can still say that there is a newer version.
    pub fn new(places: Places, test: Option<PathBuf>, source: Source, installed: bool, current: &'static str) -> Updater {
        let mut u = Updater { places, test, source, current, installed, state: Mutex::new(State { auto: true, last: 0, phase: Phase::Idle, release: None, percent: 0, error: String::new(), tried: String::new(), updated: false }) };
        let v: Value = fs::read_to_string(u.settings()).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
        let text = |k: &str| v["ready"][k].as_str().unwrap_or("").to_string();
        let s = u.state.get_mut().unwrap();
        s.auto = v["auto"] != false;
        s.last = v["last"].as_u64().unwrap_or(0);
        s.tried = v["tried"].as_str().unwrap_or("").into();
        s.updated = v["ran"].as_str().is_some_and(|r| newer(current, r));
        if newer(&text("version"), current) && u.places.updates().join(SETUP).is_file() {
            s.phase = Phase::Ready;
            s.release = Some(Release { version: text("version"), notes: text("notes"), url: String::new(), sha256: text("sha256"), size: 0 });
        }
        let ready = s.phase == Phase::Ready;
        if !ready { let _ = fs::remove_file(u.places.updates().join(SETUP)); }
        if v["ran"] != current && (installed || !v.is_null()) { u.keep(&u.state()); }
        u
    }
    /// Is this program the one that setup installed?
    pub fn is_installed(places: &Places, data: &std::path::Path) -> bool {
        let same = |a: PathBuf, b: PathBuf| matches!((fs::canonicalize(a), fs::canonicalize(b)), (Ok(a), Ok(b)) if a == b);
        data == places.data && places.found().is_some_and(|f| f.choice.app && std::env::current_exe().is_ok_and(|me| same(f.choice.dir.join(APP), me)))
    }
    fn state(&self) -> MutexGuard<'_, State> { self.state.lock().unwrap_or_else(|e| e.into_inner()) }
    fn settings(&self) -> PathBuf { self.places.updates().join("settings.json") }
    fn keep(&self, s: &State) {
        let ready = s.release.as_ref().filter(|_| matches!(s.phase, Phase::Ready | Phase::Installing)).map(|r| json!({ "version": r.version, "sha256": r.sha256, "notes": r.notes }));
        let _ = fs::create_dir_all(self.places.updates());
        let _ = fs::write(self.settings(), json!({ "auto": s.auto, "last": s.last, "ran": self.current, "tried": s.tried, "ready": ready }).to_string());
    }
    fn show(&self, s: &State) -> Value {
        json!({ "phase": format!("{:?}", s.phase).to_lowercase(), "auto": s.auto, "last": s.last, "installed": self.installed, "percent": s.percent, "error": s.error,
            "version": s.release.as_ref().map(|r| &r.version), "notes": s.release.as_ref().map(|r| &r.notes), "retry": s.release.as_ref().is_some_and(|r| r.version == s.tried) })
    }
    fn set(&self, say: &Say, f: impl FnOnce(&mut State)) {
        let mut s = self.state();
        f(&mut s);
        say(json!({ "update": self.show(&s) }).to_string());
    }

    /// Answers the page. Everything slow happens on a thread of its own and is reported as it goes.
    pub fn answer(self: &Arc<Self>, body: &Value, say: &Say) -> Res<Value> {
        let mut s = self.state();
        let busy = matches!(s.phase, Phase::Checking | Phase::Downloading | Phase::Installing);
        let mut work: Option<fn(&Updater, &Say)> = None;
        match body["do"].as_str() {
            Some("look") => if s.auto && self.installed && !busy && now().abs_diff(s.last) >= DAY { work = Some(|u, say| { u.check(say, false); }); },
            Some("auto") => {
                s.auto = body["on"] == true;
                self.keep(&s);
                if s.auto && self.installed && !busy && s.phase != Phase::Ready { work = Some(|u, say| { u.check(say, false); }); }
            }
            Some("check") => if !busy { work = Some(|u, say| { u.check(say, false); }); },
            Some("install") => if !busy { work = Some(|u, say| u.now(say)); },
            _ => return Err("Not found".into()),
        }
        if work.is_some() { s.phase = if s.phase == Phase::Ready && body["do"] == "install" { Phase::Installing } else { Phase::Checking }; }
        let mut r = self.show(&s);
        r["updated"] = json!(std::mem::take(&mut s.updated));
        drop(s);
        if let Some(f) = work { let (u, say) = (self.clone(), say.clone()); std::thread::spawn(move || f(&u, &say)); }
        Ok(r)
    }
    /// Looks for a release, and downloads it if updates are automatic or `wanted`. True when it is ready to install.
    fn check(&self, say: &Say, wanted: bool) -> bool {
        let file = self.places.updates().join(SETUP);
        let have = self.state().release.clone().filter(|r| r.url.is_empty() && file.is_file());
        let r = (|| {
            let Some(r) = latest(&self.source, self.current)? else { return Ok(None) };
            if have.as_ref().is_some_and(|h| h.version == r.version && h.sha256 == r.sha256) { return Ok(have.clone().map(|h| (h, Phase::Ready))); }
            // A version that was installed once and still is not running would otherwise be tried for ever.
            let auto = { let s = self.state(); s.auto && s.tried != r.version };
            if !self.installed || !(wanted || auto) { return Ok(Some((r, Phase::Found))); }
            self.set(say, |s| { s.phase = Phase::Downloading; s.percent = 0; s.release = Some(r.clone()); });
            let mut shown = 0;
            let data = download(&r, &mut |n| { let p = (n * 100 / r.size.max(1)).min(100); if p >= shown + 5 { shown = p; self.set(say, |s| s.percent = p); } })?;
            let save = || { fs::create_dir_all(self.places.updates())?; let new = file.with_extension("new"); fs::write(&new, &data)?; fs::rename(&new, &file) };
            save().map_err(|e| format!("The update could not be saved: {e}"))?;
            Ok(Some((Release { url: String::new(), ..r }, Phase::Ready)))
        })();
        let mut ready = false;
        self.set(say, |s| {
            s.error.clear();
            match r {
                Ok(None) => { s.phase = Phase::Current; s.release = None; s.last = now(); let _ = fs::remove_file(&file); }
                Ok(Some((r, p))) => { s.phase = p; s.release = Some(r); s.last = now(); ready = p == Phase::Ready; }
                // An update that was already here can still be installed without a connection.
                Err::<_, String>(e) => match have { Some(h) if !wanted => { s.phase = Phase::Ready; s.release = Some(h); } _ => { s.phase = Phase::Failed; s.error = e; } },
            }
            self.keep(s);
        });
        ready
    }
    /// The button: gets the update if it is not here yet, and restarts mewtility into it.
    fn now(&self, say: &Say) {
        if self.state().phase != Phase::Installing { if !self.check(say, true) { return; } self.set(say, |s| s.phase = Phase::Installing); }
        // The setup program closes this window first. If it ends and the window is still here, it did not work.
        let r = self.start(true).and_then(|mut c| { let _ = c.wait(); std::thread::sleep(std::time::Duration::from_secs(1)); Err("The update did not install. Close other mewtility windows and try again.".into()) });
        if let Err::<(), String>(e) = r { self.set(say, |s| { s.phase = Phase::Failed; s.error = e; s.release = None; self.keep(s); }); }
    }
    /// The window has closed, which is the moment to install what is ready.
    pub fn closed(&self) {
        let go = { let s = self.state(); s.auto && self.installed && s.phase == Phase::Ready && s.release.as_ref().is_some_and(|r| r.version != s.tried) };
        if !go || self.start(false).is_err() { return; }
        // Until the setup program holds its signal, someone could open the old version again and be in its way.
        for _ in 0..100 { if Signal::is_held(&signal(&self.places.data)) { break; } std::thread::sleep(std::time::Duration::from_millis(20)); }
    }
    fn start(&self, open: bool) -> Res<Child> {
        let file = self.places.updates().join(SETUP);
        let mut s = self.state();
        let Some(r) = s.release.clone().filter(|_| self.installed) else { return Err("There is no update to install.".into()) };
        // It may have waited on disk for days.
        if fs::read(&file).map(|d| sha256(&d)).ok().as_ref() != Some(&r.sha256) { let _ = fs::remove_file(&file); s.phase = Phase::Failed; self.keep(&s); return Err("The downloaded update was damaged, so mewtility deleted it. Check for updates again.".into()); }
        s.tried = r.version;
        self.keep(&s);
        let mut c = Command::new(&file);
        c.args(["--quiet", "--updating"]).creation_flags(0x0800_0000).current_dir(self.places.updates());
        if open { c.arg("--open"); }
        if let Some(t) = &self.test { c.arg("--test").arg(t); }
        c.spawn().map_err(|e| format!("The update could not be started: {e}"))
    }
}
/// Set by someone who opens mewtility while an update is being installed. The setup program holds it
/// while it works, and opens the new version afterwards.
pub fn signal(data: &std::path::Path) -> String { format!("{}Update", crate::ipc::window_class(data)) }
pub fn is_updating(data: &std::path::Path) -> bool { Signal::raise(&signal(data)) }

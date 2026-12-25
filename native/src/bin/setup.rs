#![windows_subsystem = "windows"]
//! mewtility-setup.exe               installs or updates mewtility
//! Uninstall.exe --uninstall         the same program, taking it off again
//! --quiet                           no window. Keeps earlier choices, or takes the usual ones. Change them with
//!                                   --web, --app, --no-startup, --startup, --desktop, --no-desktop, --dir <folder>
//! --updating                        with --quiet: started by the app's updater. Says so if it fails
//! --open                            with --updating: opens mewtility afterwards
//! --test <folder>                   keeps everything inside that folder and its own registry key
use mewtility::{install::*, shell, update, win::Signal};
use serde_json::{json, Value};
use std::os::windows::process::CommandExt;
use std::{path::PathBuf, process::{exit, Command}, sync::{Arc, Mutex}, thread::JoinHandle};
use windows::core::PCWSTR;
use windows::Win32::System::{Com::*, LibraryLoader::*};

static PAGE: &[u8] = include_bytes!("../../ui/setup.html");
const VERSION: &str = env!("CARGO_PKG_VERSION");

/// The app (1) and the web driver (2) are added to this program after it is built. See examples/stamp.rs.
fn part(id: usize) -> &'static [u8] {
    unsafe {
        let r = FindResourceW(None, PCWSTR(id as _), PCWSTR(10 as _));
        if r.is_invalid() { return &[]; }
        LoadResource(None, r).map_or(&[], |h| std::slice::from_raw_parts(LockResource(h).cast(), SizeofResource(None, r) as usize))
    }
}
fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let has = |n: &str| args.iter().any(|a| a == n);
    let folder = |n: &str| args.iter().position(|a| a == n).and_then(|i| args.get(i + 1)).map(PathBuf::from);
    let test = folder("--test");
    let (removing, quiet) = (has("--uninstall"), has("--quiet"));
    let own = test.clone().unwrap_or_else(std::env::temp_dir).join("mewtility setup");
    let places = test.as_deref().map_or_else(Places::real, Places::test);

    // A running program cannot delete itself, so a copy outside the program folder does the removing.
    if removing && !has("--moved") {
        let copy = own.join(REMOVER);
        let ok = std::fs::create_dir_all(&own).and_then(|_| std::fs::copy(std::env::current_exe()?, &copy)).and_then(|_| Command::new(&copy).args(&args).arg("--moved").current_dir(&own).creation_flags(0x0800_0000).spawn());
        if ok.is_err() { shell::alert("mewtility", "Windows couldn't start the program that removes mewtility. Try again."); }
        return;
    }
    let class: &str = match &test { Some(t) => Box::leak(format!("mewtilitySetupTest{}", t.file_name().unwrap_or_default().to_string_lossy()).into_boxed_str()), None => "mewtilitySetup" };
    if !shell::only_one(class) { shell::activate(class); return; }
    if !removing && (part(1).is_empty() || part(2).is_empty()) { shell::alert("mewtility setup", "Part of this setup file is missing. Download it again."); exit(2); }

    let found = places.found();
    let first = Choice { app: true, autostart: true, desktop: false, dir: places.default_dir() };
    let mut choice = found.as_ref().map_or(first, |f| f.choice.clone());
    for (yes, no, c) in [("--app", "--web", &mut choice.app), ("--startup", "--no-startup", &mut choice.autostart), ("--desktop", "--no-desktop", &mut choice.desktop)] { *c = has(yes) || *c && !has(no); }
    if let Some(d) = folder("--dir") { choice.dir = own_folder(&d); }
    if quiet {
        unsafe { let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED); }
        let signal = if has("--updating") { Signal::hold(&update::signal(&places.data)) } else { None };
        let r = if removing { remove(&places, false, &mut |_| {}) } else { install(&places, &choice, &files(), &mut |_| {}) };
        if has("--updating") {
            if let Err(e) = &r {
                // The old version is still there, so its lighting carries on.
                let _ = places.start(&choice.dir.join(APP), &["--background"]);
                if test.is_none() { shell::alert("mewtility", &format!("The update to version {VERSION} did not install. {e}\n\nYour current version still works, and you can try again in Settings, under Updates.")); }
            }
            let asked = signal.as_ref().is_some_and(Signal::raised);
            drop(signal);
            if has("--open") || asked { let _ = places.open(&choice); }
        }
        exit(r.is_err() as i32);
    }
    let info = json!({ "info": {
        "mode": if removing { "remove" } else if found.is_some() { "update" } else { "install" }, "version": VERSION, "from": found.map(|f| f.version),
        "app": choice.app, "autostart": choice.autostart, "desktop": choice.desktop, "dir": choice.dir, "size": { "app": part(1).len(), "web": part(2).len() },
    }}).to_string();
    let work: Arc<Mutex<Option<JoinHandle<()>>>> = Arc::default();
    let (last, busy) = (Mutex::new(choice), work.clone());
    let data = own.join(format!("window-{}", std::process::id()));
    shell::run(shell::Spec {
        title: if removing { "Remove mewtility" } else { "mewtility setup" }, class, page: PAGE, query: String::new(),
        size: (940, 640), min: (940, 640), resizable: false, place: None, data: data.clone(), dev: has("--dev"), gpu: true, rest: None,
    }, move |window, msg| {
        let Ok(v) = serde_json::from_str::<Value>(msg) else { return };
        let yes = |k: &str| v[k] == true;
        let mut work = busy.lock().unwrap();
        if work.as_ref().is_some_and(|w| !w.is_finished()) { return; }
        let places = places.clone();
        match v["do"].as_str() {
            Some("start") => window.post(info.clone()),
            Some("folder") => {
                let dir = PathBuf::from(v["dir"].as_str().unwrap_or(""));
                *work = Some(std::thread::spawn(move || if let Some(p) = shell::pick_folder(window, "Choose where to install mewtility", &dir) { window.post(json!({ "folder": own_folder(&p) }).to_string()) }));
            }
            Some("install") => {
                let c = Choice { app: yes("app"), autostart: yes("autostart"), desktop: yes("desktop"), dir: PathBuf::from(v["dir"].as_str().unwrap_or("")) };
                *last.lock().unwrap() = c.clone();
                *work = Some(task(window, STEPS, move |step| install(&places, &c, &files(), step)));
            }
            Some("remove") => { let all = yes("profiles"); *work = Some(task(window, REMOVE_STEPS, move |step| remove(&places, all, step))); }
            Some("open") => { if let Err(e) = places.open(&last.lock().unwrap()) { shell::alert("mewtility setup", &e); } window.close(); }
            _ => {}
        }
    });
    // Closing the window halfway still lets the work finish, so nothing is left half done.
    if let Some(w) = work.lock().unwrap().take() { let _ = w.join(); }
    shell::forget(&data);
    let _ = std::fs::remove_dir(&own);
}
fn files() -> Files<'static> { Files { app: part(1), web: part(2), version: VERSION } }
/// Runs on its own thread and tells the page about every step.
fn task(window: shell::Handle, of: usize, f: impl FnOnce(&mut dyn FnMut(&str)) -> Result<(), String> + Send + 'static) -> JoinHandle<()> {
    std::thread::spawn(move || {
        unsafe { let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED); }
        let mut n = 0;
        let r = f(&mut |text| { window.post(json!({ "step": n, "of": of, "text": text }).to_string()); n += 1; });
        window.post(match r { Ok(()) => json!({ "done": true }), Err(e) => json!({ "failed": e }) }.to_string());
    })
}

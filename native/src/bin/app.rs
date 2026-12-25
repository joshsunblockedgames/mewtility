#![windows_subsystem = "windows"]
//! mewtility.exe               opens the window
//! mewtility.exe --background  lighting, Rappy Snappy, gamepad and app switching, without a window
use mewtility::{ipc, service::*, shell, store::Store, win::*};
use serde_json::Value;
use std::os::windows::process::CommandExt;
use std::{path::PathBuf, process::Command, sync::{mpsc::*, Arc}, thread::sleep, time::Duration};

static PAGE: &[u8] = include_bytes!("../../ui/app.html");

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let has = |n: &str| args.iter().any(|a| a == n);
    let value = |n: &str| args.iter().position(|a| a == n).and_then(|i| args.get(i + 1)).cloned();
    let data = value("--data").map(PathBuf::from).unwrap_or_else(default_data);
    if has("--background") { return background(data, value("--device")); }

    let name = ipc::name(&data);
    let class = ipc::window_class(&data);
    if !shell::only_one(&class) { shell::activate(&class); return; }
    // Passed on to the background program when this window has to start it.
    let mut start = vec!["--background".to_string()];
    for n in ["--data", "--device"] { if let Some(v) = value(n) { start.extend([n.into(), v]); } }
    let mut line: Option<Sender<String>> = None;
    shell::run(shell::Spec {
        title: "mewtility", class: Box::leak(class.into_boxed_str()), page: PAGE, query: if has("--demo") { "?demo".into() } else { String::new() },
        size: (1360, 900), min: (760, 520), resizable: true, place: Some(data.join("window.txt")), data: data.join("window"), dev: has("--dev"), gpu: false,
    }, move |window, msg| {
        let line = line.get_or_insert_with(|| { let (tx, rx) = channel(); let (n, s) = (name.clone(), start.clone()); std::thread::spawn(move || carry(window, rx, n, s)); tx });
        let _ = line.send(msg.into());
    });
}
fn background(data: PathBuf, simulate: Option<String>) {
    let (tx, rx) = channel();
    let wake = Arc::new(Owned::event());
    if ipc::serve(ipc::name(&data), tx, wake.clone()).is_none() { return; }
    let key = if simulate.is_some() { r"Software\mewtility Test".into() } else { RUN_KEY.to_string() };
    let exe = std::env::current_exe().unwrap_or_default();
    Service::new(Options { store: Store::new(data), autostart: Autostart { key, exe }, simulate }).run(rx, wake);
}
/// Carries requests from the page to the background program, and starts that program when it is not there.
fn carry(window: shell::Handle, requests: Receiver<String>, name: String, start: Vec<String>) {
    let mut line: Option<Owned> = None;
    for msg in requests {
        let mut answer = None;
        // An old line may have gone quiet, so a failure gets one try on a new one.
        for _ in 0..2 {
            if line.is_none() { line = dial(window, &name, &start); }
            answer = line.as_ref().and_then(|l| { ipc::write(l, &msg)?; ipc::read(l) });
            if answer.is_some() { break; }
            line = None;
        }
        window.post(answer.unwrap_or_else(|| {
            let id = serde_json::from_str::<Value>(&msg).map(|v| v["id"].clone()).unwrap_or_default();
            serde_json::json!({ "id": id, "e": "The background program does not answer. Close mewtility and open it again." }).to_string()
        }));
    }
}
fn dial(window: shell::Handle, name: &str, start: &[String]) -> Option<Owned> {
    let line = ipc::connect(name).or_else(|| {
        const NO_WINDOW: u32 = 0x0800_0000;
        Command::new(std::env::current_exe().ok()?).args(start).creation_flags(NO_WINDOW).spawn().ok()?;
        (0..100).find_map(|_| { sleep(Duration::from_millis(30)); ipc::connect(name) })
    })?;
    let events = ipc::connect(name)?;
    std::thread::spawn(move || {
        if ipc::write(&events, "events").is_some() { while let Some(s) = ipc::read(&events) { window.post(s); } }
        window.post("{\"lost\":true}".into());
    });
    Some(line)
}

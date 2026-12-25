//! Puts mewtility on a PC and takes it off again, for the current Windows user only. No admin rights,
//! no services, nothing outside the places listed here.
use crate::win::*;
use crate::{ipc, win};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::{fs, process::Command, thread::sleep, time::Duration};
use windows::core::{Interface, HSTRING};
use windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
use windows::Win32::System::Com::*;
use windows::Win32::UI::Shell::*;
use windows::Win32::UI::WindowsAndMessaging::{FindWindowW, IsWindow, PostMessageW, WM_CLOSE};

pub const APP: &str = "mewtility.exe";
pub const WEB: &str = "mewtility-web.html";
pub const REMOVER: &str = "Uninstall.exe";
const FOLDER: &str = "mewtility";
const NO_WINDOW: u32 = 0x0800_0000;
type Res<T> = Result<T, String>;

/// Everywhere the setup writes to.
#[derive(Clone)]
pub struct Places { pub programs: PathBuf, pub data: PathBuf, pub menu: PathBuf, pub desktop: PathBuf, pub entry: String, pub run: String, pub test: bool }
#[derive(Clone, Debug, PartialEq)]
pub struct Choice { pub app: bool, pub autostart: bool, pub desktop: bool, pub dir: PathBuf }
#[derive(Debug)]
pub struct Found { pub choice: Choice, pub version: String }
pub struct Files<'a> { pub app: &'a [u8], pub web: &'a [u8], pub version: &'a str }

fn known(id: &windows::core::GUID) -> Option<PathBuf> {
    unsafe { let p = SHGetKnownFolderPath(id, KF_FLAG_DEFAULT, None).ok()?; let s = p.to_string().ok(); CoTaskMemFree(Some(p.0.cast())); s.map(PathBuf::from) }
}
impl Places {
    pub fn real() -> Places {
        let home = std::env::var_os("USERPROFILE").map(PathBuf::from).unwrap_or_default();
        Places {
            programs: local_app_data().join("Programs"), data: default_data(), desktop: known(&FOLDERID_Desktop).unwrap_or_else(|| home.join("Desktop")),
            menu: known(&FOLDERID_Programs).unwrap_or_else(|| home.join(r"AppData\Roaming\Microsoft\Windows\Start Menu\Programs")),
            entry: r"Software\Microsoft\Windows\CurrentVersion\Uninstall\mewtility".into(), run: RUN_KEY.into(), test: false,
        }
    }
    /// Everything inside one folder and one registry key, for trying the setup out.
    pub fn test(dir: &Path) -> Places {
        let key = format!(r"Software\mewtility Test\{}", dir.file_name().unwrap_or_default().to_string_lossy());
        Places { programs: dir.join("Programs"), data: dir.join("data"), menu: dir.join("menu"), desktop: dir.join("desktop"), run: format!(r"{key}\Run"), entry: key, test: true }
    }
    pub fn default_dir(&self) -> PathBuf { self.programs.join(FOLDER) }
    /// Downloaded updates and what the updater remembers.
    pub fn updates(&self) -> PathBuf { self.data.join("updates") }
    /// What an earlier setup left behind, with the choices made then.
    pub fn found(&self) -> Option<Found> {
        let dir = PathBuf::from(reg_read(&self.entry, "InstallLocation")?);
        let app = dir.join(APP).is_file();
        if !app && !dir.join(WEB).is_file() { return None; }
        let autostart = !app || Autostart { key: self.run.clone(), exe: dir.join(APP) }.enabled();
        Some(Found { version: reg_read(&self.entry, "DisplayVersion").unwrap_or_default(), choice: Choice { app, autostart, desktop: self.links(&self.desktop).iter().any(|l| l.is_file()), dir } })
    }
    fn links(&self, at: &Path) -> [PathBuf; 2] { [at.join("mewtility.lnk"), at.join("mewtility (web).lnk")] }
    pub fn start(&self, exe: &Path, args: &[&str]) -> Res<()> {
        let mut c = Command::new(exe);
        c.args(args).creation_flags(NO_WINDOW);
        if self.test { c.arg("--data").arg(&self.data); }
        c.spawn().map(drop).map_err(|e| format!("Windows couldn't start mewtility: {e}"))
    }
    pub fn open(&self, c: &Choice) -> Res<()> {
        if c.app { return self.start(&c.dir.join(APP), &[]); }
        let (exe, args) = browser(&c.dir.join(WEB));
        unsafe { ShellExecuteW(None, windows::core::w!("open"), &HSTRING::from(exe.as_os_str()), &HSTRING::from(args), None, windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL); }
        Ok(())
    }
}
/// A picked folder is where the program's own folder goes, unless it already is that folder.
pub fn own_folder(picked: &Path) -> PathBuf {
    if picked.file_name().is_some_and(|n| n.to_string_lossy().eq_ignore_ascii_case(FOLDER)) { picked.into() } else { picked.join(FOLDER) }
}
/// Only Edge and Chrome can talk to a keyboard, so the web driver's shortcut names one of them.
fn browser(page: &Path) -> (PathBuf, String) {
    let var = |n| std::env::var_os(n).map(PathBuf::from).unwrap_or_default();
    let (edge, chrome) = (r"Microsoft\Edge\Application\msedge.exe", r"Google\Chrome\Application\chrome.exe");
    let list = [var("ProgramFiles(x86)").join(edge), var("ProgramFiles").join(edge), var("ProgramFiles").join(chrome), var("ProgramFiles(x86)").join(chrome), var("LOCALAPPDATA").join(chrome)];
    match list.into_iter().find(|p| p.is_absolute() && p.is_file()) {
        Some(exe) => (exe, format!("--app=\"{}\"", file_url(page))),
        None => (page.into(), String::new()),
    }
}
pub fn file_url(p: &Path) -> String {
    let mut s = String::from("file:///");
    for b in p.to_string_lossy().bytes() {
        match b { b'\\' => s.push('/'), b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'/' | b':' | b'-' | b'.' | b'_' | b'~' | b'(' | b')' => s.push(b as char), _ => s += &format!("%{b:02X}") }
    }
    s
}
fn shortcut(file: &Path, target: &Path, args: &str, icon: &Path, note: &str) -> Res<()> {
    let t = |p: &Path| HSTRING::from(p.as_os_str());
    let make = || unsafe {
        let l: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
        l.SetPath(&t(target))?;
        l.SetArguments(&HSTRING::from(args))?;
        l.SetIconLocation(&t(icon), 0)?;
        l.SetDescription(&HSTRING::from(note))?;
        if let Some(d) = target.parent() { l.SetWorkingDirectory(&t(d))?; }
        l.cast::<IPersistFile>()?.Save(&t(file), true)
    };
    let _ = file.parent().map(fs::create_dir_all);
    make().map_err(|e: windows::core::Error| format!("Windows couldn't make the shortcut: {}", e.message()))
}
fn window(data: &Path) -> Option<HWND> { unsafe { FindWindowW(&HSTRING::from(ipc::window_class(data)), None).ok() } }
/// Closes the window, which saves its edits first, and then the background program.
pub fn close_running(data: &Path) {
    if let Some(h) = window(data) {
        unsafe { let _ = PostMessageW(h, WM_CLOSE, WPARAM(0), LPARAM(0)); }
        for _ in 0..60 { if !unsafe { IsWindow(h) }.as_bool() { break; } sleep(Duration::from_millis(50)); }
    }
    let name = ipc::name(data);
    if let Some(line) = ipc::connect(&name) {
        let _ = ipc::write(&line, r#"{"id":1,"m":"POST","p":"quit","b":{}}"#).and_then(|_| ipc::read(&line));
        drop(line);
        for _ in 0..60 { if ipc::connect(&name).is_none() { break; } sleep(Duration::from_millis(50)); }
    }
}
fn is_running(data: &Path) -> bool { window(data).is_some() || ipc::connect(&ipc::name(data)).is_some() }
/// Tries for three seconds, because a program that has just closed can keep its file busy for a moment.
fn patiently(mut f: impl FnMut() -> std::io::Result<()>) -> std::io::Result<()> {
    for _ in 0..30 { if f().is_ok() { return Ok(()); } sleep(Duration::from_millis(100)); }
    f()
}
/// Writes next to the old file and swaps them, so a failure never leaves half a program.
fn put(file: &Path, bytes: &[u8]) -> Res<()> {
    let new = file.with_extension("new");
    let name = file.file_name().unwrap_or_default().to_string_lossy();
    fs::write(&new, bytes).map_err(|e| match e.kind() {
        std::io::ErrorKind::PermissionDenied => "You need administrator rights to install in this folder. Choose another one.".into(),
        _ => format!("Windows couldn't save {name}: {e}"),
    })?;
    patiently(|| fs::rename(&new, file)).map_err(|_| { let _ = fs::remove_file(&new); format!("Another program is still using {name}. Close mewtility and try again.") })
}
fn gone(file: &Path) -> Res<()> {
    match patiently(|| match fs::remove_file(file) { Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()), r => r }) {
        Ok(()) => Ok(()),
        Err(e) => Err(format!("Windows couldn't delete {}: {e}", file.display())),
    }
}
/// Removes our own files, and the folder only when nothing else is in it.
fn clear(dir: &Path) -> Res<()> {
    for f in [APP, WEB, REMOVER] { gone(&dir.join(f))?; }
    let _ = fs::remove_dir(dir);
    Ok(())
}

pub const STEPS: usize = 5;
/// `step` hears the name of each step as it begins.
pub fn install(p: &Places, c: &Choice, files: &Files, step: &mut dyn FnMut(&str)) -> Res<()> {
    if !c.dir.is_absolute() { return Err("Choose a folder on this PC.".into()); }
    let before = p.found();
    let running = is_running(&p.data);
    let lights = ipc::connect(&ipc::name(&p.data)).is_some();
    step(if running { "Closing mewtility" } else { "Creating the folder" });
    if running { close_running(&p.data); }
    fs::create_dir_all(&c.dir).map_err(|_| format!("Windows couldn't create the folder {}. Choose another one.", c.dir.display()))?;

    let (exe, page, remover) = (c.dir.join(APP), c.dir.join(WEB), c.dir.join(REMOVER));
    step(if c.app { "Copying the app" } else { "Copying the web driver" });
    if c.app { put(&exe, files.app)?; gone(&page)?; } else { put(&page, files.web)?; gone(&exe)?; }
    let me = std::env::current_exe().map_err(|e| e.to_string())?;
    if me != remover { put(&remover, &fs::read(me).map_err(|e| format!("Setup couldn't read its own file: {e}"))?)?; }

    step("Adding shortcuts");
    let (target, args) = if c.app { (exe.clone(), String::new()) } else { browser(&page) };
    let (icon, note) = if c.app { (&exe, "Settings for your keyboard") } else { (&remover, "Settings for your keyboard, in your browser") };
    for (at, wanted) in [(&p.menu, true), (&p.desktop, c.desktop)] {
        let links = p.links(at);
        let mine = &links[!c.app as usize];
        for l in &links { if l != mine || !wanted { gone(l)?; } }
        if wanted { shortcut(mine, &target, &args, icon, note)?; }
    }

    step(if c.app && c.autostart { "Setting your lighting to start with Windows" } else { "Saving your choices" });
    let auto = Autostart { key: p.run.clone(), exe: exe.clone() };
    if auto.set(c.app && c.autostart) != (c.app && c.autostart) { return Err("Windows wouldn't let setup change what starts when you sign in. Untick that option and try again.".into()); }

    step("Adding mewtility to your installed apps");
    let size = [&exe, &page, &remover].iter().filter_map(|f| fs::metadata(f).ok()).map(|m| m.len()).sum::<u64>() / 1024;
    let dir = c.dir.to_string_lossy();
    let remove = format!("\"{}\" --uninstall", remover.display());
    let entry = [
        ("DisplayName", Reg::Text(if c.app { "mewtility" } else { "mewtility (web)" })), ("DisplayVersion", Reg::Text(files.version)), ("Publisher", Reg::Text("mewtility")),
        ("InstallLocation", Reg::Text(&dir)), ("DisplayIcon", Reg::Text(&remover.to_string_lossy())), ("UninstallString", Reg::Text(&remove)), ("QuietUninstallString", Reg::Text(&format!("{remove} --quiet"))),
        ("EstimatedSize", Reg::Number(size as u32)), ("NoModify", Reg::Number(1)), ("NoRepair", Reg::Number(1)),
    ].into_iter().try_for_each(|(n, v)| reg_write(&p.entry, n, v));
    entry.map_err(|e| format!("Windows couldn't add mewtility to your installed apps: {}", e.message()))?;
    if let Some(old) = before { if old.choice.dir != c.dir { let _ = clear(&old.choice.dir); } }
    // It leaves again by itself when no saved profile needs it.
    if c.app && (c.autostart || lights) { let _ = p.start(&exe, &["--background"]); }
    Ok(())
}
pub const REMOVE_STEPS: usize = 4;
pub fn remove(p: &Places, profiles: bool, step: &mut dyn FnMut(&str)) -> Res<()> {
    let dir = reg_read(&p.entry, "InstallLocation").map(PathBuf::from).filter(|d| d.is_absolute()).unwrap_or_else(|| p.default_dir());
    step("Closing mewtility");
    close_running(&p.data);
    step("Removing shortcuts");
    for at in [&p.menu, &p.desktop] { for l in p.links(at) { gone(&l)?; } }
    let _ = win::reg_write(&p.run, RUN_NAME, Reg::Delete);
    step("Deleting the program");
    clear(&dir)?;
    step(if profiles { "Deleting your profiles" } else { "Cleaning up" });
    // The window's own files are never worth keeping. The browser part needs a moment to let go of them.
    let all = if profiles { &["window", "updates", "backups"][..] } else { &["window", "updates"] };
    for d in all { let d = p.data.join(d); if d.exists() { let _ = patiently(|| fs::remove_dir_all(&d)); } }
    let _ = fs::remove_file(p.data.join("window.txt"));
    if profiles {
        for f in fs::read_dir(&p.data).into_iter().flatten().flatten() { if f.file_name().to_string_lossy().starts_with("state.json") { let _ = fs::remove_file(f.path()); } }
    }
    let _ = fs::remove_dir(&p.data);
    reg_remove(&p.entry);
    Ok(())
}

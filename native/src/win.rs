//! Small wrappers around the Windows calls used in more than one place.
use std::path::PathBuf;
use windows::core::{HSTRING, PCWSTR, PWSTR};
use windows::Win32::Foundation::*;
use windows::Win32::System::Registry::*;
use windows::Win32::System::RemoteDesktop::ProcessIdToSessionId;
use windows::Win32::System::SystemInformation::{GetLocalTime, GetSystemTime, GetTickCount};
use windows::Win32::System::Threading::*;
use windows::Win32::UI::Input::KeyboardAndMouse::*;
use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};

/// A Windows handle that closes itself.
pub struct Owned(pub HANDLE);
unsafe impl Send for Owned {}
unsafe impl Sync for Owned {}
impl Drop for Owned { fn drop(&mut self) { if !self.0.is_invalid() { unsafe { let _ = CloseHandle(self.0); } } } }
impl Owned {
    pub fn event() -> Owned { Owned(unsafe { CreateEventW(None, false, false, PCWSTR::null()) }.expect("event")) }
    pub fn set(&self) { unsafe { let _ = SetEvent(self.0); } }
}

/// A named flag that other programs of the same user can raise while someone holds it.
pub struct Signal(Owned);
impl Signal {
    pub fn hold(name: &str) -> Option<Signal> { unsafe { CreateEventW(None, true, false, &HSTRING::from(format!(r"Local\{name}"))) }.ok().map(|h| Signal(Owned(h))) }
    pub fn raised(&self) -> bool { unsafe { WaitForSingleObject(self.0 .0, 0) == WAIT_OBJECT_0 } }
    pub fn is_held(name: &str) -> bool { unsafe { OpenEventW(SYNCHRONIZATION_ACCESS_RIGHTS(0x0010_0000), false, &HSTRING::from(format!(r"Local\{name}"))) }.map(Owned).is_ok() }
    /// False when nobody holds it.
    pub fn raise(name: &str) -> bool {
        let Ok(h) = (unsafe { OpenEventW(EVENT_MODIFY_STATE, false, &HSTRING::from(format!(r"Local\{name}"))) }) else { return false };
        Owned(h).set();
        true
    }
}

pub fn local_app_data() -> PathBuf { std::env::var_os("LOCALAPPDATA").map(PathBuf::from).unwrap_or_else(std::env::temp_dir) }
/// Where profiles, backups and the window's own files are kept.
pub fn default_data() -> PathBuf { local_app_data().join("mewtility") }
pub fn session_id() -> u32 { let mut id = 0; unsafe { let _ = ProcessIdToSessionId(GetCurrentProcessId(), &mut id); } id }

/// 2026-12-25T10-20-30-123Z, for file names.
pub fn stamp() -> String {
    let t = unsafe { GetSystemTime() };
    format!("{:04}-{:02}-{:02}T{:02}-{:02}-{:02}-{:03}Z", t.wYear, t.wMonth, t.wDay, t.wHour, t.wMinute, t.wSecond, t.wMilliseconds)
}
pub fn today() -> String { let t = unsafe { GetLocalTime() }; format!("{:04}{:02}{:02}", t.wYear, t.wMonth, t.wDay) }

/// Seconds since any keyboard or mouse input. Says nothing about what was pressed.
pub fn idle_seconds() -> f64 {
    let mut i = LASTINPUTINFO { cbSize: 8, dwTime: 0 };
    unsafe { if GetLastInputInfo(&mut i).as_bool() { GetTickCount().wrapping_sub(i.dwTime) as f64 / 1000.0 } else { 0.0 } }
}
/// File name of the program in front, such as "cs2.exe". Nothing about it is stored.
pub fn foreground_app() -> Option<String> {
    unsafe {
        let mut pid = 0;
        GetWindowThreadProcessId(GetForegroundWindow(), Some(&mut pid));
        let h = Owned(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?);
        let mut buf = [0u16; 1024];
        let mut n = buf.len() as u32;
        QueryFullProcessImageNameW(h.0, PROCESS_NAME_FORMAT(0), PWSTR(buf.as_mut_ptr()), &mut n).ok()?;
        String::from_utf16_lossy(&buf[..n as usize]).rsplit('\\').next().map(str::to_lowercase)
    }
}

// ---------- key events ----------
const LETTERS: [u16; 26] = [0x1e, 0x30, 0x2e, 0x20, 0x12, 0x21, 0x22, 0x23, 0x17, 0x24, 0x25, 0x26, 0x32, 0x31, 0x18, 0x19, 0x10, 0x13, 0x1f, 0x14, 0x16, 0x2f, 0x11, 0x2d, 0x15, 0x2c];
const DIGITS: [u16; 28] = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 0x1c, 1, 0x0e, 0x0f, 0x39, 0x0c, 0x0d, 0x1a, 0x1b, 0x2b, 0x2b, 0x27, 0x28, 0x29, 0x33, 0x34, 0x35, 0x3a];
const FKEYS: [u16; 25] = [0x3b, 0x3c, 0x3d, 0x3e, 0x3f, 0x40, 0x41, 0x42, 0x43, 0x44, 0x57, 0x58, 0xe037, 0x46, 0x45, 0xe052, 0xe047, 0xe049, 0xe053, 0xe04f, 0xe051, 0xe04d, 0xe04b, 0xe050, 0xe048];
const NUMPAD: [u16; 19] = [0xe045, 0xe035, 0x37, 0x4a, 0x4e, 0xe01c, 0x4f, 0x50, 0x51, 0x4b, 0x4c, 0x4d, 0x47, 0x48, 0x49, 0x52, 0x53, 0x56, 0xe05d];
const F13: [u16; 12] = [0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x6b, 0x6c, 0x6d, 0x6e, 0x76];
const MODS: [u16; 8] = [0x1d, 0x2a, 0x38, 0xe05b, 0xe01d, 0x36, 0xe038, 0xe05c];
fn scan(usage: usize) -> Option<u16> {
    [(0x04, &LETTERS[..]), (0x1e, &DIGITS), (0x3a, &FKEYS), (0x53, &NUMPAD), (0x68, &F13)].iter().find_map(|(from, t)| usage.checked_sub(*from).and_then(|i| t.get(i)).copied())
}
/// A stored key function (0x00MMKKKK) as scan codes, or nothing when it is not a plain key.
pub fn scan_codes(value: u32) -> Vec<u16> {
    if value == 0 || value >> 24 != 0 { return Vec::new(); }
    (0..8).filter(|i| value >> (16 + i) & 1 == 1).map(|i| MODS[i]).chain(scan((value & 0xffff) as usize)).collect()
}
pub fn send_key(value: u32, down: bool) {
    let mut codes = scan_codes(value);
    if !down { codes.reverse(); }
    let list: Vec<INPUT> = codes.iter().map(|c| INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 { ki: KEYBDINPUT { wScan: c & 0xff, dwFlags: KEYEVENTF_SCANCODE | if *c > 0xff { KEYEVENTF_EXTENDEDKEY } else { KEYBD_EVENT_FLAGS(0) } | if down { KEYBD_EVENT_FLAGS(0) } else { KEYEVENTF_KEYUP }, ..Default::default() } },
    }).collect();
    if !list.is_empty() { unsafe { SendInput(&list, std::mem::size_of::<INPUT>() as i32); } }
}
pub fn is_down(value: u32) -> bool {
    scan_codes(value).last().is_none_or(|c| unsafe { GetAsyncKeyState(MapVirtualKeyW(*c as u32, MAPVK_VSC_TO_VK_EX) as i32) < 0 })
}

// ---------- registry ----------
pub fn reg_read(path: &str, name: &str) -> Option<String> {
    let (path, name) = (HSTRING::from(path), HSTRING::from(name));
    let mut buf = [0u16; 1024];
    let mut n = (buf.len() * 2) as u32;
    unsafe { RegGetValueW(HKEY_CURRENT_USER, &path, &name, RRF_RT_REG_SZ, None, Some(buf.as_mut_ptr().cast()), Some(&mut n)) }.ok().ok()?;
    Some(String::from_utf16_lossy(&buf[..(n as usize / 2).saturating_sub(1)]))
}
pub enum Reg<'a> { Text(&'a str), Number(u32), Delete }
pub fn reg_write(path: &str, name: &str, value: Reg) -> windows::core::Result<()> {
    let (path, name) = (HSTRING::from(path), HSTRING::from(name));
    unsafe {
        let mut key = HKEY::default();
        RegCreateKeyExW(HKEY_CURRENT_USER, &path, 0, PCWSTR::null(), REG_OPTION_NON_VOLATILE, KEY_SET_VALUE, None, &mut key, None).ok()?;
        let r = match value {
            Reg::Text(s) => { let b: Vec<u8> = s.encode_utf16().chain([0]).flat_map(u16::to_le_bytes).collect(); RegSetValueExW(key, &name, 0, REG_SZ, Some(&b)) }
            Reg::Number(n) => RegSetValueExW(key, &name, 0, REG_DWORD, Some(&n.to_le_bytes())),
            Reg::Delete => match RegDeleteValueW(key, &name) { ERROR_FILE_NOT_FOUND => ERROR_SUCCESS, e => e },
        };
        let _ = RegCloseKey(key);
        r.ok()
    }
}
/// Deletes a key of ours with everything in it.
pub fn reg_remove(path: &str) { unsafe { let _ = RegDeleteTreeW(HKEY_CURRENT_USER, &HSTRING::from(path)); } }
/// Starting with Windows is one value under the current user's Run key. No admin rights needed.
pub struct Autostart { pub key: String, pub exe: PathBuf }
pub const RUN_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
pub const RUN_NAME: &str = "mewtility";
impl Autostart {
    pub fn command(&self) -> String { format!("\"{}\" --background", self.exe.display()) }
    pub fn enabled(&self) -> bool { reg_read(&self.key, RUN_NAME).is_some_and(|v| v.eq_ignore_ascii_case(&self.command())) }
    pub fn set(&self, on: bool) -> bool {
        let command = self.command();
        let _ = reg_write(&self.key, RUN_NAME, if on { Reg::Text(&command) } else { Reg::Delete });
        self.enabled()
    }
}

/// Lets Windows run the lighting on its slow, frugal cores. Off while key presses depend on it.
pub fn eco(on: bool) {
    let s = PROCESS_POWER_THROTTLING_STATE { Version: 1, ControlMask: PROCESS_POWER_THROTTLING_EXECUTION_SPEED, StateMask: if on { PROCESS_POWER_THROTTLING_EXECUTION_SPEED } else { 0 } };
    unsafe {
        let _ = SetProcessInformation(GetCurrentProcess(), ProcessPowerThrottling, (&raw const s).cast(), std::mem::size_of_val(&s) as u32);
        let _ = SetThreadPriority(GetCurrentThread(), if on { THREAD_PRIORITY_NORMAL } else { THREAD_PRIORITY_HIGHEST });
    }
}

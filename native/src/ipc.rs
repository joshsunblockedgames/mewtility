//! The private line between the window and the background program: a named pipe that only the same
//! Windows user on this computer can open. Messages are a length and then JSON.
use crate::service::Cmd;
use crate::win::{session_id, Owned};
use serde_json::Value;
use std::path::Path;
use std::sync::{mpsc::{channel, Sender}, Arc};
use windows::core::{HSTRING, PWSTR};
use windows::Win32::Foundation::*;
use windows::Win32::Security::Authorization::*;
use windows::Win32::Security::*;
use windows::Win32::Storage::FileSystem::*;
use windows::Win32::System::Pipes::*;
use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

const LIMIT: usize = 32 << 20;
/// One name per Windows session and data folder, so tests never meet the real thing.
pub fn name(data: &Path) -> String {
    let hash = data.to_string_lossy().to_lowercase().bytes().fold(0xcbf2_9ce4_8422_2325u64, |h, b| (h ^ b as u64).wrapping_mul(0x100_0000_01b3));
    format!(r"\\.\pipe\mewtility-{}-{hash:016x}", session_id())
}
/// The window's class name, so that a second start finds the first window.
pub fn window_class(data: &Path) -> String { let n = name(data); format!("mewtility{}", &n[n.len() - 16..]) }
pub fn read(h: &Owned) -> Option<String> {
    let exact = |buf: &mut [u8]| {
        let mut at = 0;
        while at < buf.len() { let mut n = 0; unsafe { ReadFile(h.0, Some(&mut buf[at..]), Some(&mut n), None) }.ok()?; if n == 0 { return None; } at += n as usize; }
        Some(())
    };
    let mut len = [0; 4];
    exact(&mut len)?;
    let len = u32::from_le_bytes(len) as usize;
    if len > LIMIT { return None; }
    let mut b = vec![0; len];
    exact(&mut b)?;
    String::from_utf8(b).ok()
}
pub fn write(h: &Owned, s: &str) -> Option<()> {
    let mut b = (s.len() as u32).to_le_bytes().to_vec();
    b.extend(s.as_bytes());
    let mut rest = &b[..];
    while !rest.is_empty() { let mut n = 0; unsafe { WriteFile(h.0, Some(rest), Some(&mut n), None) }.ok()?; rest = &rest[n as usize..]; }
    Some(())
}
/// Full access for this user and nobody else.
fn only_me() -> Option<PSECURITY_DESCRIPTOR> {
    unsafe {
        let mut t = HANDLE::default();
        OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut t).ok()?;
        let t = Owned(t);
        let mut buf = [0u64; 32];
        let mut n = 0;
        GetTokenInformation(t.0, TokenUser, Some(buf.as_mut_ptr().cast()), 256, &mut n).ok()?;
        let mut sid = PWSTR::null();
        ConvertSidToStringSidW((*(buf.as_ptr() as *const TOKEN_USER)).User.Sid, &mut sid).ok()?;
        let sddl = HSTRING::from(format!("D:P(A;;GA;;;{})", sid.to_string().ok()?));
        let _ = LocalFree(HLOCAL(sid.0.cast()));
        let mut sd = PSECURITY_DESCRIPTOR::default();
        ConvertStringSecurityDescriptorToSecurityDescriptorW(&sddl, SDDL_REVISION_1, &mut sd, None).ok()?;
        Some(sd)
    }
}
fn instance(name: &str, sd: PSECURITY_DESCRIPTOR, first: bool) -> Option<Owned> {
    let sa = SECURITY_ATTRIBUTES { nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32, lpSecurityDescriptor: sd.0, bInheritHandle: false.into() };
    let mode = PIPE_ACCESS_DUPLEX | if first { FILE_FLAG_FIRST_PIPE_INSTANCE } else { FILE_FLAGS_AND_ATTRIBUTES(0) };
    let h = unsafe { CreateNamedPipeW(&HSTRING::from(name), mode, PIPE_TYPE_BYTE | PIPE_REJECT_REMOTE_CLIENTS, PIPE_UNLIMITED_INSTANCES, 8192, 8192, 0, Some(&sa)) };
    (!h.is_invalid()).then_some(Owned(h))
}
fn thread(f: impl FnOnce() + Send + 'static) { let _ = std::thread::Builder::new().stack_size(128 << 10).spawn(f); }

/// Takes the line for this process. None means that a background program is already running.
pub fn serve(name: String, commands: Sender<Cmd>, wake: Arc<Owned>) -> Option<()> {
    let sd = only_me()?;
    let mut next = instance(&name, sd, true)?;
    let sd = sd.0 as usize;
    thread(move || loop {
        let ok = unsafe { ConnectNamedPipe(next.0, None) }.map_or_else(|e| e.code() == ERROR_PIPE_CONNECTED.to_hresult(), |_| true);
        let Some(fresh) = instance(&name, PSECURITY_DESCRIPTOR(sd as *mut _), false) else { return };
        let now = std::mem::replace(&mut next, fresh);
        if ok { let (c, w) = (commands.clone(), wake.clone()); thread(move || talk(now, c, w)); }
    });
    Some(())
}
fn talk(h: Owned, commands: Sender<Cmd>, wake: Arc<Owned>) {
    let tell = |c| { let _ = commands.send(c); wake.set(); };
    let Some(mut msg) = read(&h) else { return };
    if msg == "events" {
        let (tx, rx) = channel();
        tell(Cmd::Events(tx));
        while let Ok(s) = rx.recv() { if write(&h, &s).is_none() { return; } }
        return;
    }
    tell(Cmd::Joined);
    loop {
        let (tx, rx) = channel();
        match serde_json::from_str::<Value>(&msg) {
            Ok(mut v) => tell(Cmd::Call { id: v["id"].take(), method: v["m"].as_str().unwrap_or("").into(), path: v["p"].as_str().unwrap_or("").into(), body: v["b"].take(), reply: tx }),
            Err(_) => break,
        }
        let Ok(answer) = rx.recv() else { break };
        if write(&h, &answer).is_none() { break; }
        match read(&h) { Some(m) => msg = m, None => break }
    }
    tell(Cmd::Left);
}
/// The window's side. Whoever answers may identify us but not act as us.
pub fn connect(name: &str) -> Option<Owned> {
    unsafe {
        for _ in 0..20 {
            match CreateFileW(&HSTRING::from(name), GENERIC_READ.0 | GENERIC_WRITE.0, FILE_SHARE_MODE(0), None, OPEN_EXISTING, SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION, None) {
                Ok(h) => return Some(Owned(h)),
                Err(e) if e.code() == ERROR_PIPE_BUSY.to_hresult() => { let _ = WaitNamedPipeW(&HSTRING::from(name), 500); }
                Err(_) => return None,
            }
        }
        None
    }
}

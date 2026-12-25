//! Adds what Windows shows about a program (icon, name, version, how it runs) to a finished .exe, and
//! any extra parts. Does the job of a resource compiler, which this toolchain does not have.
//!   stamp <file.exe> <name> <version> [part 1] [part 2] …
use windows::core::{HSTRING, PCWSTR};
use windows::Win32::Foundation::HANDLE;
use windows::Win32::System::LibraryLoader::*;

const ENGLISH: u16 = 0x0409;
const ICON: &[u8] = include_bytes!("../../brand/mewtility.ico");
const MANIFEST: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
<trustInfo xmlns="urn:schemas-microsoft-com:asm.v3"><security><requestedPrivileges><requestedExecutionLevel level="asInvoker" uiAccess="false"/></requestedPrivileges></security></trustInfo>
<compatibility xmlns="urn:schemas-microsoft-com:compatibility.v1"><application><supportedOS Id="{8e0f7a12-bfb3-4fe8-b9a5-48fd50a15a9a}"/></application></compatibility>
<application xmlns="urn:schemas-microsoft-com:asm.v3"><windowsSettings><dpiAwareness xmlns="http://schemas.microsoft.com/SMI/2016/WindowsSettings">PerMonitorV2</dpiAwareness><longPathAware xmlns="http://schemas.microsoft.com/SMI/2016/WindowsSettings">true</longPathAware></windowsSettings></application>
<dependency><dependentAssembly><assemblyIdentity type="win32" name="Microsoft.Windows.Common-Controls" version="6.0.0.0" processorArchitecture="*" publicKeyToken="6595b64144ccf1df" language="*"/></dependentAssembly></dependency>
</assembly>"#;

fn wide(s: &str) -> Vec<u8> { s.encode_utf16().chain([0]).flat_map(u16::to_le_bytes).collect() }
fn pad(v: &mut Vec<u8>) { while v.len() % 4 != 0 { v.push(0); } }
/// One block of the version resource: lengths, name, value, children, each on a 4-byte boundary.
fn block(name: &str, text: bool, value: &[u8], children: &[Vec<u8>]) -> Vec<u8> {
    let units = if text { value.len() / 2 } else { value.len() } as u16;
    let mut v = [[0, 0], units.to_le_bytes(), (text as u16).to_le_bytes()].concat();
    v.extend(wide(name));
    pad(&mut v);
    v.extend(value);
    for c in children { pad(&mut v); v.extend(c); }
    let n = v.len() as u16;
    v[..2].copy_from_slice(&n.to_le_bytes());
    v
}
fn version_info(name: &str, version: &str, file: &str) -> Vec<u8> {
    let n: Vec<u32> = version.split('.').map(|p| p.parse().unwrap_or(0)).chain([0; 4]).take(4).collect();
    let (hi, lo) = (n[0] << 16 | n[1], n[2] << 16 | n[3]);
    let fixed: Vec<u8> = [0xfeef_04bd, 0x1_0000, hi, lo, hi, lo, 0x3f, 0, 0x4_0004, 1, 0, 0, 0].iter().flat_map(|v: &u32| v.to_le_bytes()).collect();
    let text = |k: &str, v: &str| block(k, true, &wide(v), &[]);
    let strings = [text("CompanyName", "mewtility"), text("FileDescription", name), text("FileVersion", version), text("InternalName", name), text("LegalCopyright", "MIT License. Not made by AULA or Wooting."), text("OriginalFilename", file), text("ProductName", "mewtility"), text("ProductVersion", version)];
    block("VS_VERSION_INFO", false, &fixed, &[
        block("StringFileInfo", true, &[], &[block("040904b0", true, &[], &strings)]),
        block("VarFileInfo", true, &[], &[block("Translation", false, &[9, 4, 0xb0, 4], &[])]),
    ])
}
fn main() -> windows::core::Result<()> {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let [file, name, version, parts @ ..] = &a[..] else { eprintln!("stamp <file.exe> <name> <version> [parts]"); std::process::exit(2) };
    unsafe {
        let h: HANDLE = BeginUpdateResourceW(&HSTRING::from(file), false)?;
        let add = |kind: usize, id: usize, v: &[u8]| UpdateResourceW(h, PCWSTR(kind as _), PCWSTR(id as _), ENGLISH, Some(v.as_ptr().cast()), v.len() as u32);
        // An .ico file lists where each size is. Inside a program that list names resource numbers instead.
        let count = u16::from_le_bytes([ICON[4], ICON[5]]) as usize;
        let mut group = ICON[..6].to_vec();
        for i in 0..count {
            let e = &ICON[6 + i * 16..22 + i * 16];
            let at = |o: usize| u32::from_le_bytes(e[o..o + 4].try_into().unwrap()) as usize;
            add(3, i + 1, &ICON[at(12)..at(12) + at(8)])?;
            group.extend(&e[..12]);
            group.extend((i as u16 + 1).to_le_bytes());
        }
        add(14, 1, &group)?;
        add(16, 1, &version_info(name, version, file.rsplit(['/', '\\']).next().unwrap_or(file)))?;
        add(24, 1, MANIFEST.as_bytes())?;
        for (i, p) in parts.iter().enumerate() { add(10, i + 1, &std::fs::read(p).unwrap_or_else(|e| panic!("{p}: {e}")))?; }
        EndUpdateResourceW(h, false)
    }
}

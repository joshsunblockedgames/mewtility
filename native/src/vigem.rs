//! A virtual Xbox 360 controller through the ViGEmBus driver, if the user has installed it.
//! Request layouts follow ViGEmClient (MIT, Benjamin Höglinger-Stelzer).
use crate::gamepad::Report;
use crate::protocol::Res;
use crate::win::Owned;
use windows::core::{GUID, HSTRING};
use windows::Win32::Foundation::{GENERIC_READ, GENERIC_WRITE};
use windows::Win32::Storage::FileSystem::*;
use windows::Win32::System::IO::DeviceIoControl;

const BUS: GUID = GUID::from_u128(0x96E42B22_F5E9_42F8_B043_ED0F932F014F);
const fn io(f: u32) -> u32 { (0x2a << 16) | (2 << 14) | (f << 2) }
const PLUG: u32 = io(0x801);
const UNPLUG: u32 = io(0x802);
const VERSION: u32 = io(0x803);
const READY: u32 = io(0x804);
const REPORT: u32 = io(0xa01);

pub fn encode(serial: u32, r: &Report) -> [u8; 20] {
    let mut b = [0; 20];
    b[..4].copy_from_slice(&20u32.to_le_bytes());
    b[4..8].copy_from_slice(&serial.to_le_bytes());
    b[8..10].copy_from_slice(&r.buttons.to_le_bytes());
    (b[10], b[11]) = (r.lt, r.rt);
    for (i, v) in [r.lx, r.ly, r.rx, r.ry].iter().enumerate() { b[12 + i * 2..14 + i * 2].copy_from_slice(&v.to_le_bytes()); }
    b
}
fn words(v: &[u32]) -> Vec<u8> { v.iter().flat_map(|x| x.to_le_bytes()).collect() }
pub fn available() -> bool { !crate::hid::interfaces(&BUS).is_empty() }

pub struct VirtualPad { h: Owned, serial: u32, last: Option<Report> }
impl VirtualPad {
    pub fn open() -> Res<VirtualPad> {
        let path = crate::hid::interfaces(&BUS).into_iter().next().ok_or("The ViGEmBus driver is not installed")?;
        let h = unsafe { CreateFileW(&HSTRING::from(path), GENERIC_READ.0 | GENERIC_WRITE.0, FILE_SHARE_READ | FILE_SHARE_WRITE, None, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, None) }.map_err(|_| "The ViGEmBus driver could not be opened")?;
        let mut pad = VirtualPad { h: Owned(h), serial: 0, last: None };
        if !pad.call(VERSION, &words(&[8, 1])) { return Err("This version of the ViGEmBus driver is not compatible".into()); }
        pad.serial = (1..=16).find(|s| pad.call(PLUG, &words(&[16, *s, 0, 0x028e_045e]))).ok_or("The virtual controller could not be created")?;
        pad.call(READY, &words(&[8, pad.serial])); // older drivers do not know this one
        Ok(pad)
    }
    fn call(&self, code: u32, b: &[u8]) -> bool { let mut n = 0; unsafe { DeviceIoControl(self.h.0, code, Some(b.as_ptr().cast()), b.len() as u32, None, 0, Some(&mut n), None) }.is_ok() }
    pub fn send(&mut self, r: Report) { if self.last != Some(r) { self.last = Some(r); self.call(REPORT, &encode(self.serial, &r)); } }
}
impl Drop for VirtualPad { fn drop(&mut self) { if self.serial > 0 { self.call(UNPLUG, &words(&[8, self.serial])); } } }

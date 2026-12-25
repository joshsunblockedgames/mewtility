//! Finds the keyboard's settings interface and exposes it as a byte pipe.
use crate::protocol::{Packet, Pipe, Res, FRAME, REPORT_ID, VENDOR_ID};
use crate::win::Owned;
use std::time::Duration;
use windows::core::{HSTRING, PCWSTR};
use windows::Win32::Devices::DeviceAndDriverInstallation::*;
use windows::Win32::Devices::HumanInterfaceDevice::*;
use windows::Win32::Foundation::*;
use windows::Win32::Storage::FileSystem::*;
use windows::Win32::System::Threading::{CreateEventW, WaitForSingleObject};
use windows::Win32::System::IO::*;

#[derive(Clone, PartialEq, Debug)]
pub struct Info { pub path: String, pub product: u16, input: usize, output: usize }

/// Every present device of one interface class.
pub fn interfaces(class: &windows::core::GUID) -> Vec<String> {
    unsafe {
        let mut n = 0;
        if CM_Get_Device_Interface_List_SizeW(&mut n, class, PCWSTR::null(), CM_GET_DEVICE_INTERFACE_LIST_PRESENT) != CR_SUCCESS || n < 2 { return Vec::new(); }
        let mut buf = vec![0u16; n as usize + 64];
        if CM_Get_Device_Interface_ListW(class, PCWSTR::null(), &mut buf, CM_GET_DEVICE_INTERFACE_LIST_PRESENT) != CR_SUCCESS { return Vec::new(); }
        buf.split(|c| *c == 0).filter(|s| !s.is_empty()).map(String::from_utf16_lossy).collect()
    }
}
pub fn find() -> Vec<Info> {
    let vendor = format!("{VENDOR_ID:04x}");
    interfaces(&unsafe { HidD_GetHidGuid() }).into_iter()
        // The vendor is part of the name, so no other device is ever opened.
        .filter(|p| p.to_ascii_lowercase().split("vid").skip(1).any(|v| v.get(..10).is_some_and(|v| v.contains(&vendor))))
        .filter_map(describe).collect()
}
fn describe(path: String) -> Option<Info> {
    unsafe {
        let h = Owned(CreateFileW(&HSTRING::from(&path), 0, FILE_SHARE_READ | FILE_SHARE_WRITE, None, OPEN_EXISTING, FILE_FLAGS_AND_ATTRIBUTES(0), None).ok()?);
        let mut a = HIDD_ATTRIBUTES { Size: std::mem::size_of::<HIDD_ATTRIBUTES>() as u32, ..Default::default() };
        if !HidD_GetAttributes(h.0, &mut a).as_bool() || a.VendorID != VENDOR_ID { return None; }
        let mut data = PHIDP_PREPARSED_DATA::default();
        if !HidD_GetPreparsedData(h.0, &mut data).as_bool() { return None; }
        let mut caps = HIDP_CAPS::default();
        let ok = HidP_GetCaps(data, &mut caps) == HIDP_STATUS_SUCCESS;
        HidD_FreePreparsedData(data);
        (ok && matches!(caps.UsagePage, 0xff00 | 0xff60)).then_some(Info { path, product: a.ProductID, input: caps.InputReportByteLength as usize, output: caps.OutputReportByteLength as usize })
    }
}
/// A stand-in for the keyboard on a named pipe, for the tests.
pub fn simulated(path: &str) -> Info { Info { path: path.into(), product: 0, input: FRAME + 1, output: FRAME + 1 } }

pub struct Device { h: Owned, read: Box<OVERLAPPED>, write: Box<OVERLAPPED>, inbox: Box<[u8]>, outbox: Vec<u8>, _events: [Owned; 2], pending: bool, closed: bool }
const GONE: &str = "The keyboard was disconnected";
impl Device {
    pub fn open(info: &Info) -> Res<Device> {
        unsafe {
            let h = CreateFileW(&HSTRING::from(&info.path), GENERIC_READ.0 | GENERIC_WRITE.0, FILE_SHARE_READ | FILE_SHARE_WRITE, None, OPEN_EXISTING, FILE_FLAG_OVERLAPPED, None)
                .map_err(|e| format!("The keyboard could not be opened. Is its maker's own software running? ({})", e.message()))?;
            let event = || Owned(CreateEventW(None, true, false, PCWSTR::null()).expect("event"));
            let events = [event(), event()];
            let over = |e: &Owned| Box::new(OVERLAPPED { hEvent: e.0, ..Default::default() });
            Ok(Device {
                h: Owned(h), read: over(&events[0]), write: over(&events[1]), _events: events, inbox: vec![0; info.input.max(FRAME + 1)].into(),
                outbox: vec![0; info.output.max(FRAME + 1)], pending: false, closed: false,
            })
        }
    }
    fn lost<T>(&mut self) -> Res<T> { self.closed = true; Err(GONE.into()) }
}
impl Pipe for Device {
    fn closed(&self) -> bool { self.closed }
    fn send(&mut self, p: &Packet) -> Res<()> {
        self.outbox[0] = REPORT_ID;
        self.outbox[1..=FRAME].copy_from_slice(p);
        unsafe {
            if let Err(e) = WriteFile(self.h.0, Some(&self.outbox), None, Some(&mut *self.write)) { if e.code() != ERROR_IO_PENDING.to_hresult() { return self.lost(); } }
            if WaitForSingleObject(self.write.hEvent, 1000) != WAIT_OBJECT_0 { let _ = CancelIoEx(self.h.0, Some(&*self.write)); }
            let mut n = 0;
            if let Err(e) = GetOverlappedResult(self.h.0, &*self.write, &mut n, true) {
                return if e.code() == ERROR_OPERATION_ABORTED.to_hresult() { Err("The keyboard is busy and did not take the data".into()) } else { self.lost() };
            }
        }
        Ok(())
    }
    fn recv(&mut self, wait: Duration) -> Res<Option<Packet>> {
        unsafe {
            if !self.pending {
                if let Err(e) = ReadFile(self.h.0, Some(&mut self.inbox), None, Some(&mut *self.read)) { if e.code() != ERROR_IO_PENDING.to_hresult() { return self.lost(); } }
                self.pending = true;
            }
            // Round up, so a wait below one millisecond does not turn into a busy loop.
            if WaitForSingleObject(self.read.hEvent, wait.as_micros().div_ceil(1000) as u32) != WAIT_OBJECT_0 { return Ok(None); }
            self.pending = false;
            let mut n = 0;
            if GetOverlappedResult(self.h.0, &*self.read, &mut n, false).is_err() { return self.lost(); }
            let b = &self.inbox[..n as usize];
            let b = if b.len() > FRAME && b[0] == REPORT_ID { &b[1..] } else { b };
            // Reports of another kind or length are not for us.
            Ok(Some(b.get(..FRAME).and_then(|b| b.try_into().ok()).unwrap_or([0; FRAME])))
        }
    }
}
impl Drop for Device {
    fn drop(&mut self) {
        // The buffers must outlive a read that Windows still has in hand.
        if self.pending { unsafe { let _ = CancelIoEx(self.h.0, Some(&*self.read)); let mut n = 0; let _ = GetOverlappedResult(self.h.0, &*self.read, &mut n, true); } }
    }
}

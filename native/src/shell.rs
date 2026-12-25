//! One window with a frame of our own, showing one built-in page in Windows' own browser control.
//! The page gets no network, no other pages, and nothing of the browser's own interface.
use crate::win::Owned;
use std::cell::{Cell, RefCell};
use std::path::PathBuf;
use webview2_com::Microsoft::Web::WebView2::Win32::*;
use webview2_com::*;
use windows::core::{s, w, Interface, HRESULT, HSTRING, PCWSTR, PWSTR};
use windows::Win32::Foundation::*;
use windows::Win32::Graphics::Dwm::*;
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED};
use windows::Win32::System::LibraryLoader::*;
use windows::Win32::System::Threading::{CreateMutexW, OpenMutexW, SYNCHRONIZATION_ACCESS_RIGHTS};
use windows::Win32::UI::HiDpi::*;
use windows::Win32::UI::Input::KeyboardAndMouse::SetFocus;
use windows::Win32::UI::Shell::*;
use windows::Win32::UI::WindowsAndMessaging::*;

const HOST: &str = "https://mewtility.localhost/";
/// The dark of the title bar and rail, and the thin line around the window (0x00BBGGRR).
const FRAME: COLORREF = COLORREF(0x0013_1211);
const LINE: COLORREF = COLORREF(0x0041_3d39);
const WM_POST: u32 = WM_APP + 1;
const WM_BYE: u32 = WM_APP + 2;
/// Browser services this page has no use for. Each one left on costs memory or network traffic.
const ARGS: &str = "--enable-features=NetworkServiceInProcess2 --disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,OptimizationHints,Translate,MediaRouter,AutofillServerCommunication,SpareRendererForSitePerProcess \
    --disable-background-networking --disable-component-update --disable-domain-reliability --disable-sync --no-first-run --renderer-process-limit=1";

/// Without the graphics card the window needs about 75 MB less, and a page this simple draws no slower.
/// Then nothing is left for a separate graphics process to do, and running it inside the browser's own saves
/// another 10 MB. Lite mode runs the page's code without optimising it, which saves 4 to 8 MB. The page
/// can clear up after itself with `gc` (see `clearUp` in web/store.js).
const SMALL: &str = " --disable-gpu --in-process-gpu --js-flags=\"--lite-mode --expose-gc\"";
const TIMER_CLOSE: usize = 1;
const TIMER_SUSPEND: usize = 2;
const TIMER_REST: usize = 3;
const TIMER_TIDY: usize = 4;
const TIMER_TIDIED: usize = 5;

pub struct Spec {
    pub title: &'static str, pub class: &'static str, pub page: &'static [u8], pub query: String,
    pub size: (i32, i32), pub min: (i32, i32), pub resizable: bool,
    /// The browser control's own files.
    pub data: PathBuf,
    /// Where to remember the window's place, if anywhere.
    pub place: Option<PathBuf>, pub dev: bool,
    /// Draw with the graphics card. Worth its memory only for large moving pictures.
    pub gpu: bool,
    /// Milliseconds after which a minimised window lets go of its page, if the page agrees. The page
    /// is opened again when the window comes back.
    pub rest: Option<u32>,
}
#[derive(Clone, Copy)]
pub struct Handle(isize);
impl Handle {
    fn hwnd(&self) -> HWND { HWND(self.0 as *mut _) }
    /// Sends JSON to the page. Works from any thread.
    pub fn post(&self, json: String) {
        let p = Box::into_raw(Box::new(json));
        unsafe { if PostMessageW(self.hwnd(), WM_POST, WPARAM(0), LPARAM(p as isize)).is_err() { drop(Box::from_raw(p)); } }
    }
    pub fn close(&self) { unsafe { let _ = PostMessageW(self.hwnd(), WM_BYE, WPARAM(0), LPARAM(0)); } }
}
type OnMessage = Box<dyn FnMut(Handle, &str)>;
struct Shell {
    spec: Spec, controller: RefCell<Option<ICoreWebView2Controller>>, web: RefCell<Option<ICoreWebView2>>, on_message: RefCell<OnMessage>, create: CreateEnvironment, brush: HBRUSH,
    /// Messages for a suspended page.
    waiting: RefCell<Vec<String>>,
    minimised: Cell<bool>, asleep: Cell<bool>, may_rest: Cell<bool>, opening: Cell<bool>, closing: Cell<bool>,
}

/// Brings an already open window forward. True if there was one.
pub fn activate(class: &str) -> bool {
    unsafe {
        let Ok(h) = FindWindowW(&HSTRING::from(class), None) else { return false };
        if IsIconic(h).as_bool() { let _ = ShowWindow(h, SW_RESTORE); }
        let _ = SetForegroundWindow(h);
        true
    }
}
/// True for the first program that asks for this name. The name is held until the program ends.
pub fn only_one(name: &str) -> bool {
    let name = HSTRING::from(format!(r"Local\{name}"));
    unsafe {
        if let Ok(h) = OpenMutexW(SYNCHRONIZATION_ACCESS_RIGHTS(0x0010_0000), false, &name) { drop(Owned(h)); return false; }
        CreateMutexW(None, true, &name).map(std::mem::forget).is_ok()
    }
}
/// Lets the user pick a folder. Blocks, so call it away from the window's own thread.
pub fn pick_folder(owner: Handle, title: &str, start: &std::path::Path) -> Option<PathBuf> {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let d: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER).ok()?;
        d.SetOptions(FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST).ok()?;
        let _ = d.SetTitle(&HSTRING::from(title));
        let near = start.ancestors().find(|p| p.is_dir())?;
        if let Ok(i) = SHCreateItemFromParsingName::<_, _, IShellItem>(&HSTRING::from(near.as_os_str()), None) { let _ = d.SetFolder(&i); }
        d.Show(owner.hwnd()).ok()?;
        let p = d.GetResult().ok()?.GetDisplayName(SIGDN_FILESYSPATH).ok()?;
        let s = p.to_string().ok();
        CoTaskMemFree(Some(p.0.cast()));
        s.map(PathBuf::from)
    }
}
/// Deletes the browser control's files once its window has closed. For programs that run only once.
pub fn forget(dir: &std::path::Path) {
    unsafe { if let Ok(m) = GetModuleHandleW(w!("WebView2Loader.dll")) { let _ = FreeLibrary(m); } }
    for _ in 0..40 { if std::fs::remove_dir_all(dir).is_ok() || !dir.exists() { return; } std::thread::sleep(std::time::Duration::from_millis(100)); }
}
pub fn alert(title: &str, text: &str) { unsafe { MessageBoxW(None, &HSTRING::from(text), &HSTRING::from(title), MB_ICONWARNING); } }
pub fn open_link(url: &str) { if url.starts_with("https://") { unsafe { ShellExecuteW(None, w!("open"), &HSTRING::from(url), None, None, SW_SHOWNORMAL); } } }
fn missing_browser() {
    let text = "mewtility draws its window with Microsoft Edge WebView2. It is part of Windows 11 but was not found on this PC.\n\nOpen Microsoft's download page?";
    unsafe { if MessageBoxW(None, &HSTRING::from(text), w!("mewtility"), MB_ICONWARNING | MB_YESNO) == IDYES { open_link("https://developer.microsoft.com/microsoft-edge/webview2/consumer/"); } }
}

type CreateEnvironment = unsafe extern "system" fn(PCWSTR, PCWSTR, *mut core::ffi::c_void, *mut core::ffi::c_void) -> HRESULT;
/// Microsoft's small loader library travels inside the program and is only loaded when a window opens.
fn loader(dir: &std::path::Path) -> Option<CreateEnvironment> {
    const DLL: &[u8] = include_bytes!("../assets/WebView2Loader.dll");
    let file = dir.join("WebView2Loader.dll");
    let _ = std::fs::create_dir_all(dir);
    if std::fs::read(&file).ok().as_deref() != Some(DLL) { std::fs::write(&file, DLL).ok()?; }
    unsafe {
        let lib = LoadLibraryExW(&HSTRING::from(file.as_os_str()), None, LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32).ok()?;
        GetProcAddress(lib, s!("CreateCoreWebView2EnvironmentWithOptions")).map(|f| std::mem::transmute::<_, CreateEnvironment>(f))
    }
}
fn text(f: impl FnOnce(*mut PWSTR) -> windows::core::Result<()>) -> String {
    let mut p = PWSTR::null();
    if f(&mut p).is_err() || p.is_null() { return String::new(); }
    unsafe { let s = p.to_string().unwrap_or_default(); CoTaskMemFree(Some(p.0.cast())); s }
}

/// Opens the window and runs until it is closed.
pub fn run(spec: Spec, on_message: impl FnMut(Handle, &str) + 'static) {
    unsafe {
        let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let Some(create) = loader(&spec.data) else { return missing_browser() };
        let module = GetModuleHandleW(None).unwrap_or_default();
        let class = HSTRING::from(spec.class);
        let icon = |s| LoadImageW(module, PCWSTR(1 as _), IMAGE_ICON, GetSystemMetrics(s), GetSystemMetrics(s), LR_SHARED).map(|h| HICON(h.0)).unwrap_or_default();
        let brush = CreateSolidBrush(FRAME);
        RegisterClassExW(&WNDCLASSEXW {
            cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32, lpfnWndProc: Some(wndproc), hInstance: module.into(), lpszClassName: PCWSTR(class.as_ptr()),
            hCursor: LoadCursorW(None, IDC_ARROW).unwrap_or_default(), hbrBackground: brush, hIcon: icon(SM_CXICON), hIconSm: icon(SM_CXSMICON), ..Default::default()
        });
        let title = HSTRING::from(spec.title);
        let shell: &'static Shell = Box::leak(Box::new(Shell {
            spec, controller: RefCell::default(), web: RefCell::default(), on_message: RefCell::new(Box::new(on_message)), create, brush, waiting: RefCell::default(),
            minimised: Cell::default(), asleep: Cell::default(), may_rest: Cell::default(), opening: Cell::default(), closing: Cell::default(),
        }));
        let style = if shell.spec.resizable { WS_OVERLAPPEDWINDOW } else { WS_OVERLAPPEDWINDOW & !WS_MAXIMIZEBOX };
        let Ok(hwnd) = CreateWindowExW(WINDOW_EX_STYLE(0), &class, &title, style, CW_USEDEFAULT, CW_USEDEFAULT, 800, 600, None, None, module, Some((&raw const *shell).cast())) else { return };
        let (on, line, frame, round) = (BOOL(1), LINE, FRAME, DWMWCP_ROUND);
        let set = |a, v: *const core::ffi::c_void| { let _ = DwmSetWindowAttribute(hwnd, a, v, 4); };
        set(DWMWA_USE_IMMERSIVE_DARK_MODE, (&raw const on).cast());
        set(DWMWA_BORDER_COLOR, (&raw const line).cast());
        set(DWMWA_CAPTION_COLOR, (&raw const frame).cast());
        set(DWMWA_WINDOW_CORNER_PREFERENCE, (&raw const round).cast());
        place(hwnd, &shell.spec);

        if !shell.open(hwnd) { return; }
        let mut m = MSG::default();
        while GetMessageW(&mut m, None, 0, 0).as_bool() { let _ = TranslateMessage(&m); DispatchMessageW(&m); }
    }
}

impl Shell {
    fn web(&self) -> Option<ICoreWebView2> { self.web.borrow().clone() }
    fn controller(&self) -> Option<ICoreWebView2Controller> { self.controller.borrow().clone() }
    /// Starts the browser control. The page appears once it is ready. False if this PC has none.
    unsafe fn open(&'static self, hwnd: HWND) -> bool {
        let options: ICoreWebView2EnvironmentOptions = {
            let o = CoreWebView2EnvironmentOptions::default();
            o.set_additional_browser_arguments(format!("{ARGS}{}", if self.spec.gpu { "" } else { SMALL }));
            o.set_enable_tracking_prevention(false);
            o.into()
        };
        let done = CreateCoreWebView2EnvironmentCompletedHandler::create(Box::new(move |_, env| {
            let Some(env) = env else { missing_browser(); let _ = DestroyWindow(hwnd); return Ok(()) };
            let e = env.clone();
            env.CreateCoreWebView2Controller(hwnd, &CreateCoreWebView2ControllerCompletedHandler::create(Box::new(move |hr, c| {
                self.opening.set(false);
                if c.is_none_or(|c| self.start(hwnd, &e, c).is_err()) { alert("mewtility", &format!("The window could not be drawn ({}).", hr.err().map_or(String::new(), |e| e.message()))); let _ = DestroyWindow(hwnd); }
                Ok(())
            })))
        }));
        let data = HSTRING::from(self.spec.data.as_os_str());
        self.opening.set(true);
        let ok = (self.create)(PCWSTR::null(), PCWSTR(data.as_ptr()), options.as_raw(), done.as_raw()).is_ok();
        if !ok { missing_browser(); }
        ok
    }
    unsafe fn start(&'static self, hwnd: HWND, env: &ICoreWebView2Environment, c: ICoreWebView2Controller) -> windows::core::Result<()> {
        let web = c.CoreWebView2()?;
        let mut token = Default::default();
        if let Ok(c) = c.cast::<ICoreWebView2Controller2>() { c.SetDefaultBackgroundColor(COREWEBVIEW2_COLOR { A: 255, R: 0x11, G: 0x12, B: 0x13 })?; }
        let s = web.Settings()?;
        let dev = self.spec.dev;
        s.SetAreDevToolsEnabled(dev)?;
        s.SetAreDefaultContextMenusEnabled(dev)?;
        s.SetIsStatusBarEnabled(false)?;
        s.SetIsZoomControlEnabled(false)?;
        s.SetAreHostObjectsAllowed(false)?;
        if let Ok(s) = s.cast::<ICoreWebView2Settings3>() { s.SetAreBrowserAcceleratorKeysEnabled(dev)?; }
        if let Ok(s) = s.cast::<ICoreWebView2Settings4>() { s.SetIsGeneralAutofillEnabled(false)?; s.SetIsPasswordAutosaveEnabled(false)?; }
        if let Ok(s) = s.cast::<ICoreWebView2Settings6>() { s.SetIsSwipeNavigationEnabled(false)?; }
        if let Ok(s) = s.cast::<ICoreWebView2Settings8>() { s.SetIsReputationCheckingRequired(false)?; }
        // Lets the page mark its title bar as the place to drag the window by.
        if let Ok(s) = s.cast::<ICoreWebView2Settings9>() { s.SetIsNonClientRegionSupportEnabled(true)?; }

        web.AddWebResourceRequestedFilter(w!("*"), COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL)?;
        let env = env.clone();
        web.add_WebResourceRequested(&WebResourceRequestedEventHandler::create(Box::new(move |_, a| {
            let Some(a) = a else { return Ok(()) };
            let url = text(|p| a.Request()?.Uri(p));
            let path = url.strip_prefix(HOST).map(|u| u.split('?').next().unwrap_or(""));
            if url.starts_with("data:") || url.starts_with("blob:") { return Ok(()); }
            a.SetResponse(&if path == Some("") {
                env.CreateWebResourceResponse(SHCreateMemStream(Some(self.spec.page)).as_ref(), 200, w!("OK"), w!("Content-Type: text/html; charset=utf-8\r\nCache-Control: no-store"))?
            } else { env.CreateWebResourceResponse(None, 404, w!("Not found"), w!(""))? })
        })), &mut token)?;
        web.add_NavigationStarting(&NavigationStartingEventHandler::create(Box::new(move |_, a| {
            if let Some(a) = a { if !text(|p| a.Uri(p)).starts_with(HOST) { a.SetCancel(true)?; } }
            Ok(())
        })), &mut token)?;
        web.add_NewWindowRequested(&NewWindowRequestedEventHandler::create(Box::new(move |_, a| {
            if let Some(a) = a { a.SetHandled(true)?; open_link(&text(|p| a.Uri(p))); }
            Ok(())
        })), &mut token)?;
        web.add_ProcessFailed(&ProcessFailedEventHandler::create(Box::new(move |web, a| {
            let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
            if let Some(a) = a { a.ProcessFailedKind(&mut kind)?; }
            if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED { alert("mewtility", "Windows closed the part that draws this window. Open mewtility again."); let _ = DestroyWindow(hwnd); }
            else if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED { if let Some(w) = web { w.Reload()?; } }
            Ok(())
        })), &mut token)?;
        web.add_WebMessageReceived(&WebMessageReceivedEventHandler::create(Box::new(move |_, a| {
            let Some(a) = a else { return Ok(()) };
            match text(|p| a.TryGetWebMessageAsString(p)).as_str() {
                "min" => { let _ = ShowWindow(hwnd, SW_MINIMIZE); }
                "max" => { let _ = PostMessageW(hwnd, WM_SYSCOMMAND, WPARAM(if IsZoomed(hwnd).as_bool() { SC_RESTORE } else { SC_MAXIMIZE } as usize), LPARAM(0)); }
                "close" => { let _ = PostMessageW(hwnd, WM_CLOSE, WPARAM(0), LPARAM(0)); }
                "rest" => self.may_rest.set(self.minimised.get()),
                "bye" => { let _ = PostMessageW(hwnd, WM_BYE, WPARAM(0), LPARAM(0)); }
                m => if let Ok(mut f) = self.on_message.try_borrow_mut() { f(Handle(hwnd.0 as isize), m) },
            }
            Ok(())
        })), &mut token)?;
        *self.controller.borrow_mut() = Some(c);
        *self.web.borrow_mut() = Some(web.clone());
        self.minimised.set(false);
        self.fit(hwnd);
        web.Navigate(&HSTRING::from(format!("{HOST}{}", self.spec.query)))?;
        self.focus();
        SetTimer(hwnd, TIMER_TIDY, 5000, None);
        Ok(())
    }
    unsafe fn focus(&self) { if let Some(c) = self.controller() { let _ = c.MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC); } }
    /// The strip above the page belongs to the window, so its top edge can still be dragged to resize.
    unsafe fn strip(&self, hwnd: HWND) -> i32 { if self.spec.resizable && !IsZoomed(hwnd).as_bool() { GetDpiForWindow(hwnd) as i32 * 4 / 96 } else { 0 } }
    unsafe fn fit(&'static self, hwnd: HWND) {
        let small = IsIconic(hwnd).as_bool();
        if small != self.minimised.replace(small) { if small { self.hide(hwnd) } else { self.show(hwnd) } }
        let Some(c) = self.controller() else { return };
        if small { return; }
        let mut r = RECT::default();
        let _ = GetClientRect(hwnd, &mut r);
        r.top += self.strip(hwnd);
        let _ = c.SetBounds(r);
        self.tell(&format!("{{\"window\":{{\"max\":{}}}}}", IsZoomed(hwnd).as_bool()));
    }
    /// Hands memory the page is not using right now back to Windows: about half of what the window occupies.
    /// The browser still has it reserved, and gets each part back when it needs it.
    unsafe fn tidy(&self, hwnd: HWND) {
        self.want_memory(COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW);
        SetTimer(hwnd, TIMER_TIDIED, 1000, None);
    }
    unsafe fn want_memory(&self, level: COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL) { if let Some(Ok(w)) = self.web().map(|w| w.cast::<ICoreWebView2_19>()) { let _ = w.SetMemoryUsageTargetLevel(level); } }
    /// Minimised: the page saves what it has, is suspended, and after a while closed to free its memory.
    unsafe fn hide(&self, hwnd: HWND) {
        let Some(c) = self.controller() else { return };
        self.tell("{\"resting\":true}");
        let _ = c.SetIsVisible(false);
        self.want_memory(COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW);
        SetTimer(hwnd, TIMER_SUSPEND, 800, None);
        if let Some(ms) = self.spec.rest { SetTimer(hwnd, TIMER_REST, ms, None); }
    }
    unsafe fn suspend(&self) {
        let Some(Ok(w)) = self.web().map(|w| w.cast::<ICoreWebView2_3>()) else { return };
        self.asleep.set(true);
        let _ = w.TrySuspend(&TrySuspendCompletedHandler::create(Box::new(|_, _| Ok(()))));
    }
    unsafe fn wake(&self) {
        if !self.asleep.replace(false) { return; }
        if let Some(Ok(w)) = self.web().map(|w| w.cast::<ICoreWebView2_3>()) { let _ = w.Resume(); }
        for m in self.waiting.take() { self.tell(&m); }
    }
    /// Ends the browser control and all its processes. `show` opens it again.
    unsafe fn rest(&self) {
        if self.closing.get() || !self.may_rest.get() { return; }
        self.web.take();
        if let Some(c) = self.controller.take() { let _ = c.Close(); }
        self.asleep.set(false);
        self.waiting.take();
    }
    unsafe fn show(&'static self, hwnd: HWND) {
        for t in [TIMER_SUSPEND, TIMER_REST, TIMER_TIDY] { let _ = KillTimer(hwnd, t); }
        self.may_rest.set(false);
        let Some(c) = self.controller() else { if !self.opening.get() && !self.closing.get() { self.open(hwnd); } return };
        let _ = c.SetIsVisible(true);
        self.want_memory(COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL);
        self.wake();
    }
    unsafe fn tell(&self, json: &str) {
        // A suspended page would be woken up by every message, so they wait until it is on screen again.
        // Only the newest state of the keyboard is worth keeping.
        if self.asleep.get() {
            const STATUS: &str = "{\"status\"";
            let mut w = self.waiting.borrow_mut();
            if json.starts_with(STATUS) { w.retain(|m| !m.starts_with(STATUS)); }
            w.push(json.into());
            return;
        }
        if let Some(w) = self.web() { let _ = w.PostWebMessageAsJson(&HSTRING::from(json)); }
    }
}
unsafe fn scale(hwnd: HWND, v: i32) -> i32 { v * GetDpiForWindow(hwnd) as i32 / 96 }
unsafe fn work_area(hwnd: HWND) -> RECT {
    let mut i = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
    let _ = GetMonitorInfoW(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST), &mut i);
    i.rcWork
}
/// Puts the window back where it was, or in the middle of the screen.
unsafe fn place(hwnd: HWND, spec: &Spec) {
    let saved = spec.place.as_ref().and_then(|p| std::fs::read_to_string(p).ok()).map(|t| t.split(' ').filter_map(|n| n.trim().parse::<i32>().ok()).collect::<Vec<_>>());
    if let Some([l, t, r, b, max]) = saved.as_deref() {
        let rc = RECT { left: *l, top: *t, right: *r, bottom: *b };
        if r - l > 200 && b - t > 200 && !MonitorFromRect(&rc, MONITOR_DEFAULTTONULL).is_invalid() {
            let _ = SetWindowPlacement(hwnd, &WINDOWPLACEMENT { length: std::mem::size_of::<WINDOWPLACEMENT>() as u32, showCmd: if *max == 1 { SW_SHOWMAXIMIZED.0 } else { SW_SHOWNORMAL.0 } as u32, rcNormalPosition: rc, ..Default::default() });
            return;
        }
    }
    let a = work_area(hwnd);
    let (w, h) = (scale(hwnd, spec.size.0).min(a.right - a.left), scale(hwnd, spec.size.1).min(a.bottom - a.top));
    let _ = SetWindowPos(hwnd, None, (a.left + a.right - w) / 2, (a.top + a.bottom - h) / 2, w, h, SWP_NOZORDER | SWP_FRAMECHANGED);
    let _ = ShowWindow(hwnd, SW_SHOWNORMAL);
}
unsafe fn remember(hwnd: HWND, spec: &Spec) {
    let Some(file) = &spec.place else { return };
    let mut p = WINDOWPLACEMENT { length: std::mem::size_of::<WINDOWPLACEMENT>() as u32, ..Default::default() };
    if GetWindowPlacement(hwnd, &mut p).is_ok() {
        let r = p.rcNormalPosition;
        let max = p.showCmd == SW_SHOWMAXIMIZED.0 as u32 || p.flags.contains(WPF_RESTORETOMAXIMIZED);
        let _ = std::fs::write(file, format!("{} {} {} {} {}", r.left, r.top, r.right, r.bottom, max as i32));
    }
}

unsafe extern "system" fn wndproc(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    if msg == WM_NCCREATE { SetWindowLongPtrW(hwnd, GWLP_USERDATA, (*(l.0 as *const CREATESTRUCTW)).lpCreateParams as isize); }
    let Some(shell) = (GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *const Shell).as_ref::<'static>() else { return DefWindowProcW(hwnd, msg, w, l) };
    match msg {
        WM_NCCALCSIZE if w.0 != 0 => {
            // Keep the sides and bottom that Windows gives a window, and take the title bar's room for the page.
            let rc = &mut (*(l.0 as *mut NCCALCSIZE_PARAMS)).rgrc[0];
            let top = rc.top;
            let r = DefWindowProcW(hwnd, msg, w, l);
            rc.top = top;
            if IsZoomed(hwnd).as_bool() {
                let dpi = GetDpiForWindow(hwnd);
                rc.top += GetSystemMetricsForDpi(SM_CYSIZEFRAME, dpi) + GetSystemMetricsForDpi(SM_CXPADDEDBORDER, dpi);
                // Leave a line free for a taskbar that hides itself, or it could not be called back.
                let mut bar = APPBARDATA { cbSize: std::mem::size_of::<APPBARDATA>() as u32, ..Default::default() };
                if SHAppBarMessage(ABM_GETSTATE, &mut bar) as u32 & ABS_AUTOHIDE != 0 { rc.bottom -= 2; }
            }
            r
        }
        WM_NCHITTEST => {
            let r = DefWindowProcW(hwnd, msg, w, l);
            if !shell.spec.resizable { return if matches!(r.0 as u32, HTLEFT..=HTBOTTOMRIGHT) { LRESULT(HTBORDER as isize) } else { r }; }
            if r.0 != HTCLIENT as isize { return r; }
            let mut p = POINT { x: l.0 as i16 as i32, y: (l.0 >> 16) as i16 as i32 };
            let _ = ScreenToClient(hwnd, &mut p);
            if p.y >= shell.strip(hwnd) { return r; }
            let mut c = RECT::default();
            let _ = GetClientRect(hwnd, &mut c);
            let corner = scale(hwnd, 12);
            LRESULT(if p.x < corner { HTTOPLEFT } else if p.x > c.right - corner { HTTOPRIGHT } else { HTTOP } as isize)
        }
        WM_GETMINMAXINFO => {
            let m = &mut *(l.0 as *mut MINMAXINFO);
            let a = work_area(hwnd);
            m.ptMinTrackSize = POINT { x: scale(hwnd, shell.spec.min.0).min(a.right - a.left), y: scale(hwnd, shell.spec.min.1).min(a.bottom - a.top) };
            LRESULT(0)
        }
        WM_SIZE => { shell.fit(hwnd); LRESULT(0) }
        WM_MOVE => { if let Some(c) = shell.controller() { let _ = c.NotifyParentWindowPositionChanged(); } LRESULT(0) }
        WM_DPICHANGED => {
            let r = &*(l.0 as *const RECT);
            let _ = SetWindowPos(hwnd, None, r.left, r.top, r.right - r.left, r.bottom - r.top, SWP_NOZORDER | SWP_NOACTIVATE);
            LRESULT(0)
        }
        WM_SETFOCUS => { shell.focus(); LRESULT(0) }
        WM_ACTIVATE => {
            if !IsIconic(hwnd).as_bool() { if w.0 & 0xffff != 0 { let _ = SetFocus(hwnd); } else { shell.tidy(hwnd); } }
            LRESULT(0)
        }
        WM_CLOSE => {
            // Hide at once, let the page save its last edits, then go. A page that hangs gets a second and a half.
            if !shell.closing.replace(true) {
                remember(hwnd, &shell.spec);
                let _ = ShowWindow(hwnd, SW_HIDE);
                shell.wake();
                shell.tell("{\"closing\":true}");
                SetTimer(hwnd, TIMER_CLOSE, if shell.web().is_some() { 1500 } else { 1 }, None);
            }
            LRESULT(0)
        }
        WM_TIMER if w.0 == TIMER_SUSPEND || w.0 == TIMER_REST => {
            let _ = KillTimer(hwnd, w.0);
            if shell.minimised.get() { if w.0 == TIMER_REST { shell.rest() } else { shell.suspend() } }
            LRESULT(0)
        }
        WM_TIMER if w.0 == TIMER_TIDY || w.0 == TIMER_TIDIED => {
            let _ = KillTimer(hwnd, w.0);
            if !shell.minimised.get() { if w.0 == TIMER_TIDY { shell.tidy(hwnd) } else { shell.want_memory(COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL) } }
            LRESULT(0)
        }
        WM_ENDSESSION | WM_BYE | WM_TIMER => { let _ = DestroyWindow(hwnd); LRESULT(0) }
        WM_DESTROY => {
            if let Some(c) = shell.controller.take() { let _ = c.Close(); }
            let _ = DeleteObject(shell.brush);
            PostQuitMessage(0);
            LRESULT(0)
        }
        WM_POST => { shell.tell(&Box::from_raw(l.0 as *mut String)); LRESULT(0) }
        _ => DefWindowProcW(hwnd, msg, w, l),
    }
}

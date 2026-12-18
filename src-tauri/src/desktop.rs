use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::Duration,
};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, WebviewWindow,
};
use windows_sys::Win32::UI::WindowsAndMessaging::*;
use winreg::{enums::HKEY_CURRENT_USER, RegKey};

#[derive(Default, Clone, Copy, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
#[repr(u32)]
pub enum CloseAction {
    #[default]
    Ask = 0,
    Tray = 1,
    Exit = 2,
}
impl CloseAction {
    fn from_setting(value: u32) -> Self {
        match value {
            1 => Self::Tray,
            2 => Self::Exit,
            _ => Self::Ask,
        }
    }
}
#[derive(Default, Clone, Copy, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Prefs {
    pub tray: bool,
    close_action: CloseAction,
    login: bool,
    startup: Startup,
}
impl Prefs {
    fn persistent(self) -> bool {
        self.tray || self.close_action == CloseAction::Tray
    }
}
const KEY: &str = r"Software\KeyPulse\Desktop";
const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
const STARTUP: &str = "KeyPulseDesktop";
#[derive(Default, Clone, Copy, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Startup {
    #[default]
    Off,
    Window,
    Tray,
    Other,
}
fn startup_mode(command: &str, path: &str) -> Startup {
    if command.is_empty() {
        return Startup::Off;
    }
    if command.eq_ignore_ascii_case(&format!("\"{path}\"")) {
        return Startup::Window;
    }
    if command.eq_ignore_ascii_case(&format!("\"{path}\" --tray")) {
        return Startup::Tray;
    }
    Startup::Other
}
fn read_startup() -> Startup {
    let command = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey(RUN)
        .and_then(|key| key.get_value::<String, _>(STARTUP));
    match (command, std::env::current_exe()) {
        (Ok(command), Ok(exe)) => startup_mode(&command, &exe.to_string_lossy()),
        (Err(err), _) if err.kind() == std::io::ErrorKind::NotFound => Startup::Off,
        _ => Startup::Other,
    }
}
#[tauri::command]
pub fn set_startup(app: AppHandle, mode: Startup, expected: Startup) -> Result<Prefs, String> {
    let d = state(&app);
    let mut p = d.settings.lock().unwrap();
    if mode == Startup::Other || (expected == Startup::Other && mode == Startup::Off) {
        return Err("请在原版本中关闭登录启动".into());
    }
    if !cfg!(any(feature = "smoke", feature = "probe")) {
        if read_startup() != expected {
            return Err("启动项已变化，请重新读取".into());
        }
        let (key, _) = RegKey::predef(HKEY_CURRENT_USER)
            .create_subkey(RUN)
            .map_err(|_| "无法打开启动项")?;
        if mode == Startup::Off {
            if expected != Startup::Off {
                key.delete_value(STARTUP).map_err(|_| "无法关闭登录启动")?;
            }
        } else {
            let path = std::env::current_exe().map_err(|_| "无法读取程序位置")?;
            let suffix = if mode == Startup::Tray { " --tray" } else { "" };
            let command = format!("\"{}\"{suffix}", path.display());
            if command.encode_utf16().count() >= 260 {
                return Err("程序路径过长，请移到较短的目录".into());
            }
            key.set_value(STARTUP, &command)
                .map_err(|_| "无法保存登录启动项")?;
        }
        if read_startup() != mode {
            return Err("启动项未生效，请重新读取".into());
        }
    }
    p.startup = mode;
    p.login = matches!(mode, Startup::Window | Startup::Tray);
    Ok(*p)
}

fn load() -> Prefs {
    if cfg!(any(feature = "smoke", feature = "probe")) {
        return Prefs::default();
    }
    let hk = RegKey::predef(HKEY_CURRENT_USER);
    let read = |name: &str| {
        hk.open_subkey(KEY)
            .and_then(|k| k.get_value::<u32, _>(name))
            .unwrap_or(0)
    };
    let startup = read_startup();
    Prefs {
        tray: read("tray") == 1,
        close_action: CloseAction::from_setting(read("closeAction")),
        login: matches!(startup, Startup::Window | Startup::Tray),
        startup,
    }
}
fn save(key: &str, value: u32) -> std::io::Result<()> {
    if cfg!(any(feature = "smoke", feature = "probe")) {
        return Ok(());
    }
    let hk = RegKey::predef(HKEY_CURRENT_USER);
    hk.create_subkey(KEY)?.0.set_value(key, &value)?;
    Ok(())
}
// The instance callback can run while WebView2 is still being created. Preserve
// one user activation until initialization (including --tray) has completed.
#[derive(Default)]
enum Activation {
    #[default]
    Starting,
    Pending,
    Ready,
}
impl Activation {
    fn request(&mut self) -> bool {
        if matches!(self, Self::Ready) {
            return true;
        }
        *self = Self::Pending;
        false
    }
    fn ready(&mut self) -> bool {
        matches!(std::mem::replace(self, Self::Ready), Self::Pending)
    }
}
#[derive(Default)]
pub struct Desktop {
    activation: Mutex<Activation>,
    settings: Mutex<Prefs>,
    close_ready: AtomicBool,
    busy: AtomicBool,
    playing: AtomicBool,
    keys: AtomicBool,
    macros: AtomicBool,
    pub locked: AtomicBool,
    pub sleeping: AtomicBool,
    monitor: Mutex<Option<std::sync::mpsc::Sender<()>>>,
    stop_item: Mutex<Option<MenuItem<tauri::Wry>>>,
}
fn state(app: &AppHandle) -> tauri::State<'_, Desktop> {
    app.state::<Desktop>()
}
impl Desktop {
    #[cfg(feature = "smoke")]
    pub fn monitoring(&self) -> bool {
        self.monitor.lock().unwrap().is_some()
    }
    pub fn paused(&self) -> bool {
        self.locked.load(Ordering::Acquire) || self.sleeping.load(Ordering::Acquire)
    }
    fn prefs(&self) -> Prefs {
        *self.settings.lock().unwrap()
    }
    pub(crate) fn dirty(&self) -> bool {
        self.keys.load(Ordering::Acquire) || self.macros.load(Ordering::Acquire)
    }
}
pub fn init(app: &AppHandle) {
    let p = load();
    *state(app).settings.lock().unwrap() = p;
    if p.persistent() {
        let _ = ensure_tray(app);
    }
}
pub fn reset(app: &AppHandle) {
    monitor(app.clone(), false);
    activity(app.clone(), false, false);
    let d = state(app);
    d.close_ready.store(false, Ordering::Release);
    d.keys.store(false, Ordering::Release);
    d.macros.store(false, Ordering::Release);
}
fn ensure_tray(app: &AppHandle) -> tauri::Result<()> {
    if app.tray_by_id("keypulse").is_some() {
        return Ok(());
    }
    let open = MenuItem::with_id(app, "open", "打开 KeyPulse", true, None::<&str>)?;
    let profiles = MenuItem::with_id(app, "profiles", "切换方案…", true, None::<&str>)?;
    let playing = state(app).playing.load(Ordering::Acquire);
    let stop = MenuItem::with_id(app, "stop", "停止动态灯效", playing, None::<&str>)?;
    let exit = MenuItem::with_id(app, "quit", "退出 KeyPulse", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &profiles, &stop, &exit])?;
    let icon = app.default_window_icon().expect("embedded icon").clone();
    TrayIconBuilder::with_id("keypulse")
        .icon(icon)
        .tooltip("KeyPulse · 键脉")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, e| {
            if matches!(
                e,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                }
            ) {
                restore(tray.app_handle())
            }
        })
        .on_menu_event(|app, e| match e.id.as_ref() {
            "open" => restore(app),
            "profiles" => {
                restore(app);
                let _ = app.emit_to("main", "kp-profiles-open", ());
            }
            "stop" => {
                let _ = app.emit_to("main", "kp-stop", ());
            }
            "quit" => request_exit(app, false),
            _ => {}
        })
        .build(app)?;
    *state(app).stop_item.lock().unwrap() = Some(stop);
    Ok(())
}
fn release(app: &AppHandle) {
    if !state(app).prefs().persistent()
        && app
            .get_webview_window("main")
            .is_some_and(|w| w.is_visible().unwrap_or(false))
    {
        app.remove_tray_by_id("keypulse");
        state(app).stop_item.lock().unwrap().take();
    }
}
fn activate(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        if !w.is_visible().unwrap_or(false)
            || w.is_minimized().unwrap_or(true)
            || !w.is_focused().unwrap_or(false)
        {
            #[cfg(any(feature = "smoke", feature = "probe"))]
            crate::smoke::ACTIVATIONS.fetch_add(1, Ordering::Relaxed);
            #[cfg(not(any(feature = "smoke", feature = "probe")))]
            restore(app);
        }
    }
}
pub fn relaunch(app: &AppHandle) {
    let requested = state(app).activation.lock().unwrap().request();
    if requested {
        activate(app);
    }
}
pub fn window_ready(app: &AppHandle) {
    let requested = state(app).activation.lock().unwrap().ready();
    if requested {
        activate(app);
    }
}
pub fn restore(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        release(app)
    }
}
#[tauri::command]
pub fn hide(app: AppHandle) -> bool {
    ensure_tray(&app).is_ok()
        && app
            .get_webview_window("main")
            .is_some_and(|w| w.hide().is_ok())
}
#[tauri::command]
pub fn prefs(app: AppHandle) -> Prefs {
    let d = state(&app);
    let mut p = d.settings.lock().unwrap();
    if !cfg!(any(feature = "smoke", feature = "probe")) {
        p.startup = read_startup();
        p.login = matches!(p.startup, Startup::Window | Startup::Tray);
    }
    *p
}
#[tauri::command]
pub fn preference(app: AppHandle, key: String, value: bool) -> Result<Prefs, String> {
    let d = state(&app);
    let mut p = d.prefs();
    match key.as_str() {
        "tray" => p.tray = value,

        "dark" => {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.set_theme(Some(if value {
                    tauri::Theme::Dark
                } else {
                    tauri::Theme::Light
                }));
            }
            return Ok(p);
        }
        _ => return Err("不支持的设置".into()),
    }
    store_prefs(&app, p, &key, value as u32)
}
#[tauri::command]
pub fn set_close_action(app: AppHandle, action: CloseAction) -> Result<Prefs, String> {
    let mut p = state(&app).prefs();
    p.close_action = action;
    store_prefs(&app, p, "closeAction", action as u32)
}
fn store_prefs(app: &AppHandle, p: Prefs, key: &str, value: u32) -> Result<Prefs, String> {
    if p.persistent() {
        ensure_tray(app).map_err(|_| "无法启用托盘")?;
    }
    let result = save(key, value);
    if result.is_ok() {
        *state(app).settings.lock().unwrap() = p;
    }
    release(app);
    result.map_err(|_| "无法保存设置")?;
    Ok(p)
}
#[tauri::command]
pub fn draft(app: AppHandle, key: String, changed: bool) {
    let d = state(&app);
    match key.as_str() {
        "keys" => &d.keys,
        "macro" => &d.macros,
        _ => return,
    }
    .store(changed, Ordering::Release)
}
#[tauri::command]
pub fn activity(app: AppHandle, playing: bool, busy: bool) {
    let d = state(&app);
    d.busy.store(busy, Ordering::Release);
    if playing && d.paused() {
        let _ = app.emit_to("main", "kp-stop", ());
        return;
    }
    if d.playing.swap(playing, Ordering::AcqRel) != playing {
        let item = d.stop_item.lock().unwrap().clone();
        if let Some(item) = item {
            let _ = item.set_enabled(playing);
        }
        if let Some(tray) = app.tray_by_id("keypulse") {
            let _ = tray.set_tooltip(Some(if playing {
                "KeyPulse · 动态灯效运行中"
            } else {
                "KeyPulse · 键脉"
            }));
        }
    }
}
fn dialog(w: &WebviewWindow, message: &str, confirm: bool) -> bool {
    let Ok(hwnd) = w.hwnd() else { return false };
    let text: Vec<_> = message.encode_utf16().chain([0]).collect();
    let flags = if confirm {
        MB_YESNO | MB_ICONQUESTION | MB_DEFBUTTON2
    } else {
        MB_OK | MB_ICONINFORMATION
    };
    // SAFETY: owned window handle, NUL terminated text remains live for the modal call.
    unsafe { MessageBoxW(hwnd.0, text.as_ptr(), windows_sys::w!("KeyPulse"), flags) == IDYES }
}
#[derive(PartialEq, Debug)]
enum Action {
    Ask,
    Hide,
    Wait,
    Confirm,
    Exit,
}
fn decide(action: CloseAction, busy: bool, dirty: bool) -> Action {
    match action {
        CloseAction::Ask => Action::Ask,
        CloseAction::Tray => Action::Hide,
        CloseAction::Exit if busy => Action::Wait,
        CloseAction::Exit if dirty => Action::Confirm,
        CloseAction::Exit => Action::Exit,
    }
}
#[tauri::command]
pub fn close_ready(app: AppHandle, ready: bool) {
    state(&app).close_ready.store(ready, Ordering::Release);
}
pub fn request_exit(app: &AppHandle, close: bool) {
    let Some(w) = app.get_webview_window("main") else {
        return;
    };
    let d = state(app);
    let action = if close {
        d.prefs().close_action
    } else {
        CloseAction::Exit
    };
    // Let the renderer drain pending light edits before any explicit exit.
    if action != CloseAction::Tray && d.close_ready.load(Ordering::Acquire) {
        if action == CloseAction::Ask && w.is_minimized().unwrap_or(false) {
            restore(app);
        }
        if app.emit_to("main", "kp-close", action).is_ok() {
            return;
        }
    }
    // During startup or after a renderer failure there is no custom dialog.
    let action = if action == CloseAction::Ask {
        if !dialog(&w, "界面尚未就绪，确定退出 KeyPulse？", true) {
            return;
        }
        CloseAction::Exit
    } else {
        action
    };
    if let Err(error) = resolve_close(app.clone(), action, false) {
        restore(app);
        dialog(&w, &error, false);
    }
}
#[tauri::command]
pub fn resolve_close(app: AppHandle, action: CloseAction, remember: bool) -> Result<bool, String> {
    let w = app.get_webview_window("main").ok_or("窗口不可用")?;
    let d = state(&app);
    match decide(action, d.busy.load(Ordering::Acquire), d.dirty()) {
        Action::Ask => return Err("请选择关闭方式".into()),
        Action::Hide => {
            if !hide(app.clone()) {
                return Err("托盘不可用，已保留窗口。".into());
            }
            if remember {
                if let Err(error) = set_close_action(app.clone(), action) {
                    restore(&app);
                    return Err(error);
                }
            }
            return Ok(true);
        }
        Action::Wait => {
            restore(&app);
            dialog(&w, "正在与键盘同步，请完成后再退出。", false);
            return Ok(false);
        }
        Action::Confirm => {
            restore(&app);
            if !dialog(&w, "还有未保存的键位或宏，确定放弃并退出？", true) {
                return Ok(false);
            }
        }
        Action::Exit => {}
    }
    if d.busy.load(Ordering::Acquire) {
        return Ok(false);
    }
    if remember {
        set_close_action(app.clone(), action)?;
    }
    app.exit(0);
    Ok(true)
}
#[tauri::command]
pub fn quit(app: AppHandle) {
    request_exit(&app, false)
}
#[tauri::command]
pub fn monitor(app: AppHandle, enabled: bool) {
    let d = state(&app);
    let mut handle = d.monitor.lock().unwrap();
    if !enabled {
        handle.take();
        return;
    }
    if handle.is_some() {
        return;
    }
    let (tx, rx) = std::sync::mpsc::channel();
    *handle = Some(tx);
    // Test the first event on the actual bridge without inspecting other applications.
    if cfg!(feature = "smoke") {
        let _ = app.emit_to("main", "kp-foreground", "focus.exe");
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let mut last = String::new();
        loop {
            if state(&app).paused() {
                last.clear()
            } else if let Some(name) = crate::windows::foreground() {
                if name != last {
                    let _ = app.emit_to("main", "kp-foreground", &name);
                    last = name;
                }
            }
            if !matches!(
                rx.recv_timeout(Duration::from_millis(1200)),
                Err(std::sync::mpsc::RecvTimeoutError::Timeout)
            ) {
                break;
            }
        }
    });
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cold_start_coalesces_activation_until_after_tray_setup() {
        let mut startup = Activation::default();
        assert!(!startup.ready());
        assert!(startup.request());
        let mut tray = Activation::default();
        for _ in 0..10 {
            assert!(!tray.request());
        }
        assert!(tray.ready());
        assert!(!tray.ready());
        assert!(tray.request());
    }
    #[test]
    fn startup_recognizes_only_this_executable_and_known_flags() {
        let exe = r"C:\键脉 软件\KeyPulse.exe";
        assert_eq!(startup_mode("", exe), Startup::Off);
        assert_eq!(startup_mode(&format!("\"{exe}\""), exe), Startup::Window);
        assert_eq!(
            startup_mode(&format!("\"{exe}\" --tray"), exe),
            Startup::Tray
        );
        assert_eq!(
            startup_mode(&format!("\"{exe}\" --other"), exe),
            Startup::Other
        );
        assert_eq!(
            startup_mode(r#""D:\old\KeyPulse.exe""#, exe),
            Startup::Other
        );
    }
    #[test]
    fn close_policy() {
        use CloseAction::*;
        assert_eq!(decide(Ask, true, true), Action::Ask);
        assert_eq!(decide(Tray, true, true), Action::Hide);
        assert_eq!(decide(Exit, true, true), Action::Wait);
        assert_eq!(decide(Exit, false, true), Action::Confirm);
        assert_eq!(decide(Exit, false, false), Action::Exit);
    }
    #[test]
    fn close_preference_roundtrip() {
        for action in [CloseAction::Ask, CloseAction::Tray, CloseAction::Exit] {
            assert_eq!(CloseAction::from_setting(action as u32), action);
        }
        assert_eq!(CloseAction::from_setting(99), CloseAction::Ask);
        assert_eq!(Prefs::default().close_action, CloseAction::Ask);
    }
}

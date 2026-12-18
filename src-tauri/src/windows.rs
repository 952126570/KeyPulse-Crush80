use crate::desktop::Desktop;
use std::sync::{atomic::Ordering, OnceLock};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use windows_sys::Win32::{
    Foundation::*,
    System::{RemoteDesktop::*, Threading::*},
    UI::{Shell::*, WindowsAndMessaging::*},
};
pub(crate) static APP: OnceLock<AppHandle> = OnceLock::new();

pub fn foreground() -> Option<String> {
    // SAFETY: a process handle is held only for the duration of this lookup.
    unsafe {
        let mut pid = 0;
        GetWindowThreadProcessId(GetForegroundWindow(), &mut pid);
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if process.is_null() {
            return None;
        }
        let mut buf = [0u16; 2048];
        let mut n = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(process, 0, buf.as_mut_ptr(), &mut n);
        CloseHandle(process);
        if ok == 0 {
            return None;
        }
        let path = String::from_utf16_lossy(&buf[..n as usize]);
        Some(path.rsplit('\\').next()?.to_lowercase())
    }
}
fn message(app: &AppHandle, msg: u32, arg: u32) {
    let d = app.state::<Desktop>();
    let was = d.paused();
    match (msg, arg) {
        (WM_DEVICECHANGE, _) => {
            if !was {
                let _ = app.emit_to("main", "kp-devices", ());
            }
            return;
        }
        (WM_POWERBROADCAST, PBT_APMSUSPEND) => d.sleeping.store(true, Ordering::Release),
        (WM_POWERBROADCAST, PBT_APMRESUMEAUTOMATIC | PBT_APMRESUMESUSPEND) => {
            d.sleeping.store(false, Ordering::Release)
        }
        (WM_WTSSESSION_CHANGE, WTS_SESSION_LOCK) => d.locked.store(true, Ordering::Release),
        (WM_WTSSESSION_CHANGE, WTS_SESSION_UNLOCK) => d.locked.store(false, Ordering::Release),
        _ => return,
    }
    if d.paused() {
        if !was {
            let _ = app.emit_to("main", "kp-pause", ());
        }
        let _ = app.emit_to("main", "kp-stop", ());
    } else if was {
        // The renderer schedules a single fresh enumeration on resume.
        let _ = app.emit_to("main", "kp-resume", ());
    }
}
#[cfg(feature = "smoke")]
pub fn simulate_session(app: &AppHandle, event: &str) {
    let (msg, arg) = match event {
        "lock" => (WM_WTSSESSION_CHANGE, WTS_SESSION_LOCK),
        "unlock" => (WM_WTSSESSION_CHANGE, WTS_SESSION_UNLOCK),
        "suspend" => (WM_POWERBROADCAST, PBT_APMSUSPEND),
        "resume" => (WM_POWERBROADCAST, PBT_APMRESUMEAUTOMATIC),
        _ => unreachable!(),
    };
    message(app, msg, arg);
}
unsafe extern "system" fn hook(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    id: usize,
    _: usize,
) -> LRESULT {
    if msg == WM_NCDESTROY {
        WTSUnRegisterSessionNotification(hwnd);
        RemoveWindowSubclass(hwnd, Some(hook), id);
    } else if matches!(
        msg,
        WM_DEVICECHANGE | WM_POWERBROADCAST | WM_WTSSESSION_CHANGE
    ) {
        if let Some(app) = APP.get() {
            message(app, msg, wparam as u32)
        }
    }
    DefSubclassProc(hwnd, msg, wparam, lparam)
}
pub fn install(w: &WebviewWindow) -> Result<(), Box<dyn std::error::Error>> {
    let hwnd = w.hwnd()?.0;
    crate::rate::install(hwnd);
    APP.set(w.app_handle().clone())
        .map_err(|_| "重复注册窗口")?;
    // SAFETY: installed on the owning UI thread, removed on WM_NCDESTROY.
    unsafe {
        if SetWindowSubclass(hwnd, Some(hook), 1, 0) == 0
            || WTSRegisterSessionNotification(hwnd, 0) == 0
        {
            return Err(std::io::Error::last_os_error().into());
        }
    }
    Ok(())
}

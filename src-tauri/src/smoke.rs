//! Isolated smoke (fake HID) or probe (read-only HID), no registry writes.
use std::{io::Write, path::PathBuf};
use tauri::{AppHandle, Manager};
pub static ACTIVATIONS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

#[cfg(feature = "smoke")]
#[tauri::command]
pub async fn check_instance(app: AppHandle) -> Result<(), String> {
    use std::sync::atomic::Ordering;
    let window = app.get_webview_window("main").ok_or("missing window")?;
    let original = window.hwnd().map_err(|e| e.to_string())?.0 as usize;
    if window.is_visible().unwrap_or(true) {
        return Err("expected hidden tray window".into());
    }
    // The Windows plugin sends a synchronous message. Wait off the UI thread.
    let before = ACTIVATIONS.load(Ordering::Relaxed);
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let run = |tray: bool| -> Result<(), String> {
            let mut command = std::process::Command::new(&exe);
            command.env("KEYPULSE_SMOKE_SECONDARY", "1");
            if tray {
                command.arg("--tray");
            }
            let status = command.status().map_err(|e| e.to_string())?;
            if !status.success() {
                return Err(format!("unexpected secondary startup: {status}"));
            }
            Ok(())
        };
        run(true)?;
        if ACTIVATIONS.load(Ordering::Relaxed) != before {
            return Err("tray startup requested focus".into());
        }
        std::thread::scope(|scope| {
            let launches = (0..4)
                .map(|_| scope.spawn(|| run(false)))
                .collect::<Vec<_>>();
            for child in launches {
                child.join().map_err(|_| "launch thread failed")??;
            }
            Ok::<(), String>(())
        })
    })
    .await
    .map_err(|e| e.to_string())??;
    if ACTIVATIONS.load(Ordering::Relaxed) != before + 4
        || app.webview_windows().len() != 1
        || app
            .get_webview_window("main")
            .and_then(|w| w.hwnd().ok())
            .map(|h| h.0 as usize)
            != Some(original)
        || window.is_visible().unwrap_or(true)
    {
        return Err("incorrect activation count or original window changed".into());
    }
    Ok(())
}
#[cfg(feature = "smoke")]
pub static CONNECTION: std::sync::atomic::AtomicU8 = std::sync::atomic::AtomicU8::new(0);
#[cfg(feature = "smoke")]
static MODE: std::sync::atomic::AtomicU8 = std::sync::atomic::AtomicU8::new(1);
// M1 deliberately stores an explicit down/up pair. The UI displays one tap.
#[cfg(feature = "smoke")]
static MACROS: std::sync::Mutex<[u8; 64]> = std::sync::Mutex::new({
    let mut bank = [0; 64];
    bank[1] = 1;
    bank[2] = 2;
    bank[3] = 5;
    bank[4] = 1;
    bank[5] = 3;
    bank[6] = 5;
    bank
});
pub fn dir() -> PathBuf {
    let path = PathBuf::from(
        std::env::var_os("KEYPULSE_SMOKE_DIR").expect("isolated smoke directory required"),
    );
    let log = path.clone();
    std::thread::spawn(move || {
        // The full suite now boots twice, first with storage denied, then with a broken cache.
        let limit = if cfg!(feature = "smoke") { 75 } else { 45 };
        std::thread::sleep(std::time::Duration::from_secs(limit));
        let _ = std::fs::write(log.join("timeout.log"), "timeout");
        std::process::exit(2)
    });
    path.join("profile")
}
#[tauri::command]
pub fn check(app: AppHandle, value: String) -> Option<String> {
    let path = PathBuf::from(std::env::var_os("KEYPULSE_SMOKE_DIR").unwrap());
    #[cfg(feature = "smoke")]
    if value == "read-test-library" {
        return std::fs::read_to_string(path.join("test.keypulse")).ok();
    }
    #[cfg(feature = "smoke")]
    match value.as_str() {
        "simulate-press" => return Some(crate::rate::simulate_press().to_string()),
        "simulate-rate" => return Some(crate::rate::simulate().to_string()),
        "simulate-uncertain" => return Some(crate::rate::simulate_uncertain().to_string()),
        "monitor-status" => {
            return Some(
                app.state::<crate::desktop::Desktop>()
                    .monitoring()
                    .to_string(),
            )
        }
        "focus.exe" | "elsewhere.exe" => {
            use tauri::Emitter;
            assert!(app.state::<crate::desktop::Desktop>().monitoring());
            app.emit_to("main", "kp-foreground", value.as_str())
                .unwrap();
            return None;
        }
        "read-test-layout" => return std::fs::read_to_string(path.join("test.json")).ok(),
        "external-mode-change" => {
            MODE.store(5, std::sync::atomic::Ordering::SeqCst);
            return None;
        }
        "macro-preserved" => {
            let bank = MACROS.lock().unwrap();
            return Some((bank[..8] == [0, 1, 2, 5, 1, 3, 5, 0]).to_string());
        }
        "draft-status" => return Some(app.state::<crate::desktop::Desktop>().dirty().to_string()),
        "lock" | "unlock" | "suspend" | "resume" => {
            crate::windows::simulate_session(&app, &value);
            return None;
        }
        "unplug" | "plug" | "scan-error" | "receiver-idle" | "receiver-awake" => {
            let mode = match value.as_str() {
                "unplug" => 1,
                "scan-error" => 2,
                "receiver-idle" => 3,
                "receiver-awake" => 4,
                _ => 0,
            };
            CONNECTION.store(mode, std::sync::atomic::Ordering::SeqCst);
            return None;
        }
        _ => {}
    }
    let mut out = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path.join("test.log"))
        .unwrap();
    writeln!(&mut out, "{value}").unwrap();
    #[cfg(feature = "smoke")]
    if value == "close" {
        app.get_webview_window("main").unwrap().close().unwrap();
        return None;
    }
    if value == "restore" {
        assert!(app.tray_by_id("keypulse").is_some());
        assert!(!app
            .get_webview_window("main")
            .unwrap()
            .is_visible()
            .unwrap());
        // Showing the tray window steals focus from the user's desktop.
        // Only an explicitly interactive run should exercise native restore.
        if std::env::var_os("KEYPULSE_INTERACTIVE_TEST").as_deref()
            == Some(std::ffi::OsStr::new("1"))
        {
            crate::desktop::restore(&app);
        }
    } else if (value == "PASS" && !cfg!(feature = "smoke")) || value.starts_with("FAIL") {
        app.exit(if value == "PASS" { 0 } else { 1 })
    }
    None
}
#[cfg(feature = "smoke")]
pub fn reply(pid: u16, bytes: &[u8], mut emit: impl FnMut(&[u8])) {
    if bytes[0] == 5 {
        let mut b = [0; 64];
        b[..3].copy_from_slice(&[5, 1, 8]);
        let crc: u32 = if pid == 0x5088 {
            0xe0ca87d4
        } else {
            0xca2d85dc
        };
        b[8..12].copy_from_slice(&crc.to_le_bytes());
        emit(&b);
        return;
    }
    use std::sync::atomic::{AtomicU16, Ordering};
    static BRIGHTNESS: std::sync::atomic::AtomicU8 = std::sync::atomic::AtomicU8::new(6);
    static FIRST_KEY: AtomicU16 = AtomicU16::new(0x5221);
    let mut b = bytes[1..].to_vec();
    match b[0] {
        1 if CONNECTION.load(Ordering::SeqCst) == 3 => b[0] = 0xff,
        1 => b[2] = 11,
        2 if b[1] == 3 => b[3] = 2, // matrix row 0, column 1 (F1)
        17 => b[1] = 4,
        12 => b[1] = 16,
        13 => {
            // Fail the first macro discovery without losing the keyboard.
            use std::sync::atomic::AtomicBool;
            static FIRST: AtomicBool = AtomicBool::new(true);
            if !FIRST.swap(false, Ordering::SeqCst) {
                b[2] = 64;
            }
        }
        14 | 15 => {
            let start = u16::from_be_bytes([b[1], b[2]]) as usize;
            let len = b[3] as usize;
            let mut bank = MACROS.lock().unwrap();
            if len > 28 || start + len > bank.len() {
                b[0] = 0xff;
            } else if b[0] == 14 {
                b[4..4 + len].copy_from_slice(&bank[start..start + len]);
            } else {
                bank[start..start + len].copy_from_slice(&b[4..4 + len]);
            }
        }
        16 => MACROS.lock().unwrap().fill(0),
        18 => {
            for i in (0..b[3].min(28) as usize).step_by(2) {
                let index = u16::from_be_bytes([b[1], b[2]]) as usize + i;
                let code = if index == 0 {
                    FIRST_KEY.load(Ordering::SeqCst)
                } else {
                    4
                };
                b[4 + i..6 + i].copy_from_slice(&code.to_be_bytes());
            }
        }
        4 => b[0] = 1,
        5 if b[1..4] == [0, 0, 0] => {
            FIRST_KEY.store(u16::from_be_bytes([b[4], b[5]]), Ordering::SeqCst);
        }
        7 if b[2] == 1 => BRIGHTNESS.store(b[3], Ordering::SeqCst),
        7 if b[2] == 2 => MODE.store(b[3], Ordering::SeqCst),
        8 => {
            b[3] = match b[2] {
                1 => BRIGHTNESS.load(Ordering::SeqCst),
                2 => MODE.load(Ordering::SeqCst),
                3 => 2,
                _ => 130,
            };
            b[4] = 200
        }
        _ => {}
    }
    emit(&b)
}

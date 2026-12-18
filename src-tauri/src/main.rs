#![cfg_attr(all(not(debug_assertions), not(test)), windows_subsystem = "windows")]
mod ble;
mod desktop;
mod export;
mod hid;
mod latency;
mod layer;
mod notices;
mod rate;
#[cfg(any(feature = "smoke", feature = "probe"))]
mod smoke;
mod spectrum;
mod usb_rate;
mod via;
mod windows;
use tauri::{
    webview::{NewWindowResponse, PageLoadEvent},
    Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};

fn main() {
    let context = tauri::generate_context!();
    #[cfg(any(feature = "smoke", feature = "probe"))]
    let context = {
        // Exercise the actual instance lock without contacting the user's desktop.
        let mut ctx = context;
        let dir = std::env::var_os("KEYPULSE_SMOKE_DIR").expect("isolated test directory");
        let name = std::path::Path::new(&dir)
            .file_name()
            .unwrap()
            .to_string_lossy();
        ctx.config_mut()
            .identifier
            .push_str(&format!(".test.{name}"));
        ctx
    };
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            if args.get(1).map(String::as_str) != Some("--tray") {
                desktop::relaunch(app);
            }
        }))
        .manage(hid::Devices::default())
        .manage(desktop::Desktop::default());
    let result = builder
        .setup(|app| {
            #[cfg(feature = "smoke")]
            if std::env::var_os("KEYPULSE_SMOKE_SECONDARY").is_some() {
                // A secondary should have exited in the plugin, before WebView or HID.
                std::process::exit(3);
            }
            let normal = !cfg!(any(feature = "smoke", feature = "probe"));
            let to_tray = normal && std::env::args_os().nth(1).is_some_and(|a| a == "--tray");
            let builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .title("KeyPulse · 键脉")
                .inner_size(1280., 840.)
                .min_inner_size(1024., 740.)
                .center()
                .visible(normal && !to_tray)
                .disable_drag_drop_handler()
                .initialization_script(include_str!("bridge.js"))
                .on_navigation(|url| {
                    matches!(url.scheme(), "http" | "https")
                        && url.host_str() == Some("tauri.localhost")
                        && url.port().is_none()
                })
                .on_new_window(|_, _| NewWindowResponse::Deny)
                .on_page_load(|w, p| {
                    if p.event() == PageLoadEvent::Started {
                        w.state::<hid::Devices>().reset();
                        desktop::reset(w.app_handle());
                        rate::reset();
                    }
                });
            #[cfg(any(feature = "smoke", feature = "probe"))]
            let builder = builder.data_directory(smoke::dir());
            #[cfg(feature = "smoke")]
            let builder = builder.initialization_script(include_str!("smoke.js"));
            #[cfg(all(feature = "probe", not(feature = "smoke")))]
            let builder = if std::env::var_os("KEYPULSE_RECEIVER_PROBE").as_deref()
                == Some(std::ffi::OsStr::new("1"))
            {
                builder.initialization_script("window.__receiverProbe = true;")
            } else {
                builder
            };
            #[cfg(all(feature = "probe", not(feature = "smoke")))]
            let builder = builder.initialization_script(if ble::probe_enabled() {
                include_str!("ble-probe.js")
            } else {
                include_str!("probe.js")
            });
            let w = builder.build()?;
            windows::install(&w)?;
            desktop::init(app.handle());
            if to_tray && !desktop::hide(app.handle().clone()) {
                desktop::restore(app.handle());
            }
            desktop::window_ready(app.handle());
            Ok(())
        })
        .on_window_event(|window, e| {
            let app = window.app_handle();
            match e {
                WindowEvent::CloseRequested { api, .. } => {
                    api.prevent_close();
                    desktop::request_exit(app, true)
                }
                WindowEvent::Resized(_)
                    if window.is_minimized().unwrap_or(false)
                        && desktop::prefs(app.clone()).tray =>
                {
                    desktop::hide(app.clone());
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            export::save_export,
            notices::read_notice,
            ble::ble_status,
            hid::hid_list,
            hid::receiver_activity,
            usb_rate::usb_period,
            rate::rate_capture,
            rate::input_clock,
            rate::take_press,
            hid::hid_open,
            hid::hid_close,
            hid::hid_send,
            hid::hid_read_layer,
            desktop::prefs,
            desktop::preference,
            desktop::close_ready,
            desktop::set_close_action,
            desktop::set_startup,
            desktop::resolve_close,
            desktop::hide,
            desktop::quit,
            desktop::draft,
            desktop::activity,
            desktop::monitor,
            #[cfg(feature = "smoke")]
            smoke::check_instance,
            #[cfg(any(feature = "smoke", feature = "probe"))]
            smoke::check
        ])
        .run(context);
    if let Err(error) = result {
        if cfg!(any(feature = "smoke", feature = "probe")) {
            panic!("{error}");
        }
        // SAFETY: the title and message are static NUL-terminated UTF-16 strings.
        unsafe {
            use windows_sys::Win32::UI::WindowsAndMessaging::*;
            MessageBoxW(std::ptr::null_mut(), windows_sys::w!("KeyPulse 无法启动。请检查 WebView2 运行时和应用文件是否完整，或重新运行安装包修复。"), windows_sys::w!("KeyPulse 键脉"), MB_OK | MB_ICONERROR);
        }
        std::process::exit(1);
    }
}

//! User-selected exports only. The renderer never supplies a destination path.
use std::{
    fs::{self, OpenOptions},
    io::{self, Write},
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
};
#[cfg(not(any(feature = "smoke", feature = "probe")))]
use {
    std::{ffi::OsString, os::windows::ffi::OsStringExt},
    windows_sys::Win32::UI::Controls::Dialogs::*,
};

#[derive(Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Library,
    Layout,
}
impl Kind {
    fn validate(self, data: &str) -> bool {
        match self {
            Self::Library => {
                data.len() <= 6 * 1024 * 1024
                    && data.strip_prefix("KeyPulse-Library-1.").is_some_and(|s| {
                        s.len() > 60
                            && s.bytes().all(|b| {
                                b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'=')
                            })
                    })
            }
            Self::Layout => {
                data.len() <= 1024 * 1024
                    && serde_json::from_str::<serde_json::Value>(data).is_ok_and(|x| {
                        x["schemaVersion"] == 1
                            && x["layers"].is_array()
                            && x["vendorProductId"].is_u64()
                    })
            }
        }
    }
    fn ext(self) -> &'static str {
        match self {
            Self::Library => "keypulse",
            Self::Layout => "json",
        }
    }
}
#[cfg(not(any(feature = "smoke", feature = "probe")))]
fn choose(window: &tauri::WebviewWindow, kind: Kind) -> Result<Option<PathBuf>, String> {
    let hwnd = window.hwnd().map_err(|_| "无法打开保存窗口")?;
    let (suggested, filter) = match kind {
        Kind::Library => (
            "KeyPulse-资料包.keypulse",
            "KeyPulse 加密资料包\0*.keypulse\0\0",
        ),
        Kind::Layout => ("Crush80.layout.json", "VIA 配置文件\0*.json\0\0"),
    };
    let mut name = vec![0u16; 32768];
    for (slot, ch) in name.iter_mut().zip(suggested.encode_utf16()) {
        *slot = ch;
    }
    let filter: Vec<_> = filter.encode_utf16().collect();
    let ext: Vec<_> = kind.ext().encode_utf16().chain([0]).collect();
    let mut dialog = OPENFILENAMEW {
        lStructSize: std::mem::size_of::<OPENFILENAMEW>() as u32,
        hwndOwner: hwnd.0,
        lpstrFilter: filter.as_ptr(),
        nFilterIndex: 1,
        lpstrFile: name.as_mut_ptr(),
        nMaxFile: name.len() as u32,
        lpstrDefExt: ext.as_ptr(),
        Flags: OFN_EXPLORER
            | OFN_OVERWRITEPROMPT
            | OFN_PATHMUSTEXIST
            | OFN_NOCHANGEDIR
            | OFN_DONTADDTORECENT,
        ..Default::default()
    };
    // SAFETY: all buffers live through this synchronous system dialog and are NUL-terminated.
    if unsafe { GetSaveFileNameW(&mut dialog) } == 0 {
        return if unsafe { CommDlgExtendedError() } == 0 {
            Ok(None)
        } else {
            Err("保存窗口不可用，请重试".into())
        };
    }
    let end = name.iter().position(|&c| c == 0).ok_or("路径过长")?;
    let path = PathBuf::from(OsString::from_wide(&name[..end]));
    if !path.is_absolute()
        || !path
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case(kind.ext()))
    {
        return Err(format!("请保留 .{} 扩展名", kind.ext()));
    }
    Ok(Some(path))
}
fn replace(path: &Path, data: &[u8]) -> io::Result<()> {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let temp = path.with_file_name(format!(
        ".kp-{}-{}.tmp",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temp)?;
    let result = file.write_all(data).and_then(|_| file.sync_all());
    drop(file);
    let result = result.and_then(|_| fs::rename(&temp, path));
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result
}
#[tauri::command]
pub async fn save_export(
    window: tauri::WebviewWindow,
    kind: Kind,
    data: String,
) -> Result<bool, String> {
    if !kind.validate(&data) {
        return Err("导出内容无效或文件过大".into());
    }
    #[cfg(any(feature = "smoke", feature = "probe"))]
    let target = {
        let _ = &window;
        Some(
            PathBuf::from(std::env::var_os("KEYPULSE_SMOKE_DIR").ok_or("缺少测试目录")?)
                .join(format!("test.{}", kind.ext())),
        )
    };
    #[cfg(not(any(feature = "smoke", feature = "probe")))]
    let target = tauri::async_runtime::spawn_blocking(move || choose(&window, kind))
        .await
        .map_err(|_| "保存窗口异常")??;
    let Some(path) = target else { return Ok(false) };
    tauri::async_runtime::spawn_blocking(move || replace(&path, data.as_bytes()))
        .await
        .map_err(|_| "保存任务未完成")?
        .map_err(|_| "无法保存文件，请检查磁盘空间或文件占用")?;
    Ok(true)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reject_mixed_formats() {
        let layout = r#"{"schemaVersion":1,"vendorProductId":839864405,"layers":[]}"#;
        assert!(Kind::Layout.validate(layout));
        assert!(!Kind::Library.validate(layout));
        assert!(!Kind::Layout.validate("{}"));
        assert!(!Kind::Library.validate("KeyPulse-Library-1.short"));
    }
    #[test]
    fn atomic_replace_preserves_previous_on_failure() {
        use std::os::windows::fs::OpenOptionsExt;
        let root = std::env::temp_dir().join(format!(
            "kp-export-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir(&root).unwrap();
        let path = root.join("我的资料.keypulse");
        replace(&path, b"original").unwrap();
        let lock = OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&path)
            .unwrap();
        assert!(replace(&path, b"changed").is_err());
        drop(lock);
        assert_eq!(fs::read(&path).unwrap(), b"original");
        replace(&path, b"new").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"new");
        fs::remove_file(path).unwrap();
        fs::remove_dir(root).unwrap();
    }
}

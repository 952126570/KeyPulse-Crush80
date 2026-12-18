use std::{
    fs::OpenOptions,
    io::Read,
    os::windows::fs::{MetadataExt, OpenOptionsExt},
    path::Path,
};
use windows_sys::Win32::Storage::FileSystem::{
    FILE_ATTRIBUTE_REPARSE_POINT, FILE_FLAG_OPEN_REPARSE_POINT,
};

#[derive(Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Notice {
    Project,
    Credits,
    Renderer,
    Native,
    Fonts,
}
impl Notice {
    fn filename(self) -> &'static str {
        match self {
            Self::Project => "LICENSE",
            Self::Credits => "THIRD_PARTY_NOTICES.md",
            Self::Renderer => "DEPENDENCIES.txt",
            Self::Native => "RUST-NOTICES.txt",
            Self::Fonts => "FONT-LICENSE.txt",
        }
    }
}
const LIMIT: u64 = 2 * 1024 * 1024;

fn read(dir: &Path, notice: Notice) -> Option<String> {
    // Check the opened handle itself. A replaced sidecar must never redirect the read.
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
        .open(dir.join(notice.filename()))
        .ok()?;
    let meta = file.metadata().ok()?;
    if !meta.is_file()
        || meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
        || meta.len() > LIMIT
    {
        return None;
    }
    let mut body = String::new();
    file.take(LIMIT + 1).read_to_string(&mut body).ok()?;
    if body.len() as u64 > LIMIT || body.contains('\0') {
        return None;
    }
    let text = body.trim_start_matches('\u{feff}').trim();
    (!text.is_empty()).then(|| text.to_owned())
}

#[tauri::command]
pub async fn read_notice(notice: Notice) -> Result<String, &'static str> {
    std::env::current_exe()
        .ok()
        .and_then(|exe| read(exe.parent()?, notice))
        .ok_or("请重新解压完整便携包，或运行安装程序修复。")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn only_named_notices_are_allowed() {
        for name in ["../LICENSE", "LICENSE", "C:\\data", "project/anything", ""] {
            assert!(serde_json::from_value::<Notice>(name.into()).is_err());
        }
        assert_eq!(
            serde_json::from_str::<Notice>(r#""native""#)
                .unwrap()
                .filename(),
            "RUST-NOTICES.txt"
        );
    }

    #[test]
    fn bounded_utf8_sidecar() {
        let dir = std::env::temp_dir().join(format!("kp-notice-{}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        let path = dir.join("LICENSE");
        let get = || read(&dir, Notice::Project);
        assert_eq!(get(), None);
        fs::write(&path, "\u{feff}许可\n").unwrap();
        assert_eq!(get().as_deref(), Some("许可"));
        for bytes in [
            vec![0xff],
            vec![b' '],
            vec![0, 65],
            vec![65; LIMIT as usize + 1],
        ] {
            fs::write(&path, bytes).unwrap();
            assert_eq!(get(), None);
        }
        fs::remove_file(path).unwrap();
        fs::remove_dir(dir).unwrap();
    }
}

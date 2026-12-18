fn main() {
    // windres cannot reliably read an icon through a non-ASCII source path.
    let icon = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap()).join("keypulse.ico");
    println!("cargo:rerun-if-changed=../src/icon.ico");
    std::fs::copy("../src/icon.ico", &icon).unwrap();
    let windows = tauri_build::WindowsAttributes::new().window_icon_path(icon);
    tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows)).unwrap();
}

# Third-party notices

- VIA Web Application, Copyright VIA contributors, GPL-3.0.
- VIA Desktop, Copyright Cebby and contributors, GPL-3.0.
- Fira Sans and Fira Sans Condensed fonts, SIL Open Font License 1.1.

KeyPulse contributors modified the VIA renderer and desktop host for the Crush 80. Changes through 2026-12-18 include the Windows Tauri host, local protocol handling, layout editor, lighting, macros, testing and backup workflows. Upstream projects are https://github.com/the-via/app and https://github.com/cebby2420/via-desktop. See LICENSE, via-app/LICENSE and CHANGELOG.md in the corresponding source. The device definitions are generated from the project’s physical layout, action list and protocol records. WOBKEY and Crush 80 identify the compatible device. KeyPulse is an independent project.

KeyPulse includes a modified VIA renderer. The public release removes unused upstream 3D models, the legacy loading illustration and the unused VIA app icon. The Electron desktop sources remain in the source tree for regression testing. The native distribution uses Tauri 2 and the installed Microsoft Edge WebView2 Runtime.

See DEPENDENCIES.txt for renderer notices, FONT-LICENSE.txt for Fira fonts, RUST-NOTICES.txt for Rust dependency metadata and bundled license texts, and README.md for build instructions. Windows GNU builds also distribute Microsoft's WebView2Loader.dll.

The optional Windows installer is built with NSIS 3.13, Copyright (C) 1999-2026 Contributors, using the zlib compression module. NSIS and the zlib module use the zlib/libpng license.

RUST-NOTICES.txt lists the host-specific Cargo graph, including build dependencies. License files are collected from package roots. For crates without a top-level license file, scripts/licenses contains the following supplemental texts. The build checks the published crate version, declared license and source revision before using them.

- alloc-stdlib 0.3.0 uses the Dropbox workspace LICENSE at https://github.com/dropbox/rust-alloc-no-stdlib/blob/0a81fd6928ea3b33c8cd484aa4575d50ffb98012/LICENSE
- selectors 0.41.0 declares MPL-2.0. The included MPL text is also shipped by cssparser 0.38.0. The unmodified selectors source is available at https://github.com/servo/stylo/tree/34d25f741765a0bdb894f8271852e633299352d8/selectors
- webview2-com 0.39.1 and webview2-com-sys 0.39.1 use https://github.com/wravery/webview2-rs/blob/edc2caf886175ccaebe86078c9cfe1ae2a187328/LICENSE
- webview2-com-macros 0.8.1 uses the same text at https://github.com/wravery/webview2-rs/blob/dffa41a8a46d3f5565eefbff2de57d38d399f158/LICENSE

The MIT notice for the Rust bindings applies to the bindings. Microsoft's WebView2Loader.dll is a separate Microsoft component. For the reviewed x64 DLL, RUST-NOTICES.txt includes the digest and the Microsoft.Web.WebView2 1.0.3800.47 license from the corresponding NuGet package. A different DLL requires a fresh review. The WebView2 Runtime is provided by the system.

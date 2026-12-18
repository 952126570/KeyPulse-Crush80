# 从源码构建 KeyPulse

请在项目根目录的 PowerShell 中执行命令。应用和发布文件显示 `1.00.0`，npm、Cargo、Tauri 与 Windows 版本信息使用 `1.0.0`。`out` 下的中间产物按内部版本命名，最终发行目录按展示版本命名。

## 本地构建与验证

使用 Windows x64、Node.js 24.11.1（自带 npm 11.6.2）、Rust stable 和对应 Windows 编译工具链。GNU 工具链需要 MinGW-w64 的 gcc 和 windres，若项目路径含中文，建议为 CARGO_TARGET_DIR 选择纯英文目录。

1.00.0 的源码包已用上述版本独立重建。npm 11.21.3 会在根目录的 `npm ci` 中报告可选的 WASM 依赖 `@emnapi/core`、`@emnapi/runtime` 缺少锁定记录。若遇到该错误，请用 `node -v` 和 `npm -v` 核对版本，使用与持续集成相同的工具链。

```powershell
npm ci --ignore-scripts
npm --prefix via-app ci --ignore-scripts
npm run build:ui
npm test
npm run test:native
npm run test:smoke
npm run installer
npm run test:installer
npm run verify:release
```

- `npm start` 编译并打开桌面程序。`npm run package` 在 `out/KeyPulse-版本号` 生成便携目录。两个命令都会构建界面并使用锁定的 Rust 依赖。不需要起 HTTP 服务。
- `npm run installer` 生成便携目录和 Windows 安装包。首次构建会下载并校验 NSIS 3.13。`npm run test:installer` 使用已构建的便携目录，在独立测试路径和临时 HKCU 注册表项中运行安装、升级、回退及卸载验证。低版本测试包复用同一程序文件，仅替换安装器版本标签。
- `test:smoke` 使用模拟 USB 设备和隔离配置。`npm run test:probe` 仅供连接一台已唤醒的 Crush 80 时手动运行，使用独立配置，限制为 VIA 读取及固定的版本查询。桌面模拟测试默认保持窗口隐藏，按键事件在隔离页面中模拟。需要验证真实的托盘窗口恢复时，单独设置 KEYPULSE_INTERACTIVE_TEST=1 后运行 test:smoke。测试结果输出到终端，退出后自动清理本次临时目录。使用测试命令前先构建界面，测试产物不能直接分发。
- `npm run test:devices` 只枚举当前 Windows HID 描述符，不发出设备指令。检测到 2.4G 接收器并不能证明键盘已唤醒。
- `npm run verify:release` 重新计算界面、原生源码、便携目录、安装脚本和安装包的 SHA-256，核对主程序、安装程序和卸载程序的版本与 Windows 签名状态，检查主程序和随附 WebView2 加载器的 x64 架构。默认允许全部未签名的发行包，追加 `-- --require-signed` 要求三者都带时间戳，且签名有效、证书指纹一致并匹配构建记录。构建记录存在 `out`，用于发现误打包，不能证明发布者身份。改动源码或打包产物后请重新构建。
- `src-tauri/src/hid.rs` 拥有设备白名单、句柄和每个接口的有界队列。`bridge.js` 将原生事件映射到 `via-app/src/platform/` 的接口。Rust via.rs 管理接口接收、回包匹配和读取超时。TypeScript 管理用户操作、队列、复核和写入恢复。`desktop.rs` 管理退出、托盘和用户偏好，`windows.rs` 处理锁屏、唤醒及设备通知。
- 桌面资源由白名单打包，VIA 校验器在构建时生成。旧 Electron 宿主保留作回归对照，类型检查单独执行 `npm run legacy:check`，运行前需先执行 `node node_modules/electron/install.js`，入口为 `npm run legacy:start`，不进入 Tauri 便携包。

## 生成发行目录

`npm run audit:source` 检查当前提交中的受限资源、常见凭据和个人目录，不扫描 Git 历史。发行与归档验证会自动运行这项检查。

从干净的 Git 提交执行上面的两条 npm ci 命令后，运行以下命令。源码 ZIP 不含 Git 历史，解压后可按上节构建安装器。若要生成新的发行目录，请使用完整的 Git 仓库。

```powershell
npm run release:local
npm run verify:bundle
```

- 发布命令自动完成界面构建、Node 和 Rust 测试、模拟设备桌面测试、打包、隔离安装测试与归档。它只在本地生成文件，不会上传或修改 Git。通过检查后，临时目录才会改名为 `out/distribution/KeyPulse-版本号`。已存在的版本不会覆盖。可给两条命令追加 `-- --dest 父目录` 指向已有目录，建议选择仓库外的路径。失败时日志会标明尚未发布的临时目录。
- `verify:bundle` 需要原构建目录和同一提交。逐个比对便携文件、归档成员、Git 文件对象、发行记录和校验清单。分发时请将源码 ZIP 与程序一同提供。收到文件后可用 `Get-FileHash -Algorithm SHA256 文件路径` 对照可信渠道提供的摘要。可改写的清单本身不能证明发布者身份。
- `npm run verify:source` 与 `verify:bundle` 使用相同的 `-- --dest 目录` 选项。仅在自己信任的干净提交上运行。它会先核对整套发行文件，逐项按 Git 对象摘要验证并解压源码，在系统临时目录中重新安装两套 npm 依赖，使用独立的 Cargo 构建目录生成未签名安装包并验证。可以复用 npm 和 Cargo 的下载缓存及经校验的 NSIS 工具包。缺少依赖时需要联网。请预留数 GB 临时空间。
- 源码重建检查桌面资源逐字节一致、随包文档文本一致（忽略 Windows 换行差异），并核对随附 DLL。主程序和安装器会单独检查版本与打包记录，未要求含时间戳或签名的二进制逐字节相同。
- 签名发行使用 `npm run release:signed` 替代 `release:local`。先将 Windows SDK 中 signtool.exe 的绝对路径设为环境变量 `KEYPULSE_SIGNTOOL`，当前用户个人证书库中代码签名证书的 40 位十六进制指纹设为 `KEYPULSE_SIGN_SHA1`，可信 RFC 3161 时间戳服务的 HTTPS 地址设为 `KEYPULSE_TIMESTAMP_URL`。地址不得含凭据、查询参数或片段。指纹仅用于选证，文件和时间戳都使用 SHA-256。私钥由系统证书库或对应硬件管理，不要把证书私钥和密码放入仓库。签名或时间戳失败会停止发行，不会自动改发未签名包。

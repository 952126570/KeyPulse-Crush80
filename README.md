# KeyPulse · 键脉

**WOBKEY Crush 80 RGB 旗舰版的非官方 Windows 配置工具。** 通过 USB 或 2.4G 修改键位、编排宏、调整灯光、测试按键和备份配置。基于 Tauri 2、Rust 和 React，内置设备定义，日常使用无需启动浏览器或本地服务器。

**1.00.0 · Windows x64**　[下载安装版](https://github.com/952126570/KeyPulse-Crush80/releases/download/v1.00.0/KeyPulse-1.00.0-x64-Setup.exe) · [下载便携版](https://github.com/952126570/KeyPulse-Crush80/releases/download/v1.00.0/KeyPulse-win32-x64-1.00.0.zip) · [对应源码](https://github.com/952126570/KeyPulse-Crush80/releases/download/v1.00.0/KeyPulse-1.00.0-source.zip) · [发行说明](https://github.com/952126570/KeyPulse-Crush80/releases/tag/v1.00.0) · [更新记录](CHANGELOG.md)

![KeyPulse 的键位映射界面，显示四层布局、白色键帽和下方的键位编辑区](docs/screenshots/keymap.png)

## 先确认连接方式

| 连接方式 | 配置能力 | 设备信息 |
| --- | --- | --- |
| USB 有线 `320F:5055` | 改键、宏、灯光、备份与恢复 | 可读键盘本体固件校验值 |
| 2.4G 接收器 `320F:5088` | 键盘在线时可配置，休眠后请先按键唤醒 | 可读接收器固件校验值，已核对的接收器版本还可查近期无线活动 |
| 蓝牙 | 仅用于读取信息，已实测蓝牙 1 | 需已配对且保持连接，支持读取电量和键盘校验值 |

USB 和 2.4G 下暂时无法可靠读取电量。接收器的版本只属于接收器。当前也无法确认超低延迟开关的实时状态、调整休眠时间或独立控制侧灯。其他硬件版本请先核对[设备和接口记录](docs/crush80-interfaces.md)。本项目不提供厂商固件或刷写工具。

## 第一次使用

1. 准备 **Windows 10 或 11 x64** 和 Microsoft Edge WebView2 Runtime。升级前先从系统托盘退出旧版。安装版只写入当前用户目录，无需管理员权限。便携版请完整解压，保留 `WebView2Loader.dll`，运行 `KeyPulse.exe`。
2. 接上 USB 数据线并切换到有线模式，或插入接收器并切到 2.4G。确认键盘可以打字，再打开 KeyPulse，检查右上角的连接方式。只检测到接收器时，请先唤醒键盘。
3. 打开「配置备份」，先保存当前配置。导出的文件可能含明文宏，请妥善保管。分享前移除宏内容和个人信息。
4. 在「键位映射」选择层和按键，指定新功能，点「查看更改」核对后再点「应用到键盘」。灯光页调整模式、亮度或速度会直接应用。

**下载校验**　本版安装程序和主程序未做 Windows 代码签名，Windows 可能提示发布者未知。请在下载目录打开 PowerShell，按下载的文件选择一条命令，将结果与 [SHA256SUMS.txt](https://github.com/952126570/KeyPulse-Crush80/releases/download/v1.00.0/SHA256SUMS.txt) 中对应文件的摘要比较。摘要可用于核对文件完整性，无法代替发布者签名。

```powershell
Get-FileHash .\KeyPulse-1.00.0-x64-Setup.exe -Algorithm SHA256
Get-FileHash .\KeyPulse-win32-x64-1.00.0.zip -Algorithm SHA256
```

## 常用操作

| 功能 | 用法与限制 |
| --- | --- |
| 键位映射 | 支持 L0–L3。按住 Ctrl 单击多选，拖动交换，Ctrl 拖动复制。Ctrl+Z、Ctrl+Y 只撤销或重做未写入的修改。 |
| 分键 | 右击空格、退格或左 Shift 切换分键与合并。标准布局 88 个位置，全部展开后 92 个。预留位需要实体轴和对应电路才能独立触发。 |
| 宏管理 | 用 Shift 单击连续选择步骤，成段复制、粘贴或删除。宏槽和容量以设备读取结果为准。请勿录制密码。 |
| 灯光效果 | 在「自动播放」「按键触发」「我的预设」中切换。按键触发模式可直接敲键预览。带显示器图标的软件灯效需要客户端保持运行。 |
| 按键测试 | 系统模式检查 Windows 收到的按键，矩阵模式检查物理位置。延迟仅反映主机侧处理，不包含轴体、消抖和无线传输。回报率由输入样本估算，样本不足时请继续交替按键。 |
| 配置备份 | 最多保留 8 份手动快照。恢复前可比较差异并选择恢复范围，跨连接恢复默认全不选。改键前的首次记录可能已包含之前的修改。 |

![灯光页包含键盘模拟预览、参数调节、灯效列表与预设](docs/screenshots/lighting.png)

两张截图来自 1.00.0 的界面构建，使用模拟设备。预览用于辨认灯效，实际颜色与节奏以键盘为准。

## 常见问题

**按键切换了灯效，界面为什么没立刻更新？** 让灯光页保持前台。2.4G 空闲检查间隔会从 1 秒逐步延长到 3 秒，失焦、编辑参数或运行软件灯效时会暂停。需要立即核对时点「重新读取」。

**写入或恢复中断怎么办？** 停止重复写入，重新连接并读取实际状态，再与恢复前快照比较。部分操作可能已经生效。VIA 回复没有设备端请求序号，超时后仍可能收到迟到的回复。

**如何彻底退出或升级？** 点 × 或按 Alt+F4，可选择最小化到托盘或退出。在「设置 → 窗口与启动」修改关闭行为。托盘菜单也可停止软件灯效并退出。升级时运行新版安装包即可。安装版与便携版共享当前 Windows 账号的本地数据，卸载默认保留设置和快照。旧 Electron 版的本地记录不会自动迁移。

**会读取哪些数据？** 按键测试在前台采集，离开测试页或失焦会停止。应用联动启用后读取前台程序名。屏幕和音频联动通过系统共享选择器请求授权，最小化后主动开启的软件灯效可以继续运行。详见[隐私说明](PRIVACY.md)。

## 开发与贡献

在 Windows x64 上准备 Node.js 24.11.1（自带 npm 11.6.2）、Rust stable 及对应的 Windows 编译工具链。从仓库根目录执行以下命令。

```powershell
npm ci --ignore-scripts
npm --prefix via-app ci --ignore-scripts
npm run build:ui
npm test
npm run test:native
npm start
```

[构建、测试和发行指南](docs/BUILD.md) · [贡献指南](CONTRIBUTING.md) · [安全反馈](SECURITY.md) · [问题反馈](https://github.com/952126570/KeyPulse-Crush80/issues)

公开版本从 `1.00.0` 开始，Git 标签为 `v1.00.0`。npm、Cargo、Tauri 和 Windows 文件属性使用等价的 `1.0.0`。完整对应源码随每次发行提供。

## 许可证与致谢

KeyPulse 基于 [VIA](https://github.com/the-via/app) 与 [VIA Desktop](https://github.com/cebby2420/via-desktop) 修改，按 [GPL-3.0-only](LICENSE) 发布。字体、依赖及其他组件的许可见[第三方说明](THIRD_PARTY_NOTICES.md)。WOBKEY 和 Crush 80 仅用于标识兼容设备，本项目由社区独立维护。

# 贡献指南

从根目录的 README 安装两套锁定的 npm 依赖。桌面目标为 Windows x64，日常开发使用 Tauri 和 Rust。保留上游版权说明，贡献代码按 GPL-3.0-only 提供。

## 修改与验证

1. 在独立分支上修改。协议和键位模型放在 `via-app/src/device`，本地方案和迁移放在 `via-app/src/library`，设备边界放在 `src-tauri/src`。界面通过已有会话和队列访问设备。
2. 修改物理位置时核对 `definitions/switch-masks.json` 与 `device/board.ts`。新接口要记录设备、连接方式、请求和验证范围。请使用合成数据，避免提交厂商升级包、个人配置和原始抓包。
3. 运行 `npm run build:ui`、`npm test`、`npm run test:native`。界面、托盘或连接流程变更另跑 `npm run test:smoke`。旧宿主的类型检查为 `npm run legacy:check`。真实设备只读测试需手动运行，CI 不连接键盘。
4. 提交后执行 `npm run audit:source`。提交说明写明受影响的连接方式、回归结果和未验证项。发现隐私或设备写入问题时请先看 SECURITY.md。

## 发行检查

同步 npm、Cargo、Tauri 版本及两份锁文件。根目录 `package.json` 的 `displayVersion` 将次版本补足两位，例如 `1.0.0` 对应 `1.00.0`，Git 标签使用 `v1.00.0`。按[构建指南](docs/BUILD.md) 从干净提交构建。保留对应源码、第三方说明及校验清单。新的字体、图片或二进制组件应记录来源及许可。源码检查只覆盖当前提交。公开带历史的仓库前应单独核查历史提交、标签、旧附件和个人信息。

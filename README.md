# antigravity-kit

个人化 Google Antigravity 增强编排仓库：**不合并上游源码、不囤积二进制文件**，将以下两个社区项目无冲突组合，并保持两边各自独立更新：

1. **中文界面汉化**：[antigravity-cn-community/Antigravity-Chinese-Localization](https://github.com/antigravity-cn-community/Antigravity-Chinese-Localization)
   - 按本机客户端**精确版本号**在线拉取对应 Release 的 `app.asar`，校验体积与 SHA-256，自动创建纯净备份 `app.asar.bak`，并通过脱离客户端进程树的后台脚本安全替换重启。
   - 若上游尚未发布匹配当前客户端版本的 Release，会安全跳过汉化，绝不误杀客户端或覆盖文件。
2. **模型额度仪表盘、实时统计 & 输入框下一句预测**：[nkjDSLcvanv/antigravity-codex-theme](https://github.com/nkjDSLcvanv/antigravity-codex-theme)（MIT）
   - 按需启用 `metrics` + `suggest`（侧栏与统计面板底部 `5h`/`7d` 额度显示、四态会话状态与用量统计、以及回复结束后空输入框的 Ghost Text + `Tab` / `→` 下一句预测，默认推荐模型 `gemini-3.8-flash-low`），默认关闭其内置 `i18n` 与 `theme`，完整保留原版配色与 `app.asar` 汉化，零冲突。
   - 默认预设额度样式为 `bar`（细线），可在 Antigravity 原生 **设置 → Codex 主题** 中随时切换样式、预测模型或热更新，并支持用 `pull-config` 把修改同步回本仓库。

## 环境要求

- **Node.js `>= 22.13.0`**（零第三方依赖，无需 `npm install`）
- **Git**
- **Google Antigravity**（Windows / macOS）

## 目录结构

```text
antigravity-kit/
├── cli.mjs                    # 统一编排入口（doctor / install / update / sync-config / pull-config / restore）
├── config/
│   ├── profile.json           # 上游仓库地址、启用模块、自定义安装路径
│   ├── codex-theme.json       # 你的仪表盘与模块个人偏好（默认 quotaStyle: "bar", i18n: false, theme: false）
│   ├── custom.css             # 可选自定义样式（热重载）
│   └── custom.js              # 可选自定义脚本（热重载）
├── scripts/
│   ├── win-apply-asar.ps1     # Windows 脱离进程替换/还原脚本（已兼容笔记本电池模式计划任务）
│   └── launch-antigravity.vbs # Windows 桌面快捷方式启动器（先检测并拉起守护进程，再带 CDP 参数启动客户端）
├── SKILL.md                   # 给 AI Agent 使用的操作说明
└── package.json
```

## 快速使用

```bash
# 1. 体检：检查客户端版本、上游汉化匹配度、守护进程与 CDP 状态
node cli.mjs doctor

# 2. 一键安装（先部署仪表盘并同步个人配置，再按精确版本应用汉化）
node cli.mjs install

# 3. 预览将要执行的操作（不修改任何文件）
node cli.mjs install --dry-run
```

> **macOS 提示**：替换 `app.asar` 会使 Google 原始代码签名失效；确认了解影响后追加 `--confirm-macos-codesign` 再执行汉化覆盖。如需恢复官方签名，请使用 Google 官方安装包覆盖安装。

## 日常更新与配置同步

```bash
# 仅检查两边上游是否有新版本
node cli.mjs update --check

# 一键更新两边上游（汉化自动按新客户端版本匹配；仪表盘调用上游 update 并保留 user/ 配置）
node cli.mjs update

# 仅操作单侧
node cli.mjs update --only-cn
node cli.mjs update --only-dashboard

# 在客户端「设置 → Codex 主题」调完样式后，把实时配置拉回本仓库提交到 GitHub
node cli.mjs pull-config

# 修改了本仓库 config/codex-theme.json 后，热推送到本机生效（无需重启客户端）
node cli.mjs sync-config

# 一键还原（卸载 codex-theme + 用 app.asar.bak 恢复原版英文）
node cli.mjs restore

# Windows：单独创建 / 移除“自动拉起守护进程”的桌面快捷方式（免开机自启拦截）
node cli.mjs install-launcher
node cli.mjs remove-launcher
```

## AI 一键安装提示词

换到新电脑时，直接把下面这段提示词发给 Antigravity 即可：

> 请读取 `https://github.com/b532459418-lab/antigravity-kit` 中的 `SKILL.md`，克隆到本机并运行 `node cli.mjs doctor` 和 `node cli.mjs install` 完成我的 Antigravity 汉化、模型额度仪表盘与输入框下一句预测部署。

## 上游致谢

- [antigravity-cn-community/Antigravity-Chinese-Localization](https://github.com/antigravity-cn-community/Antigravity-Chinese-Localization)
- [nkjDSLcvanv/antigravity-codex-theme](https://github.com/nkjDSLcvanv/antigravity-codex-theme)（MIT License）

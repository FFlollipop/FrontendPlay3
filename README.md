# FrontendPlay3 1.01

> **本项目是一个 vibecoding 项目**

## 原版插件

FrontendPlay3 是从 **LibFrontendPlay**（网易云音乐 2.x 时代的原版前端播放插件，**非 3.x 版本**）移植/重写而来的 3.x 版本。

- 原版作者：MicroBlock
- 原版仓库：<https://github.com/BetterNCM/LibFrontendPlay>
- 来源标注：本插件 `manifest.json` 中 `"fork_of": "LibFrontendPlay"`

## 相关仓库

NCMParametricEQ（可选搭配的音效插件）独立发布于：<https://github.com/FFlollipop/NCMParametricEQ>

## 简介

FrontendPlay3 是网易云音乐 3.x 的前端播放层。它接管 `channel.call("audioplayer.*")`，用 `HTMLAudioElement` + Web Audio API 播放并输出音频，同时提供参数均衡器（NCMParametricEQ）所需的 DSP 总线和可插拔插槽。

## 功能

- **前端播放**：加载在线/本地/NCM 曲目，合成 `onLoad` / `onPlayProgress` / `onPlayState` / `onEnd` 等事件。
- **恢复状态机**：在线地址过期时通过客户端已注册的刷新协议获取新 URL；单曲最多刷新 2 次 + 原地重载 1 次；耗尽后 sticky 原生回退，并在原生 `load` 成功后 seek 到原位置。
- **看门狗**：停滞检测与四阶段自愈，恢复期间不叠加升级。
- **启动回退重试**：启动时若前端播放被自动播放策略拒绝，立即交还原生播放器；原生 `load` 瞬时失败时自动重试（最多 3 次），成功后补发原生 `play`，不再等待看门狗。
- **运行时禁用交接**：播放中禁用插件时，先把当前曲目进度交还原生播放器再停止接管（暂停状态只恢复位置），重新启用后由下一首接管前端播放。
- **NCM 解密**：Worker 优先，主线程分片降级；可禁用 NCM 缓存。
- **桌面歌词（可选）**：首次安装默认只做命令探测，不会启动镜像或写 WAV；需在设置中手动选择“原生歌词（静音时钟）”后，才按需镜像，使用运行时生成的 8kHz 静音 WAV 作为原生播放器时钟，避免原曲二次解码；失败自动回退旧的原曲镜像。
- **诊断与隐私**：自动诊断写盘默认关闭，可在设置中开启；仅在开启或手动导出时写入宿主数据目录，不写插件目录或硬编码路径，写入失败会如实提示。
- **禁用零接管**：关闭“启用前端播放”时不接管宿主播放器通道；禁用状态下启动不会预装钩子，卸载时还原钩子、全局对象、Worker 与样式。
- **设置面板**：播放 / 桌面歌词 / 诊断三个页签，深色（默认）/浅色主题；提供日志导出、歌词自检、强制镜像/停止等。
- **兼容**：`ncm3-compatible: true`，BetterNCM `>= 1.0.0`，网易云音乐 3.x（测试环境 3.1.44.205670 / CEF 91）。

## 安装

将 `dist/FrontendPlay3-1.01.plugin` 放入 `C:\betterncm\plugins\` 后重启网易云。BetterNCM 会解压 `plugins_runtime\FrontendPlay3\`。也可将其它 BetterNCM 仓库中的插件放入同一目录。

## 文件

- `manifest.json`：插件元数据；`injects.Main` 顺序见 manifest（`fp-audio-bus.js` → `fp3-ncm.js` → `fp3-core.js` → `fp3-watchdog.js` → `fp3-lyrics.js` → `fp3-audio.js` → `fp3-bridge.js` → `fp3-ui.js` → `fp3-boot.js`）
- `fp3-core.js`：配置、日志、诊断、事件
- `fp3-bridge.js`：audioplayer 通道接管与恢复
- `fp3-audio.js`：AudioContext / 音频图 / host
- `fp3-lyrics.js`：桌面歌词镜像与静音时钟
- `fp3-ncm.js`：NCM 解密
- `fp3-watchdog.js`：停滞看门狗
- `fp3-ui.js`：设置面板
- `fp3-boot.js`：启动入口
- `fp-audio-bus.js`：音频宿主/插槽总线（与 NCMParametricEQ 内副本必须字节一致）
- `preview.jpg`：商店预览图（1200px 宽）

## 构建与测试

在仓库根目录执行：

```powershell
$env:Path = 'C:\Program Files\nodejs;' + $env:Path
node tests\run.js
powershell -NoProfile -ExecutionPolicy Bypass -File tools\package-plugins.ps1 -OutDir dist -Force
powershell -NoProfile -ExecutionPolicy Bypass -File tools\verify-bundle.ps1 -Path dist
```

## 仓库链接

本仓库地址为 <https://github.com/FFlollipop/FrontendPlay3>。设置页页脚的「源码仓库」「问题反馈」分别指向该仓库与 `/issues`；若之后更改仓库名，请同步修改 `fp3-ui.js` 顶部 `REPO_URL` 并重新打包。

## 许可

GPL-3.0-or-later。见仓库根目录 `LICENSE`。

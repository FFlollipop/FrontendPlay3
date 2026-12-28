# FrontendPlay3

> **本项目是一个 vibecoding 项目**（由用户与 AI 编程助手协作完成）。

## 简介

FrontendPlay3 是面向网易云音乐 3.x 的前端播放层 BetterNCM 插件。它接管 `channel.call("audioplayer.*")`，使用 `HTMLAudioElement` + Web Audio API 完成播放，并提供可插拔的 DSP 总线、NCM 解密、恢复状态机、看门狗与桌面歌词支持。

## 原版插件

FrontendPlay3 基于网易云音乐 **2.x** 时代的原版前端播放插件 **LibFrontendPlay**（**非 3 版本**）移植与重写：

- 原版作者：MicroBlock
- 原版仓库：<https://github.com/BetterNCM/LibFrontendPlay>
- 来源标注：`manifest.json` 中的 `"fork_of": "LibFrontendPlay"`
- 许可证：GPL-3.0-or-later

## 主要特性

- **前端播放**：在线、本地与 `.ncm` 曲目；合成 `onLoad` / `onPlayProgress` / `onPlayState` / `onEnd` 等事件。
- **恢复状态机**：在线地址过期时通过客户端已注册的刷新协议获取新地址；失败时原地重载，耗尽后进入 sticky 原生回退并在原生加载成功后 seek 回原播放位置。
- **看门狗**：播放停滞检测与分阶段自愈，恢复期间不重复升级。
- **NCM 解密**：Worker 优先，主线程分片降级，可禁用 NCM 缓存。
- **原生桌面歌词** 支持前端直驱与兼容镜像，默认只做命令探测。
- **诊断与隐私**：自动诊断写盘默认关闭，可在设置中开启；只在开启或手动导出时写入宿主数据目录，不写硬编码路径，写入失败会如实提示。
- **设置面板** 提供播放、桌面歌词与诊断三个页签。
- **音频总线**：提供 `FPAudioBus` 插槽协议，与 [NCMParametricEQ](https://github.com/FFlollipop/NCMParametricEQ) 独立配合使用。
- **兼容性**：`ncm3-compatible: true`，BetterNCM `>= 1.0.0`，网易云音乐 3.x（测试环境 3.1.44.205670 / CEF 91）。

## 1.1.0 更新

播放页的实时状态栏显示播放状态、采样率与输出音量。新增原生桌面歌词直驱模式，沿用网易云的桌面窗口，无需加载第二路音源。首次安装默认仅记录状态，直驱需手动选择。拖动完成后按媒体实际落点刷新双语歌词。提供只读播放快照和换曲、跳转事件，供第三方插件接入。

在「播放」页开启「曲首曲尾淡入淡出」后，时长至少 5 秒且长度已知的前端曲目会在首尾各渐变 1.5 秒。默认关闭。它不预取下一首，也不提供双曲交叉淡化或无缝衔接。

## 安装

1. 下载本仓库 `dist/FrontendPlay3-1.1.0.plugin`。
2. 放入 `C:\betterncm\plugins\`，重启网易云音乐。
3. BetterNCM 会自动解压到 `plugins_runtime\FrontendPlay3\`。

## 仓库与反馈

- 插件仓库：<https://github.com/FFlollipop/FrontendPlay3>
- 问题反馈：<https://github.com/FFlollipop/FrontendPlay3/issues>
- 相关插件 NCMParametricEQ：<https://github.com/FFlollipop/NCMParametricEQ>

## 构建与测试

```powershell
node tests\run.js
powershell -NoProfile -ExecutionPolicy Bypass -File tools\package-plugins.ps1 -OutDir dist -Force
powershell -NoProfile -ExecutionPolicy Bypass -File tools\verify-bundle.ps1 -Path dist
```

## 许可

GPL-3.0-or-later。完整文本见仓库根目录 `LICENSE`。

# FrontendPlay3 发布文案（草稿）

## 短版（论坛 / QQ群 / 评论区）

【BetterNCM 插件发布】FrontendPlay3 1.1.0
网易云音乐 3.x 的前端播放插件，包含 Web Audio 播放、故障恢复和原生桌面歌词直驱。
本项目是一个 vibecoding 项目（用户 + AI 编程助手协作）。
原版（2.x 时代，非 3 版本）LibFrontendPlay：https://github.com/BetterNCM/LibFrontendPlay
插件仓库：https://github.com/FFlollipop/FrontendPlay3
下载：仓库 `dist/FrontendPlay3-1.1.0.plugin`

## 长版（发布说明 / Release Notes）

### FrontendPlay3 1.1.0

> 本项目是一个 vibecoding 项目（由用户与 AI 编程助手协作完成）。

**原版插件说明**：FrontendPlay3 基于网易云音乐 2.x 时代的原版前端播放插件 **LibFrontendPlay**（非 3 版本）移植与重写。原版作者 MicroBlock，原版仓库：<https://github.com/BetterNCM/LibFrontendPlay>。

播放页的实时状态栏显示播放状态、采样率与输出音量。新增原生桌面歌词直驱模式，沿用网易云的桌面窗口，无需加载第二路音源。首次安装默认仅记录状态，直驱需手动选择。拖动完成后按媒体实际落点刷新双语歌词。提供只读播放快照和换曲、跳转事件，供第三方插件接入。

在「播放」页开启「曲首曲尾淡入淡出」后，时长至少 5 秒且长度已知的前端曲目会在首尾各渐变 1.5 秒。默认关闭。它不预取下一首，也不提供双曲交叉淡化或无缝衔接。

#### 功能亮点

- **接管前端播放**：接管 `audioplayer.*` 命令，在线、本地与 `.ncm` 曲目均可通过 `HTMLAudioElement` + Web Audio 播放。
- **URL 刷新与恢复状态机**：利用客户端已注册的刷新协议获取新播放地址；单曲有限次刷新 + 原地重载，失败后 sticky 原生回退并在原生加载成功后 seek 回原位置。
- **看门狗自愈**：检测播放停滞并按阶段恢复，恢复过程中不会叠加重复升级。
- **NCM 解密**：Worker 优先、主线程分片降级，可开关 NCM 缓存。
- **原生桌面歌词** 支持前端直驱与兼容镜像，默认只做命令探测。
- **诊断与隐私**：自动诊断写盘默认关闭（可在设置中开启），写入宿主数据目录，不写硬编码路径。
- **可插拔 DSP 总线**：`FPAudioBus` 插槽协议，可配合独立发布的 [NCMParametricEQ](https://github.com/FFlollipop/NCMParametricEQ) 使用。
- **设置面板** 提供播放、桌面歌词与诊断三个页签。

#### 安装

1. 下载 `dist/FrontendPlay3-1.1.0.plugin`（或从 Release 下载）。
2. 放入 `C:\betterncm\plugins\`。
3. 重启网易云音乐。

#### 兼容性

- BetterNCM `>= 1.0.0`
- 网易云音乐 3.x（`ncm3-compatible: true`，测试环境 3.1.44.205670 / CEF 91）
- 许可证：GPL-3.0-or-later

#### 链接

- 插件仓库：<https://github.com/FFlollipop/FrontendPlay3>
- 问题反馈：<https://github.com/FFlollipop/FrontendPlay3/issues>
- 原版 LibFrontendPlay：<https://github.com/BetterNCM/LibFrontendPlay>

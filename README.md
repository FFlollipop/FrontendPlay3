# FrontendPlay3

让网易云音乐 3.x 通过前端播放歌曲。播放卡住时，插件会尝试从当前位置恢复。也可以开启曲首曲尾淡入淡出，或让网易云自带的桌面歌词跟随前端播放。

**1.1.0** · Windows · BetterNCM 1.0.0 及以上 · [问题反馈](https://github.com/FFlollipop/FrontendPlay3/issues)

> 本项目是一个 vibecoding 项目。基于 MicroBlock 为网易云音乐 2.x 开发的 [LibFrontendPlay](https://github.com/BetterNCM/LibFrontendPlay) 移植并重写，适配网易云音乐 3.x。

![播放设置，顶部显示播放状态、采样率和输出音量](docs/playback.png)

## 安装与升级

1. 在 BetterNCM 插件市场搜索 **FrontendPlay3** 并安装。可以单独使用。
2. 手动安装时，完全退出网易云音乐，将 `FrontendPlay3-1.1.0.plugin` 放进 BetterNCM 的插件目录，默认路径为 `C:\betterncm\plugins\`。升级时先把旧包移到目录外备份。
3. 重启网易云音乐，在 BetterNCM 打开 **FrontendPlay3 → 播放**，确认已启用前端播放。播放一首歌，查看右上角显示的播放路径。

## 1.1.0 有什么变化

播放页只显示播放状态、采样率和输出音量。切回原生播放后，前端无法确认的数值显示为横线。

在 **桌面歌词 → 模式** 中，可以选择用前端进度驱动网易云原生歌词窗口。

| 模式 | 适用情况 |
| --- | --- |
| 仅记录状态（默认） | 不主动同步歌词 |
| 前端直驱 | 使用原生窗口显示歌词与翻译，无需额外加载音源。此功能仍在实验中 |
| 兼容镜像 | 直驱无法同步时可手动选择。会额外加载静音文件，失败时可能回退到原曲镜像 |
| 关闭 | 停止插件的歌词同步 |

直驱会临时调整原生歌词偏移，关窗、停止或切歌时尝试恢复。客户端异常退出后如有固定偏差，请退出直驱并核对歌词校准。不同客户端版本的逐字高亮效果仍需验证。

跳转完成后，插件会按实际播放位置同步桌面歌词。直驱和镜像只在内存中暂存当前曲目的双语或罗马音歌词，方便拖动结束后一起刷新。切歌、停止或退出同步时清除，诊断文件不包含歌词正文。

## 常见问题

**开启直驱后，桌面歌词为什么没动？**

确认播放页显示「前端播放」，再重新打开网易云桌面歌词。仍有问题时可在「桌面歌词 → 歌词诊断」查看状态。

**为什么有的歌曲显示原生播放？**

杜比、MP4 等音源会交给原生播放器。前端播放持续卡顿时，插件也会尝试刷新播放地址、重载音源，必要时交回原生播放器。重新启用插件后，从下一首开始接管。

**能让两首歌交叉淡化吗？**

「曲首曲尾淡入淡出」仅对单首歌曲生效。开启后，已知时长且至少 5 秒的曲目在开头和结尾各渐变 1.5 秒。两首歌不会重叠播放。

**如何反馈播放问题？**

请附上客户端和插件版本、播放路径及复现步骤。自动保存诊断默认关闭，可在「诊断」页手动导出。分享前请检查文件中是否有私人信息。

## 插件开发

[扩展接口与示例](docs/extensions.md) 介绍如何读取播放进度、订阅换曲和拖动完成事件，以及接入音频处理节点。

<details>
<summary>开发者说明与本地测试</summary>

### 源码结构

- `manifest.json` 记录插件信息和脚本加载顺序
- `fp3-core.js`  配置、日志、诊断、事件
- `fp3-bridge.js`  audioplayer 通道接管与恢复
- `fp3-audio.js`  AudioContext / 音频图 / host
- `fp3-direct.js` 负责原生歌词直驱与偏移恢复
- `fp3-lyrics.js` 管理窗口状态、歌词模式和兼容镜像
- `fp3-ncm.js`  NCM 解密
- `fp3-watchdog.js`  停滞看门狗
- `fp3-ui.js`  设置面板
- `fp3-boot.js`  启动入口
- `fp-audio-bus.js`  音频宿主/插槽总线（与 NCMParametricEQ 内副本必须字节一致）
- `preview.jpg`  商店预览图（1200px 宽）

### 构建与测试

在仓库根目录执行以下命令。

```powershell
$env:Path = 'C:\Program Files\nodejs;' + $env:Path
node tests\run.js
powershell -NoProfile -ExecutionPolicy Bypass -File tools\package-plugins.ps1 -OutDir dist -Force
powershell -NoProfile -ExecutionPolicy Bypass -File tools\verify-bundle.ps1 -Path dist
```

</details>

## 许可

[GPL-3.0-or-later](LICENSE)

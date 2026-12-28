# BetterNCM-Plugins 提交文案 — FrontendPlay3

> 提交目标仓库：<https://github.com/BetterNCM/BetterNCM-Plugins>
> 提交内容：在 `plugins-list/` 新增 `FrontendPlay3.json`，让插件出现在 BetterNCM 插件商店/在线列表中。

## 建议 PR 标题

`Add FrontendPlay3 plugin`

## 建议 PR 正文（可直接粘贴）

### 插件信息

- 名称：FrontendPlay3
- 插件仓库：<https://github.com/FFlollipop/FrontendPlay3>
- 默认分支：`main`
- subpath：`/`
- 版本：1.1.0
- 作者：FFlollipop
- BetterNCM 要求：`>= 1.0.0`
- 网易云音乐要求：3.x（`ncm3-compatible: true`，测试环境 3.1.44.205670 / CEF 91）
- 许可证：GPL-3.0-or-later
- 原版插件（2.x 时代，非 3 版本）：LibFrontendPlay — <https://github.com/BetterNCM/LibFrontendPlay>（作者 MicroBlock）；`manifest.json` 已标注 `"fork_of": "LibFrontendPlay"`

### plugins-list 条目

新增文件 `plugins-list/FrontendPlay3.json`：

```json
{
  "name": "FrontendPlay3",
  "repo": "FFlollipop/FrontendPlay3",
  "branch": "main",
  "subpath": "/",
  "author": "FFlollipop"
}
```

### 插件简介

> 本项目是一个 vibecoding 项目（由用户与 AI 编程助手协作完成）。

FrontendPlay3 为网易云音乐 3.x 提供基于 Web Audio 的前端播放、插槽总线与播放恢复功能。自动诊断写盘默认关闭。

播放页的实时状态栏显示播放状态、采样率与输出音量。新增原生桌面歌词直驱模式，沿用网易云的桌面窗口，无需加载第二路音源。首次安装默认仅记录状态，直驱需手动选择。拖动完成后按媒体实际落点刷新双语歌词。提供只读播放快照和换曲、跳转事件，供第三方插件接入。

在「播放」页开启「曲首曲尾淡入淡出」后，时长至少 5 秒且长度已知的前端曲目会在首尾各渐变 1.5 秒。默认关闭。它不预取下一首，也不提供双曲交叉淡化或无缝衔接。

### 检查

- [x] 插件源码位于本地仓库根目录，运行所需 JS、`manifest.json`、`preview.jpg` 均直接可见
- [x] 提供 `LICENSE`（GPL-3.0-or-later），与仓库开源协议一致
- [x] `manifest.json` 字段完整，`injects.Main` 顺序正确，版本号 1.1.0
- [x] `preview.jpg` 已提供并在 manifest 中声明
- [x] 本地测试通过：550 项通过 / 0 失败，未运行容器专项套件
- [x] 打包与 `verify-bundle.ps1` 校验通过
- [x] `.betterncm-ignore` 已排除 `tests/`、`tools/`、`submission/`、`dist/` 等非运行时文件
- [x] 仓库地址与作者已配置为 `FFlollipop`
- [ ] 已推送仓库 `main` 分支，并确认 Raw 文件 / `dist` 可访问
- [ ] PR 已提交到 BetterNCM-Plugins

### 备注

- 插件内部页面底部带「源码仓库」「问题反馈」链接，指向上面插件仓库的地址。
- 当前预构建产物：`dist/FrontendPlay3-1.1.0.plugin`，190,998 字节，SHA-256 `E657D5A8B6B45BBC0D4B94E1F3893F2459CAAFD41E5BF529321C574E281C0EA2`（本地验证版，1.1.0 新版封面）。

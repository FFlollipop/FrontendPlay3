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
- 版本：1.01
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

FrontendPlay3 是面向网易云音乐 3.x 的前端播放层插件：接管 `audioplayer.*`，以 `HTMLAudioElement` + Web Audio API 播放；提供可插拔的 `FPAudioBus` DSP 总线、Worker 优先的 `.ncm` 解密、URL 刷新与有限恢复状态机、停滞看门狗，以及可选的静音 WAV 时钟原生桌面歌词（默认只探测，需在设置中手动开启）。自动诊断写盘默认关闭，写入宿主数据目录；禁用时不接管播放器。配套设置面板支持深色/浅色主题与可拖动浮窗。

### 检查

- [x] 插件源码位于公开仓库根目录，运行所需 JS、`manifest.json`、`preview.jpg` 均直接可见
- [x] 提供 `LICENSE`（GPL-3.0-or-later），与仓库开源协议一致
- [x] `manifest.json` 字段完整，`injects.Main` 顺序正确，版本号 1.01
- [x] `preview.jpg` 已提供并在 manifest 中声明
- [x] 本地测试通过：383 项通过 / 0 失败
- [x] 打包与 `verify-bundle.ps1` 校验通过
- [x] `.betterncm-ignore` 已排除 `tests/`、`tools/`、`submission/`、`dist/` 等非运行时文件
- [x] 仓库地址与作者已配置为 `FFlollipop`
- [ ] 已推送仓库 `main` 分支，并确认 Raw 文件 / `dist` 可访问
- [ ] PR 已提交到 BetterNCM-Plugins

### 备注

- 插件内部页面底部带「源码仓库」「问题反馈」链接，指向上面插件仓库的地址。
- 当前预构建产物：`dist/FrontendPlay3-1.01.plugin`，168,910 字节，SHA-256 `1663B65FD3B9257512CBBF3D6F7487F697AD498B9CCEF9D25F8F53B79FDC737C`（GitHub 链接版）。

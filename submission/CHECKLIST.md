# FrontendPlay3 上架检查清单

参考规则：<https://github.com/std-microblock/chromatic/wiki/%E6%8F%92%E4%BB%B6%E5%95%86%E5%BA%97%E4%B8%8A%E6%9E%B6%E6%8F%92%E4%BB%B6%E6%96%B9%E5%BC%8F%E5%8F%8A%E5%87%86%E5%88%99#%E4%B8%8A%E6%9E%B6%E6%96%B9%E5%BC%8F>

> 本项目是一个 vibecoding 项目（由用户与 AI 编程助手协作完成）。

## 一、本地验证结果

本仓库是独立发布仓库，前端运行文件在仓库根目录，`subpath` 为 `/`。

- [x] 运行文件位于根目录：10 个 JS + `manifest.json` + `preview.jpg`
- [x] `manifest.json`：`name` / `slug` / `version` 1.1.0 / `ncm3-compatible: true` / `injects.Main` 顺序正确
- [x] `"fork_of": "LibFrontendPlay"` 已标注原版（2.x 原版，非 3 版本，<https://github.com/BetterNCM/LibFrontendPlay>）
- [x] `preview.jpg` 1200×675，99,382 字节
- [x] `LICENSE`（GPL-3.0-or-later）存在
- [x] `.betterncm-ignore` 已忽略 `README.md`、`LICENSE`、`.gitignore`、`.betterncm-ignore`、`tests/`、`tools/`、`submission/`、`dist/`
- [x] `.gitignore` 存在
- [x] 播放与歌词回归共 550 项通过，0 项失败。未运行容器专项套件。
- [x] 打包与校验通过（`tools\package-plugins.ps1 -OutDir dist -Force`、`tools\verify-bundle.ps1 -Path dist`）
- [x] 当前预构建：`dist/FrontendPlay3-1.1.0.plugin`，190,998 字节，SHA-256 `E657D5A8B6B45BBC0D4B94E1F3893F2459CAAFD41E5BF529321C574E281C0EA2`

- [x] 本地浏览器回归通过，包内运行文件与源码逐项一致。本次修订尚未在用户客户端替换安装。

## 二、发布检查（等待授权）

- [x] 仓库地址与作者已配置为 `FFlollipop`（`fp3-ui.js`、`manifest.json`、`README.md`、`submission/`）
- [x] 已按最终源码重新运行测试与打包，新哈希已记录并覆盖 `dist/FrontendPlay3-1.1.0.plugin`
- [ ] 收到维护者明确指令后，再提交和推送当前版本。
- [ ] 创建 Release `v1.1.0`，上传 `dist/FrontendPlay3-1.1.0.plugin` 与预览图
- [ ] 确认 GitHub 仓库中的原始文件可访问，仓库公开
- [ ] 向 BetterNCM-Plugins 提交 PR：新增 `plugins-list/FrontendPlay3.json`（内容见 `submission/plugins-list/FrontendPlay3.json` 与 `submission/PR.md`）
- [ ] 安装真机验证：下载 Release / dist 插件放入 `C:\betterncm\plugins\`，确认商店中显示名称、描述与预览图

## 三、上架规则对照

- [ ] 发布时确认线上源码与本地包一致
- [x] 可直接安装：打包脚本只产出插件文件（10 JS + manifest + preview），并强制校验入口、契约与 `node --check`
- [x] 元数据完整：`manifest.json`、`preview.jpg`、`README.md`
- [x] 插件设置页包含仓库与反馈入口（`fp3-ui.js` 页脚，指向 <https://github.com/FFlollipop/FrontendPlay3>）
- [x] 变体/移植来源：`fork_of: LibFrontendPlay`，README 和商店描述均写明原版作者 MicroBlock 与原版 GitHub 地址
- [x] 预览图：JPG，1200px 宽
- [x] 本地仓库根目录存在 `LICENSE`
- [ ] 完成发布检查

## 四、相关仓库

- FrontendPlay3：<https://github.com/FFlollipop/FrontendPlay3>
- 可选搭配 NCMParametricEQ（独立仓库，分开发布）：<https://github.com/FFlollipop/NCMParametricEQ>

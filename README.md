<p align="center">
  <img src="web/public/loopra-logo.svg" alt="Loopra" width="88"/>
</p>

<h1 align="center">Loopra</h1>

<p align="center">
  <strong>本地代码库的 AI 编码中枢</strong><br/>
  让 AI 在你的仓库里持续推理、执行工具、接受审批并记住上下文。
</p>

<p align="center">
  <a href="https://loopra.cn"><img alt="Website" src="https://img.shields.io/badge/website-loopra.cn-2F80ED"/></a>
  <a href="https://github.com/ezdemo/loopra-release/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/ezdemo/loopra-release?display_name=tag&sort=semver&label=release"/></a>
  <a href="https://github.com/ezdemo/loopra/actions/workflows/backend.yml"><img alt="Backend CI" src="https://img.shields.io/github/actions/workflow/status/ezdemo/loopra/backend.yml?branch=main&label=backend%20ci"/></a>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-green"/></a>
</p>

<p align="center">
  <a href="#highlights">Highlights</a> ·
  <a href="#install">Install</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="docs/USER_GUIDE.md">User Guide</a> ·
  <a href="#documentation">Docs</a>
</p>

---

## Highlights

- **持续执行**：检索、编辑、运行命令、读取结果，然后继续推理，直到交付或需要你决策。
- **本地优先**：文件、命令和 Git 发生在本机；会话与配置保存在 `~/.loopra`。
- **可控自动化**：`free` / `approval` / `auto` 三档审批、工作区写入边界、隔离 Git worktree。
- **长任务续航**：JSONL 会话、上下文压缩、项目记忆、Goal / Checklist，重开还能接上。
- **开放扩展**：MCP、OpenAPI、连接器、技能和 JS/TS 插件接入同一条工具链。
- **多模型与多引擎**：Chat Completions / Responses / Anthropic；Loopra Native、Claude Code、Codex、Devin 或 SolonCode。
- **入口自由**：Web、桌面、终端、编辑器 ACP、移动端和飞书 Bot。

## Screenshots

桌面与 Web 工作台：

<p align="center">
  <img src="docs/assets/chat.png" alt="会话" width="100%"/><br/>
  <sub>会话：工具执行、代码渲染与文件变更一目了然</sub>
</p>

<p align="center">
  <img src="docs/assets/settings.png" alt="偏好设置" width="100%"/><br/>
  <sub>偏好设置：外观、语言、缩放与通知</sub>
</p>

<p align="center">
  <img src="docs/assets/connectors.png" alt="连接器" width="100%"/><br/>
  <sub>连接器：飞书、Notion、Gmail 等一键接入</sub>
</p>

移动端（[Loopra Mobile](docs/MOBILE.md)）远程连接桌面，随时随地驱动会话：

<p align="center">
  <img src="docs/assets/mobile.jpg" alt="Loopra Mobile" width="100%"/><br/>
  <sub>会话列表与项目筛选 · Markdown、图片与代码渲染 · 主题、字号与桌面连接</sub>
</p>

## Install

命令行：

```powershell
# Windows PowerShell
irm https://raw.githubusercontent.com/ezdemo/loopra-release/main/.release/setup.ps1 | iex
```

```bash
# macOS / Linux
curl -fsSL https://raw.githubusercontent.com/ezdemo/loopra-release/main/.release/setup.sh | bash
```

桌面端：

```powershell
# Windows PowerShell
irm https://raw.githubusercontent.com/ezdemo/loopra-release/main/.release/setup-gui.ps1 | iex
```

```bash
# macOS / Linux
curl -fsSL https://raw.githubusercontent.com/ezdemo/loopra-release/main/.release/setup-gui.sh | bash
```

<details>
<summary>国内镜像与指定版本</summary>

```powershell
# Windows PowerShell
irm https://raw.githubusercontent.com/ezdemo/loopra-release/main/.release/setup-mirror.ps1 | iex
```

```bash
# macOS / Linux
curl -fsSL https://raw.githubusercontent.com/ezdemo/loopra-release/main/.release/setup-mirror.sh | bash
```

设置 `LOOPRA_VERSION=v26.10.2901` 安装指定版本；设置 `LOOPRA_MIRROR` 指定镜像。完整选项见[安装说明](docs/USER_GUIDE.md#安装)。

</details>

## Quick Start

```bash
loopra            # 打开 Web 工作台
loopra web 4567   # 固定端口
loopra tui        # 在当前目录打开终端会话
loopra acp        # 作为 ACP Agent 接入编辑器
```

首次启动后，在工作台「设置 → 模型供应商」配置模型渠道。浏览器和桌面窗口共享同一个工作台进程；`loopra tui` 会拉起独立的 `loopra acp` 会话，并沿用 `~/.loopra` 配置。

右键单击最左侧导航栏的图标或空白处，可切换主题、切换办公与编程模式、显示或隐藏宠物。没有可用宠物时，点击「显示宠物」会打开宠物设置。

桌面宠物会跟随拖动方向转身、起跳或落地。右键单击宠物可调整大小、重置位置或关闭宠物。聚焦宠物后，方向键可微调位置，`Home` 可将它移回主屏右下角。启动、拔掉显示器或更改分辨率后，如果宠物完全离屏，它会自动回到主屏中央。

右键单击会话栏的会话、项目或智能体，可直接重命名会话、复制标题或调整顺序。办公模式还支持将会话移到其他项目或「未分类」。两栏都支持聚焦后按 `Shift+F10` 打开菜单。

在输入框、选中的文字、网页链接、图片和音视频上右键单击，可使用浏览器的原生菜单。普通按钮、标签栏和工作台空白处不弹出浏览器菜单。

```text
你的入口：Web / Desktop / Terminal / Editor / Mobile / Feishu
                         ↓
                 Loopra 本地运行时
                         ↓
          模型 × 工具 × 审批 × 记忆 × 项目
```

## Use It Your Way

| 场景 | 入口 |
|---|---|
| 完整项目管理、聊天、Git、文件、插件 | `loopra` / 桌面端 |
| 留在终端和当前项目目录 | `loopra tui` |
| 从编辑器调用 Loopra Native | `loopra acp` |
| 手机远程连接 | [Loopra Mobile](docs/USER_GUIDE.md#loopra-mobile) |
| 飞书单聊 / 群聊 | [飞书 Bot](docs/USER_GUIDE.md#飞书-bot) |

### 内置终端

点击终端面板「＋」旁的下拉箭头，选择 Shell 在当前项目目录新建标签页。点击名称右侧的星标设置默认终端，之后点「＋」或首次打开空面板时使用。偏好按服务地址保存在本机，切换默认项不会中断已有会话。

Windows 自动识别 PowerShell 7、Windows PowerShell、CMD 和 Git Bash。macOS 和 Linux 提供登录 Shell 及已安装的 Bash、Zsh、Fish、sh 和 PowerShell。菜单只列出服务端检测到的选项。

## Documentation

| 文档 | 内容 |
|---|---|
| [完整使用指南](docs/USER_GUIDE.md) | 安装、模型、工具、插件、MCP、协作、审批、配置和开发 |
| [架构指南](docs/ARCHITECTURE.md) | 目录职责、依赖装配、配置加载和请求链路 |
| [插件文档](docs/PLUGIN.md) | JS/TS 插件、工具、钩子、页面后端和 GitHub 插件源 |
| [API 契约](docs/API_CONTRACT.md) | REST 路径、鉴权、响应形状和连接器接口 |
| [移动端文档](docs/MOBILE.md) | Android / iOS、远程中继和协议互操作 |
| [上下文管理](docs/CONTEXT_COMPACTION.md) | 循环内压缩、工具结果取回和前缀缓存 |

## License

[MIT](LICENSE) © 2026 Sorghum

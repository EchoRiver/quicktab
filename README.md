# QuickTab

**[中文](README.md) | [English](README.en.md)**

轻量、极速、专为效率打造的 Windows 多标签文件管理器（基于 **Tauri 2 + Rust + React**）。

## 界面预览

![QuickTab 主界面](docs/screenshot-main.png)

## 核心特性

- **多标签 & 左右分屏**：支持标签拖拽排序、文件夹拖到标签栏/空白处/`+` 按钮直接新建标签、右键关闭左侧/右侧/其他标签、工作区快照与会话自动记忆。
- **全局唤出 & 托盘常驻**：原生 `Alt + E` 秒唤出 / 隐藏，`Ctrl + M` 最小化，支持**开机自启**与**启动时隐藏到托盘**。
- **轻量 Git 仓库感知**：纯 Rust 向上探测 `.git`（非仓库零开销跳过）；路径栏显示当前分支与改动数，列表视图和网格视图同步显示 `M / U / A / D / R / !` 状态角标，右键一键打开仓库根目录或终端查看变更。
- **Everything IPC 全盘秒搜**：自动探测本机运行中的 Everything（兼容 1.4 / 1.5a），通过原生 `WM_COPYDATA` IPC 毫秒级检索（无 Everything 时自动回退 `es.exe` 或跳过 `node_modules / .git / target` 的目录遍历）。
- **按格式智能预览（`Space`）**：
  - **Markdown**：默认排版渲染（标题、表格、任务列表、可复制代码块），一键切换源码；
  - **JSON**：自动格式化、行号与语法着色；
  - **CSV / TSV**：粘性表头表格视图；
  - **HTML**：沙箱安全预览；
  - **代码 / 文本 / 图片 / 视频 / 音频 / PDF**：行号显示与一键复制全文。
- **软件内原生回收站**：左侧栏点击打开软件内回收站视图（直连 Windows 系统回收站，支持搜索、批量还原、彻底删除、二次确认清空），也支持将文件直接拖到左侧回收站删除。
- **Windows 原生集成**：`Shift + 右键` 呼出原生系统菜单（`IContextMenu`）、系统级文件剪贴板（`CF_HDROP`）、外部拖入导入与实时目录监听。
- **清晰渲染 & 低占用**：针对 Windows WebView2 优化 ClearType 渲染，浅色 / 深色 / 跟随系统主题一键切换。

## 常用快捷键

| 快捷键 | 功能 |
| :--- | :--- |
| `Alt + E` | 全局唤出 / 隐藏到托盘 |
| `Ctrl + M` | 最小化窗口 |
| `Ctrl + K` | 命令面板（Everything 秒搜 / 快速跳转 / 快捷操作） |
| `Ctrl + F` | 当前目录实时过滤（支持拼音首字母 / 全拼） |
| `Ctrl + E` | 切换左右双栏分屏 |
| `Ctrl + T` / `Ctrl + W` | 新建 / 关闭标签页 |
| `Ctrl + Shift + T` | 恢复最近关闭的标签页 |
| `Ctrl + 1~9` | 快速切换标签页 |
| `Ctrl + L` / `Alt + D` | 聚焦地址栏 |
| `Alt + T` | 在当前目录打开终端（CMD / PowerShell / Windows Terminal） |
| `Space` | 打开 / 关闭快速预览（上下方向键切换文件） |
| `F2` / `Ctrl + Z` | 重命名 / 撤销 |
| `Shift + 右键` | 呼出 Windows 原生右键菜单 |

## 系统兼容性

- **Windows 10 / Windows 11（64 位）**
- Windows 11 自带 WebView2；极少数未预装 WebView2 的 Win10 系统，`.exe` 安装器会自动引导安装。
- **Git** 与 **Everything** 均为可选增强组件，未安装/未启动时会自动静默降级，不影响其他功能。

## 下载与安装

前往仓库右侧 **[Releases](https://github.com/EchoRiver/quicktab/releases)** 页面下载最新的 `.exe` 安装包即可使用。

> 提示：安装版首次打开后，可在「设置」中按需开启**开机自启**和**启动时隐藏到托盘**。

## 本地开发与构建

环境要求：Node.js 18+、Rust (stable)、Windows WebView2。

```bash
# 安装前端依赖
npm install

# 启动桌面端开发预览
npm run tauri dev

# 打包 Windows NSIS 安装包
npm run tauri build
```

## 自动发布 Release

仓库已配置 [`.github/workflows/release.yml`](.github/workflows/release.yml)，推送版本号标签即可由 GitHub Actions 自动编译并发布 `.exe` 安装包：

```bash
git tag v0.1.0
git push origin v0.1.0
```

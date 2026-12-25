# 多 Tab 文件管理器（暂定名：TabFiler）需求文档

> 文档版本：v1.0  
> 更新日期：2026-12-24  
> 目标平台：Windows 10 / Windows 11（64 位）  
> 技术栈：Tauri 2（Rust）+ React + TypeScript + Vite

---

## 1. 产品定位与核心原则

### 1.1 一句话定位
做一个**极速、克制、零臃肿**的 Windows 多 Tab 文件管理器——解决日常最高频的 6 个痛点，不堆低频功能。

### 1.2 核心设计原则
1. **做减法**：只做每天都会用到的核心能力，界面干净利落，零广告、零多余插件系统。
2. **速度优先**：打开快、切 Tab 快、万级目录不卡、普通右键秒弹。
3. **高频自研，低频兜底**：核心浏览、Tab、分屏、过滤、预览自己做好；复杂且易卡顿的系统扩展（如 7-Zip、Git、网盘右键菜单）按需交给 Windows 原生能力兜底。
4. **Windows 原生习惯**：仅面向 Windows，不引入跨平台抽象包袱，直接遵循盘符、反斜杠、回收站、`explorer.exe`、`wt.exe` 等 Windows 直觉。

---

## 2. 核心痛点与非目标

### 2.1 要解决的 6 大痛点
| 编号 | 痛点 | 本产品解法 |
| :--- | :--- | :--- |
| P-01 | 窗口太乱，重启后上次目录全丢 | 单窗口多 Tab + 独立历史栈 + 退出自动保存会话 + 工作区一键恢复 |
| P-02 | 两目录间挪文件来回切换麻烦 | 一键左右分屏 + 拖动文件悬停到目标 Tab 上自动切页 |
| P-03 | 启动慢、大目录卡顿、切 Tab 延迟 | Tauri 2 + Rust 异步读目录 + 前端虚拟滚动 + 图标/缩略图懒加载缓存 |
| P-04 | 跳转和找文件不够顺手 | 极简收藏夹 + 当前目录即打即滤（后期加拼音）+ 全局搜索（可借力 Everything） |
| P-05 | 高频小动作繁琐 | 一键复制路径、开终端、开编辑器、快速新建、`Space` 快速预览 |
| P-06 | 第三方右键菜单拖慢日常操作，但偶尔又必须用 | **平时普通右键**弹自绘极简菜单（0 延迟）；**`Shift + 右键`**（或点「系统菜单」）按需弹出 Windows 原生 `IContextMenu` |

### 2.2 非目标（Explicit Non-Goals）
为防止后期功能膨胀，以下能力**明确不做**：
- 不做内置压缩/解压浏览管理器（需要时用 `Shift + 右键` 调 7-Zip/WinRAR 等）
- 不做 FTP / SFTP / WebDAV 等网络协议客户端
- 不做自建全盘文件索引服务（全局搜索优先借力本机 Everything）
- 不做复杂插件市场、重型皮肤商店、大量花哨动画

---

## 3. 技术架构与精简依赖

- **桌面框架**：Tauri 2（利用 Win10/11 自带 WebView2，安装包小、启动快）
- **前端**：
  - React + TypeScript + Vite
  - **Zustand**：管理 Tab、分屏、历史栈、收藏夹、工作区、会话状态
  - **`@tanstack/react-virtual`**：万级文件列表虚拟滚动
  - **Tailwind CSS + CSS 变量**：极简浅色/深色主题
  - **`lucide-react`**：统一克制的线性图标
- **后端（Rust / `src-tauri`）**：
  - 异步目录读取与文件操作
  - **`trash`**：安全删除至 Windows 回收站
  - **`notify`**：监听目录变更，外部修改自动刷新
  - **`windows-rs`**（Windows 专属）：提取系统图标/缩略图、触发 `Shift + 右键` 原生 `IContextMenu`、处理隐藏/系统文件属性

---

## 4. 界面布局草图

```text
+-----------------------------------------------------------------------+
| [Tab 1: project x] [Tab 2: Downloads x] [+]        [分屏] [工作区] _ □ x |
+-----------------------------------------------------------------------+
| [<] [>] [^] | D:\project\tool  (面包屑 / 点击可编辑路径)  | [过滤...]  |
+-------------+---------------------------------------------------------+
| 快捷访问     | 名称                    | 修改时间         | 大小      |
|  桌面        | ------------------------------------------------------- |
|  下载        | [D] docs                | 2026-12-24 19:41 | --        |
|  文档        | [D] src                 | 2026-12-24 19:40 | --        |
| 收藏夹       | [F] README.md           | 2026-12-24 19:39 | 4.2 KB    |
|  tool        |                                                         |
|  notes       |        (开启分屏时，此处为可拖拽分隔条 + 右侧 Pane)       |
| 此电脑       |                                                         |
|  C:\         |                                                         |
|  D:\         |                                                         |
+-------------+---------------------------------------------------------+
| 3 项 | 已选 1 项 (4.2 KB) | 剩余空间 128.4 GB                           |
+-----------------------------------------------------------------------+
```

---

## 5. 功能需求（分期规划）

### 5.1 P0 — 最小可用版（能每天真用起来）

1. **多 Tab 与会话管理**
   - 支持新建、关闭、切换、双击/中键关闭 Tab。
   - 每个 Tab 独立维护：当前路径、前进/后退历史栈、滚动位置、排序方式、选中项。
   - 支持关闭后恢复（`Ctrl + Shift + T`）。
   - 退出程序时自动持久化当前所有 Tab（与分屏状态），下次启动自动恢复。
2. **顶部固定文件夹 & 颜色标记**
   - 支持将任意常用文件夹**固定到顶部 Tab 栏左侧固定区**（右键菜单「固定到顶部」或直接拖动文件夹到固定区）。
   - 固定项不受 `Ctrl + W` 误关影响，永久持久化，点击秒切对应目录。
   - 支持为每个固定文件夹**自定义颜色标记**（提供 8 个克制的低饱和预设色：蓝、琥珀黄、翠绿、青、紫、玫红、橙、灰），通过彩色文件夹图标 / 圆点 / 柔和色条一眼区分分类（如工作、代码、素材、临时）。
   - *轻量化延伸*：普通目录列表中的子文件夹也支持右键「置顶到当前目录顶部」并标记颜色（同一套本地 JSON 映射存储）。
3. **导航与侧边栏**
   - 快捷访问：桌面、下载、文档、图片（通过 Windows 系统路径动态获取）。
   - 此电脑：列出可用盘符（盘符、卷标、可选剩余空间）。
   - 收藏夹：支持把当前目录加入收藏、移除、拖拽排序（本地 JSON 持久化）。
   - 地址栏：面包屑点击跳转；点击空白处或 `Ctrl + L` 切换为文本输入框，支持直接输入路径并回车跳转（无效路径给出轻量提示）。
4. **高性能文件列表**
   - 异步读取目录内容，区分文件夹与文件，默认文件夹置顶。
   - 使用虚拟滚动渲染，万级文件列表不卡顿。
   - 支持点击列头排序：名称、修改时间、类型、大小（升序/降序切换）。
   - 支持切换「显示/隐藏隐藏文件」。
   - 支持多选（`Ctrl` 点选、`Shift` 连选、`Ctrl + A` 全选）。
   - 底部状态栏显示：总项数、已选数量与文件总大小、当前盘符剩余空间。
5. **基础文件操作**
   - 打开文件/进入目录（双击或 `Enter`）；文件使用系统默认程序打开。
   - 双击文件列表**空白区域**返回上一级目录。
   - 新建文件夹 / 新建空文件（列表内联或轻量弹窗输入名称，自动校验非法字符）。
   - 重命名（`F2` 内联编辑，**自动只选中文件名部分，不选中扩展名**）。
   - 复制 / 剪切 / 粘贴（`Ctrl + C / X / V`），支持应用内操作并兼容系统剪贴板文件列表（`CF_HDROP`，视实现复杂度先保证应用内丝滑）。**已剪切的项在列表中呈半透明状态**，直到粘贴或取消剪切。
   - 删除（`Delete` 默认移入系统回收站；`Shift + Delete` 二次确认后永久删除）。
   - 重名冲突处理：提供跳过 / 覆盖 / 自动重命名（保留两者）。
6. **当前目录实时过滤**
   - 按 `Ctrl + F` 聚焦过滤框，输入关键字毫秒级过滤当前目录条目（不区分大小写）。
   - 按 `Esc` 清空并退出过滤。
7. **极简右键菜单与高频小动作**
   - 普通右键弹出**自绘极简菜单**（0 延迟）：
     - 打开 / 在新 Tab 中打开（文件夹）
     - 复制 / 剪切 / 粘贴 / 重命名 / 删除到回收站
     - 复制完整路径（`D:\a\b.txt`）/ 复制正斜杠路径（`D:/a/b.txt`，方便写代码与脚本）/ 复制仅文件名（含或不含扩展名）
     - 在此处打开 **CMD**（默认直接启动 `cmd.exe`，工作目录为当前目录，支持空格/中文路径与跨盘符；可在设置中切换为 PowerShell 或 Windows Terminal `wt.exe`）
     - 工具栏提供终端快捷图标，并支持快捷键 **`Alt + T`** 一键在当前目录打开 CMD
     - 在系统资源管理器中显示（`explorer.exe /select,`）
     - 在 VS Code 中打开（若本机检测到 `code`）
     - 属性（调用系统属性对话框或预留到 P2）

### 5.2 P1 — 核心爽点版（真正变顺滑）

1. **一键左右分屏**
   - 按 `Ctrl + E` 或点击顶部按钮切换单栏 / 左右双栏。
   - 两个 Pane 各自拥有独立路径、历史、过滤与激活焦点（视觉上有克制的高亮边框区分）。
   - 支持拖动中间分隔条调整宽度比例。
2. **拖拽体验**
   - 应用内拖动文件/文件夹到：
     - 当前目录中的其他子文件夹（移动，按住 `Ctrl` 为复制）；
     - 顶部其他 Tab 标签上，**悬停 400ms 自动切换到该 Tab**，松开即移动/复制；
     - 另一个分屏 Pane 内；
     - 左侧收藏夹/快捷目录项上。
3. **`Space` 轻量快速预览**
   - 选中文件后按 `Space` 弹出轻量悬浮预览层，再按 `Space` 或 `Esc` 关闭，支持方向键 `↑ / ↓` 连续切换预览相邻文件。
   - **内置预览格式**（复用 WebView2 原生能力，几乎零额外体积）：
     - 图片：`png` / `jpg` / `jpeg` / `gif` / `webp` / `svg` / `bmp` / `ico`（适应窗口/缩放）
     - 纯文本与代码：`txt` / `log` / `json` / `xml` / `yaml` / `ini` / `csv` / `js` / `ts` / `py` / `rs` / `html` / `css` 等（默认读取前 512 KB，避免超大文件卡死）
     - Markdown：渲染预览
     - PDF：复用 WebView2 原生 PDF 预览
     - 常见音视频：`mp4` / `webm` / `mp3` / `wav` / `ogg` 等（HTML5 原生播放）
   - **不硬塞的重型格式**：`docx` / `xlsx` / `pptx`、PSD、CAD 等不内置重型解析器；双击调用系统默认程序打开（后期可选接入外部预览器如 QuickLook）。
4. **工作区（Workspace）**
   - 支持将当前窗口的一组 Tab + 分屏状态保存为命名工作区（轻量 JSON）。
   - 支持一键切换工作区、重命名、删除。
5. **目录实时监听**
   - 使用 Rust `notify` 监听当前可见 Tab 的目录变化（带防抖合并，如 150ms），外部创建/删除/重命名时自动刷新列表并尽量保留滚动位置与选中态。
6. **系统托盘常驻 & 全局热键唤出（`Alt + E`）**
   - 使用 `tauri-plugin-global-shortcut` + Tauri 2 原生系统托盘，默认点击 `×` 隐藏到托盘（托盘右键可彻底退出）。
   - 在任意界面按 **`Alt + E`** 瞬间唤起并置顶聚焦窗口（若当前已在最前则自动隐藏，支持 Toggle；可在设置中自定义或关闭热键以避免冲突）。

### 5.3 P2 — 完全体（补齐系统深度体验）

1. **`Shift + 右键` Windows 原生 `IContextMenu`**
   - 平时普通右键保持自绘极简菜单（0 延迟）。
   - 按 **`Shift + 右键`**，或在自绘菜单最底部点击 **「系统菜单...」** 时，按需通过 `windows-rs` 调用目标路径的 Windows 原生 `IContextMenu`，原地弹出完整系统菜单（包含 7-Zip、Git、TortoiseSVN、OneDrive/网盘、杀软等所有 Shell 扩展）。
   - 单选、多选、空白处右键（目录背景菜单）均应逐步支持。
2. **系统原生图标与缩略图缓存**
   - 按可视区域懒加载文件真实图标与图片/视频缩略图，后端做内存 LRU 缓存，避免重复调用 Shell API。
3. **拼音首字母过滤**
   - 当前目录过滤支持中文拼音与拼音首字母匹配（如输入 `wd` 匹配「文档」）。
4. **全局递归搜索**
   - 优先检测本机是否安装了 Everything（调用 `es.exe` 实现秒级全盘/指定目录搜索）。
   - 未安装时回退为 Rust 异步多线程遍历（可中止、流式返回前 N 条结果）。
5. **外部双向拖拽（OLE Drag & Drop）**
   - 支持从桌面 / 资源管理器 / 浏览器 / 微信拖入文件；
   - 支持将文件从本工具拖出至其他 Windows 应用。
6. **克制型小工具（按需）**
   - 简单的批量重命名（查找替换 / 前后缀 / 序号）。

---

## 6. 快捷键规范

| 快捷键 | 功能 | 阶段 |
| :--- | :--- | :--- |
| `Ctrl + T` | 新建 Tab | P0 |
| `Ctrl + W` | 关闭当前 Tab | P0 |
| `Ctrl + Shift + T` | 恢复最近关闭的 Tab | P0 |
| `Ctrl + Tab` / `Ctrl + Shift + Tab` | 下一个 / 上一个 Tab | P0 |
| `Ctrl + 1~9` | 切换到对应序号 Tab | P0 |
| `Ctrl + L` / `Alt + D` | 聚焦并选中地址栏 | P0 |
| `Alt + ←` / `Alt + →` | 后退 / 前进 | P0 |
| `Alt + ↑` / `Backspace` | 返回上级目录 | P0 |
| `Ctrl + F` | 聚焦当前目录过滤框 | P0 |
| `F2` | 重命名选中项 | P0 |
| `F5` | 手动刷新当前目录 | P0 |
| `Delete` / `Shift + Delete` | 移入回收站 / 永久删除 | P0 |
| `Ctrl + C` / `X` / `V` | 复制 / 剪切 / 粘贴 | P0 |
| `Ctrl + Shift + C` | 复制选中项完整路径 | P0 |
| `Ctrl + Shift + N` | 新建文件夹 | P0 |
| `Alt + T` | 在当前目录打开 CMD | P0 |
| `Ctrl + E` | 切换左右分屏 | P1 |
| `Space` | 快速预览 / 关闭预览 | P1 |
| `Alt + E` | 全局热键：唤出 / 隐藏窗口 | P1 |
| `Shift + 右键` | 弹出 Windows 原生 `IContextMenu` | P2 |

---

## 7. 核心数据结构设计（概念模型）

所有用户数据以轻量 JSON 保存在 `%APPDATA%\TabFiler\` 下：
- `session.json`：上次退出时的窗口状态、Tab 列表、分屏状态
- `favorites.json`：侧边栏收藏夹
- `pinned_folders.json`：顶部固定文件夹与目录内颜色标记（`path -> { color, pinTopBar, pinInDir, label?, order }`）
- `workspaces.json`：保存的工作区集合
- `settings.json`：少量必要配置（主题、是否显示隐藏文件、默认终端等）

```ts
export interface FileEntry {
  name: string;
  path: string;
  isDir: boolean;
  isHidden: boolean;
  isSystem: boolean;
  size: number;          // 目录为 0
  modifiedMs: number;    // Unix ms
  extension: string;     // 小写，无点，目录为空
}

export interface TabState {
  id: string;
  title: string;         // 目录名或盘符
  path: string;
  history: string[];
  historyIndex: number;
  scrollTop: number;
  pinned?: boolean;
  sortBy: "name" | "modified" | "size" | "type";
  sortOrder: "asc" | "desc";
}

export interface Workspace {
  id: string;
  name: string;
  splitEnabled: boolean;
  splitRatio: number;    // 0.2 ~ 0.8
  leftTabs: TabState[];
  leftActiveTabId: string;
  rightTabs: TabState[];
  rightActiveTabId: string | null;
}
```

---

## 8. 前后端通信接口（Tauri Commands 草案）

### P0 必须命令
- `list_dir(path: string, show_hidden: boolean) -> Vec<FileEntry>`
- `list_drives() -> Vec<DriveInfo>`
- `get_known_folders() -> KnownFolders`（桌面/下载/文档/图片）
- `open_path(path: string)`（系统默认程序打开）
- `reveal_in_explorer(path: string)`（`explorer.exe /select,`）
- `open_terminal(dir_path: string, shell?: "cmd" | "powershell" | "wt")`（默认 `"cmd"`，工作目录设为 `dir_path`，支持跨盘符与中文/空格路径）
- `open_in_vscode(path: string)`（可选）
- `create_dir(parent: string, name: string)`
- `create_file(parent: string, name: string)`
- `rename_entry(path: string, new_name: string)`
- `delete_entries(paths: Vec<string>, permanent: boolean)`
- `copy_or_move_entries(sources: Vec<string>, dest_dir: string, is_move: boolean, conflict: ConflictPolicy)`

### P1 / P2 扩展命令
- `watch_dir(pane_id: string, path: string)` / `unwatch_dir(pane_id: string)`（事件：`dir-changed`）
- `read_text_preview(path: string, max_bytes: usize) -> TextPreview`
- `show_native_context_menu(paths: Vec<string>, screen_x: i32, screen_y: i32, is_background: boolean)`（P2）
- `get_file_icon(path: string)`（P2，Base64 或自定义协议）
- `search_files(root: string, query: string)`（P2，优先 Everything）

---

## 9. 非功能目标（性能与体验红线）

| 指标 | 目标 |
| :--- | :--- |
| 冷启动至可交互 | < 0.5 ~ 0.8 秒 |
| 常规目录（< 500 项）切换 | < 30 ms |
| 大目录（10,000 项）列表滚动 | 流畅无明显掉帧（虚拟滚动） |
| 普通自绘右键菜单弹出 | < 16 ms（视觉上 0 延迟） |
| 空闲常驻内存 | 控制在 80 ~ 150 MB 以内 |
| 安装包体积 | < 15 MB |

---

## 10. UI 视觉与配色规范

整体风格：**冷灰分层 + 单一克制强调色（蓝）**，默认跟随系统浅色/深色，支持手动切换；用 1 阶明暗差自然区隔层次，减少粗边框视觉噪音。

| 层级 / 用途 | 浅色模式（Light） | 深色模式（Dark） |
| :--- | :--- | :--- |
| 窗口背景 / Tab 栏 / 侧边栏 | `#F3F4F6` | `#16181D` |
| 主文件列表背景 | `#FFFFFF` | `#1D2026` |
| 悬停行（Hover） | `#F3F4F6` | `#262A33` |
| 选中行（Selected） | `#E0ECFF` | `#1E3A5F` |
| 边框 / 分隔线 | `#E5E7EB` | `#2A2F3A` |
| 主文字（文件名） | `#111827` | `#E6E8EE` |
| 次要文字（时间/大小/路径） | `#6B7280` | `#8B93A7` |
| 强调色（Accent） | `#2563EB` | `#3B82F6` |
| 默认文件夹图标 | `#D97706` | `#F59E0B` |
| 危险操作（永久删除） | `#DC2626` | `#EF4444` |

- **固定文件夹预设色板**（8 色，用于顶部固定区与目录内文件夹标色）：
  - 蓝 `#3B82F6`、琥珀黄 `#F59E0B`、翠绿 `#10B981`、青 `#06B6D4`、紫 `#8B5CF6`、玫红 `#F43F5E`、橙 `#F97316`、灰 `#6B7280`
- **字体与数字**：Windows 优先 `Segoe UI Variable` / `Segoe UI` + `Microsoft YaHei UI`；文件大小与修改时间启用 `tabular-nums` 等宽数字对齐。

---

## 11. 里程碑与验收标准

- **Milestone 1（P0 完成）**：
  - 能够替代日常 80% 的文件浏览、多目录切换、复制移动重命名删除操作；
  - 关闭重开完整恢复所有 Tab；
  - 10,000 文件测试目录可快速打开并流畅滚动；
  - 右键菜单秒弹，可一键复制路径、开终端、在资源管理器中定位。
- **Milestone 2（P1 完成）**：
  - 一键分屏流畅可用；
  - 文件拖到其他 Tab 悬停 400ms 自动切页并完成移动/复制；
  - 按 `Space` 可即时预览图片和文本/代码；
  - 外部新增/删除文件时列表自动刷新。
- **Milestone 3（P2 完成）**：
  - `Shift + 右键` 可正常弹出并执行 7-Zip / Git 等第三方扩展菜单项；
  - 图标与缩略图缓存生效，无重复卡顿；
  - 具备全局快速搜索能力（Everything 优先）。

---

## 12. 待确认事项

1. **最终产品名称**：暂定 `TabFiler`，确认最终英文名与窗口标题。
2. **默认主题**：默认跟随系统浅色/深色，还是固定深色/浅色。
3. **右键快捷动作**：除「开终端」「在资源管理器显示」「复制路径」外，是否还需要「用 VS Code 打开」或其它固定工具。
4. **环境确认**：开始搭建 P0 工程前，检查本机 `node`、`pnpm`/`npm`、`rustc`/`cargo` 与 Windows MSVC 工具链是否就绪。

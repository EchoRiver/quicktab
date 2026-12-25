# QuickTab

**[中文](README.md) | [English](README.en.md)**

A lightweight, blazing-fast multi-tab file manager for Windows built with **Tauri 2 + Rust + React**.

## Preview

![QuickTab Main Window](docs/screenshot-main.png)

## Features

- **Multi-Tab & Dual-Pane Split**: Drag-and-drop tab reordering, drag folders onto the tab bar / empty area / `+` button to open new tabs, right-click tab menu (`Close Left` / `Close Right` / `Close Others`), saved workspaces, and automatic session restore.
- **Global Hotkey & Tray Resident**: Instant `Alt + E` show/hide toggle, `Ctrl + M` minimize, optional **Launch on Startup** and **Start Hidden to Tray**.
- **Lightweight Git Awareness**: Pure-Rust upward `.git` lookup (zero overhead in non-repo folders). Shows current branch & dirty count in the address bar, `M / U / A / D / R / !` status badges in both List and Grid views, and right-click actions to open the repo root or view changes in terminal.
- **Native Everything IPC Search**: Automatically detects a running Everything instance (1.4 / 1.5a) and queries its index via native `WM_COPYDATA` IPC in milliseconds (gracefully falls back to `es.exe` or a smart directory walk skipping `node_modules / .git / target`).
- **Format-Aware Quick Preview (`Space`)**:
  - **Markdown**: Rendered view by default (headings, tables, task lists, copyable code blocks) with one-click source toggle;
  - **JSON**: Auto-formatted with line numbers and syntax colors;
  - **CSV / TSV**: Sticky-header table view;
  - **HTML**: Sandboxed live preview;
  - **Code / Text / Image / Video / Audio / PDF**: Line numbers and one-click copy.
- **In-App Native Recycle Bin**: Opens the real Windows Recycle Bin right inside QuickTab (search, multi-select restore, permanent delete, confirmed empty), and supports dragging items onto the sidebar Recycle Bin to delete safely.
- **Native Windows Integration**: `Shift + Right-Click` pops up the native Windows Shell menu (`IContextMenu`), system `CF_HDROP` file clipboard, external drag-and-drop import, and real-time directory watching.
- **Crisp Rendering & Low Footprint**: Tuned for native Windows WebView2 ClearType rendering with Light / Dark / System themes, and built-in **`tauri-plugin-updater`** support.

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Alt + E` | Global show / hide to tray |
| `Ctrl + M` | Minimize window |
| `Ctrl + K` | Command palette (Everything search / quick jump / actions) |
| `Ctrl + F` | Instant in-folder filter (supports Chinese pinyin initials & full pinyin) |
| `Ctrl + E` | Toggle dual-pane split view |
| `Ctrl + T` / `Ctrl + W` | New tab / Close tab |
| `Ctrl + Shift + T` | Reopen recently closed tab |
| `Ctrl + 1~9` | Switch to tab by index |
| `Ctrl + L` / `Alt + D` | Focus address bar |
| `Alt + T` | Open terminal here (CMD / PowerShell / Windows Terminal) |
| `Space` | Open / close quick preview (Up/Down arrows to switch files) |
| `F2` / `Ctrl + Z` | Rename / Undo |
| `Shift + Right-Click` | Show native Windows Shell context menu |

## Compatibility

- **Windows 10 / Windows 11 (64-bit)**
- WebView2 is preinstalled on Windows 11; on older Windows 10 builds without it, the NSIS `.exe` installer automatically bootstraps it.
- **Git** and **Everything** are optional enhancements—if unavailable, QuickTab degrades gracefully with no errors.

## Download & Install

Grab the latest `.exe` installer from the **[Releases](https://github.com/EchoRiver/quicktab/releases)** page.

- Supports choosing a custom install path (Simplified Chinese & English wizard).
- Installing a newer version automatically upgrades in place while preserving your tabs, favorites, workspaces, and settings in `%APPDATA%\TabFiler\`.
- In-app auto-update is available under **Settings → Check for Updates**.

## Local Development & Build

Prerequisites: Node.js 18+, Rust (stable), Windows WebView2.

```bash
# Install frontend dependencies
npm install

# Run desktop dev preview
npm run tauri dev

# Build Windows NSIS installer
npm run tauri build
```

## Automated Releases

[`.github/workflows/release.yml`](.github/workflows/release.yml) automatically builds, signs, and publishes the Windows `.exe` installer and `latest.json` updater manifest via GitHub Actions when a version tag is pushed:

```bash
git tag v0.1.2
git push origin v0.1.2
```

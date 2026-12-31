import React, { useEffect, useRef } from "react";
import {
  Archive,
  ClipboardCopy,
  ClipboardPaste,
  Code2,
  Copy,
  Eye,
  ExternalLink,
  FileArchive,
  FilePlus,
  FolderInput,
  FolderOpen,
  FolderPlus,
  GitBranch,
  Info,
  Pencil,
  Pin,
  RefreshCw,
  Scissors,
  Star,
  Terminal,
  Trash2,
} from "lucide-react";
import { PIN_COLORS, type FileEntry, type PinnedFolder } from "../types";
import { isArchiveExt, stripExtension } from "../utils";

export interface ContextMenuState {
  x: number;
  y: number;
  target: FileEntry | null; // null = background click
  dirPath: string;
}

interface ContextMenuProps {
  menu: ContextMenuState;
  hasClipboard: boolean;
  selectedCount: number;
  isFavorite: boolean;
  pinnedInfo?: PinnedFolder;
  gitRoot?: string | null;
  gitDirtyCount?: number;
  shellLabel?: string;
  onClose: () => void;
  onAction: (action: string, payload?: unknown) => void;
}

export const ContextMenu: React.FC<ContextMenuProps> = ({
  menu,
  hasClipboard,
  selectedCount,
  isFavorite,
  pinnedInfo,
  gitRoot,
  gitDirtyCount = 0,
  shellLabel = "终端 (CMD)",
  onClose,
  onAction,
}) => {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.right > window.innerWidth - 8) {
      el.style.left = `${Math.max(8, window.innerWidth - rect.width - 8)}px`;
    }
    if (rect.bottom > window.innerHeight - 8) {
      el.style.top = `${Math.max(8, window.innerHeight - rect.bottom - 8 + Number(el.style.top || 0))}px`;
    }
    el.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')?.focus();
  }, [menu]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      const el = ref.current;
      if (!el) return;
      const items = Array.from(
        el.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')
      );
      if (!items.length) return;
      const idx = items.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        items[(idx + 1 + items.length) % items.length]?.focus();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        items[(idx - 1 + items.length) % items.length]?.focus();
      } else if (e.key === "Home") {
        e.preventDefault();
        items[0]?.focus();
      } else if (e.key === "End") {
        e.preventDefault();
        items[items.length - 1]?.focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const act = (name: string, payload?: unknown) => {
    onAction(name, payload);
    onClose();
  };

  const item = (
    action: string,
    label: string,
    opts: {
      icon?: React.ReactNode;
      hint?: string;
      danger?: boolean;
      accent?: boolean;
      bold?: boolean;
      payload?: unknown;
      indent?: boolean;
      title?: string;
    } = {}
  ) => (
    <button
      key={action + label}
      type="button"
      role="menuitem"
      title={opts.title}
      className={`tf-ctx-item w-full px-3 py-1.5 flex items-center justify-between gap-3 cursor-pointer text-left ${
        opts.indent ? "pl-8" : ""
      } ${opts.bold ? "font-semibold" : ""}`}
      style={{
        color: opts.danger
          ? "var(--tf-danger)"
          : opts.accent
            ? "var(--tf-accent)"
            : "var(--tf-text)",
      }}
      onClick={() => act(action, opts.payload)}
    >
      <span className="flex items-center gap-2 min-w-0">
        {!opts.indent && (
          <span className="w-[14px] flex justify-center shrink-0" style={{ color: "var(--tf-muted)" }}>
            {opts.icon}
          </span>
        )}
        <span className="truncate">{label}</span>
      </span>
      {opts.hint && (
        <span className="text-xs shrink-0 whitespace-nowrap" style={{ color: "var(--tf-muted)" }}>
          {opts.hint}
        </span>
      )}
    </button>
  );

  const sep = (key: string) => (
    <div key={key} className="my-1 mx-2" style={{ borderTop: "1px solid var(--tf-border)" }} />
  );

  const heading = (label: string) => (
    <div
      key={`h-${label}`}
      className="px-3 pt-1.5 pb-0.5 text-[11px] font-semibold tracking-wide"
      style={{ color: "var(--tf-muted)" }}
    >
      {label}
    </div>
  );

  return (
    <div
      ref={ref}
      role="menu"
      aria-label={menu.target ? `“${menu.target.name}”的菜单` : "当前目录菜单"}
      className="fixed z-50 max-h-[calc(100vh-16px)] overflow-y-auto w-[268px] rounded-lg py-1.5 text-[13px] select-none"
      style={{
        left: menu.x,
        top: menu.y,
        background: "var(--tf-elevated)",
        border: "1px solid var(--tf-border)",
        boxShadow: "var(--tf-shadow)",
      }}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      {menu.target ? (
        <>
          {item("open", "打开", {
            icon: menu.target.isDir ? <FolderOpen size={14} /> : <ExternalLink size={14} />,
            hint: "Enter",
          })}
          {menu.target.isDir &&
            item("openNewTab", "在新标签页打开", { icon: <FolderPlus size={14} /> })}
          {!menu.target.isDir && (
            <>
              {item("preview", "快速预览", { icon: <Eye size={14} />, hint: "Space" })}
              {item("openWith", "打开方式…", { icon: <ExternalLink size={14} /> })}
            </>
          )}

          {sep("s1")}
          {item("copy", "复制", { icon: <Copy size={14} />, hint: "Ctrl+C" })}
          {item("cut", "剪切", { icon: <Scissors size={14} />, hint: "Ctrl+X" })}
          {hasClipboard && item("paste", "粘贴到此处", { icon: <ClipboardPaste size={14} />, hint: "Ctrl+V" })}
          {selectedCount >= 1 &&
            item("moveToNewFolder", "将选中项移入新建文件夹", { icon: <FolderInput size={14} /> })}
          {item("rename", selectedCount > 1 ? "批量重命名" : "重命名", {
            icon: <Pencil size={14} />,
            hint: "F2",
          })}
          {item("delete", "移入回收站", { icon: <Trash2 size={14} />, hint: "Del", danger: true })}

          {sep("s-archive")}
          {heading(menu.target.isDir ? "压缩" : isArchiveExt(menu.target.extension) ? "压缩与解压" : "压缩")}
          {item("compressZip", selectedCount > 1 ? `将 ${selectedCount} 项压缩为 ZIP` : "压缩为 ZIP", {
            icon: <Archive size={14} />,
          })}
          {!menu.target.isDir && isArchiveExt(menu.target.extension) && (
            <>
              {item("extractHere", "解压到当前文件夹", { icon: <FileArchive size={14} /> })}
              {item("extractToFolder", `解压到“${stripExtension(menu.target.name, false)}”文件夹`, {
                icon: <FileArchive size={14} />,
              })}
            </>
          )}

          {sep("s2")}
          {heading("复制路径")}
          {item("copyPath", "完整路径 (\\)", {
            icon: <ClipboardCopy size={14} />,
            hint: "Ctrl+Shift+C",
          })}
          {item("copyPathForward", "正斜杠路径 (/)", { indent: true })}
          {item("copyName", "仅文件名", { indent: true })}
          {item("copyNameNoExt", "无扩展名文件名", { indent: true })}
          {item("copyNameList", "所有文件名列表（每行一个）", { indent: true })}

          {sep("s3")}
          {heading(menu.target.isDir ? "文件夹与标记" : "颜色标记")}
          <div className="flex items-center gap-1.5 px-3 pb-1.5">
            {PIN_COLORS.map((c) => (
              <button
                key={c.value}
                type="button"
                role="menuitem"
                title={`标色：${c.name}`}
                aria-label={`标色：${c.name}`}
                onClick={() => act("folderColor", c.value)}
                className="w-4 h-4 rounded-full cursor-pointer transition hover:scale-125"
                style={{
                  background: c.value,
                  outline: pinnedInfo?.color === c.value ? "2px solid var(--tf-text)" : "none",
                  outlineOffset: "1px",
                }}
              />
            ))}
            {pinnedInfo?.color && (
              <button
                type="button"
                role="menuitem"
                className="ml-1 text-[11px] cursor-pointer hover:underline"
                style={{ color: "var(--tf-muted)" }}
                onClick={() => act("folderColor", "")}
              >
                恢复默认
              </button>
            )}
          </div>
          {menu.target.isDir && (
            <>
              {item("pinTop", pinnedInfo?.pinTopBar ? "取消固定到顶栏" : "固定到顶栏", {
                icon: <Pin size={14} />,
              })}
              {item("pinInDir", pinnedInfo?.pinInDir ? "取消在目录内置顶" : "在此目录内置顶", {
                icon: <Pin size={14} />,
              })}
              {item("toggleFavorite", isFavorite ? "从收藏夹移除" : "加入收藏夹", {
                icon: <Star size={14} />,
              })}
            </>
          )}

          {sep("s4")}
          {heading("工具")}
          {item("openCmd", `在${shellLabel}中打开`, { icon: <Terminal size={14} /> })}
          {item("openVscode", "用 VS Code 打开", { icon: <Code2 size={14} /> })}
          {item("revealExplorer", "在资源管理器中显示", { icon: <FolderOpen size={14} /> })}

          {gitRoot && (
            <>
              {sep("s5")}
              {heading("Git")}
              {item("openGitRoot", "打开仓库根目录", { icon: <GitBranch size={14} /> })}
              {item("openGitChanges", "查看 Git 变更", {
                icon: <Terminal size={14} />,
                hint: gitDirtyCount > 0 ? String(gitDirtyCount) : undefined,
              })}
            </>
          )}

          {sep("s6")}
          {item(selectedCount > 1 ? "batchAttributes" : "properties", selectedCount > 1 ? `批量设置属性（${selectedCount} 项）` : "属性", {
            icon: <Info size={14} />,
            hint: selectedCount > 1 ? undefined : "Alt+Enter",
          })}
          {item("nativeMenu", "系统右键菜单", { hint: "Shift+右键", accent: true, bold: true })}
        </>
      ) : (
        <>
          {heading("新建")}
          {item("newFolder", "新建文件夹", { icon: <FolderPlus size={14} />, hint: "Ctrl+Shift+N" })}
          {item("newTextFile", "新建文本文档", { icon: <FilePlus size={14} /> })}
          {item("newFile", "新建空文件", { icon: <FilePlus size={14} /> })}

          {sep("b1")}
          {hasClipboard && item("paste", "粘贴", { icon: <ClipboardPaste size={14} />, hint: "Ctrl+V" })}
          {item("refresh", "刷新", { icon: <RefreshCw size={14} />, hint: "F5" })}

          {sep("b2")}
          {heading("当前目录")}
          {item("copyDirPath", "复制目录路径 (\\)", { icon: <ClipboardCopy size={14} /> })}
          {item("copyDirPathForward", "正斜杠目录路径 (/)", { indent: true })}
          {item("openCmdDir", `在${shellLabel}中打开`, { icon: <Terminal size={14} />, hint: "Alt+T" })}
          {item("revealDirExplorer", "在资源管理器中打开", { icon: <FolderOpen size={14} /> })}

          {gitRoot && (
            <>
              {sep("b3")}
              {heading("Git")}
              {item("openGitRoot", "打开仓库根目录", { icon: <GitBranch size={14} /> })}
              {item("openGitChanges", "查看 Git 变更", {
                icon: <Terminal size={14} />,
                hint: gitDirtyCount > 0 ? String(gitDirtyCount) : undefined,
              })}
            </>
          )}

          {sep("b4")}
          {item("nativeMenuDir", "系统右键菜单", { hint: "Shift+右键", accent: true, bold: true })}
        </>
      )}
    </div>
  );
};

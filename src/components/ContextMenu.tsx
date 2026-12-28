import React, { useEffect, useRef } from "react";
import {
  ClipboardCopy,
  Copy,
  ExternalLink,
  Eye,
  FolderInput,
  FolderPlus,
  GitBranch,
  Pencil,
  Pin,
  Scissors,
  Star,
  Terminal,
  Trash2,
} from "lucide-react";
import { PIN_COLORS, type FileEntry, type PinnedFolder } from "../types";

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
      el.style.top = `${Math.max(8, window.innerHeight - rect.height - 8)}px`;
    }
  }, [menu]);

  const act = (name: string, payload?: unknown) => {
    onAction(name, payload);
    onClose();
  };

  return (
    <div
      ref={ref}
      className="fixed z-50 max-h-[calc(100vh-16px)] overflow-y-auto w-[264px] rounded-lg py-1.5 text-[13px] select-none"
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
          <button
            className="tf-ctx-item w-full px-3 py-1.5 flex items-center justify-between cursor-pointer"
            onClick={() => act("open")}
          >
            <span className="flex items-center gap-2">
              <ExternalLink size={13} /> 打开
            </span>
            <span style={{ color: "var(--tf-muted)" }}>Enter</span>
          </button>

          {menu.target.isDir && (
            <button
              className="tf-ctx-item w-full px-3 py-1.5 flex items-center justify-between cursor-pointer"
              onClick={() => act("openNewTab")}
            >
              <span className="flex items-center gap-2">
                <FolderPlus size={13} /> 在新标签页打开
              </span>
            </button>
          )}

          {!menu.target.isDir && (
            <button
              className="tf-ctx-item w-full px-3 py-1.5 flex items-center justify-between cursor-pointer"
              onClick={() => act("preview")}
            >
              <span className="flex items-center gap-2">
                <Eye size={13} /> 快速预览
              </span>
              <span style={{ color: "var(--tf-muted)" }}>Space</span>
            </button>
          )}

          <div
            className="my-1"
            style={{ borderTop: "1px solid var(--tf-border)" }}
          />

          <button
            className="tf-ctx-item w-full px-3 py-1.5 flex items-center justify-between cursor-pointer"
            onClick={() => act("copy")}
          >
            <span className="flex items-center gap-2">
              <Copy size={13} /> 复制
            </span>
            <span style={{ color: "var(--tf-muted)" }}>Ctrl+C</span>
          </button>

          <button
            className="tf-ctx-item w-full px-3 py-1.5 flex items-center justify-between cursor-pointer"
            onClick={() => act("cut")}
          >
            <span className="flex items-center gap-2">
              <Scissors size={13} /> 剪切
            </span>
            <span style={{ color: "var(--tf-muted)" }}>Ctrl+X</span>
          </button>

          {selectedCount >= 1 && (
            <button
              className="tf-ctx-item w-full px-3 py-1.5 flex items-center gap-2 cursor-pointer"
              onClick={() => act("moveToNewFolder")}
            >
              <FolderInput size={13} /> 将选中项移入新建文件夹
            </button>
          )}

          <button
            className="tf-ctx-item w-full px-3 py-1.5 flex items-center justify-between cursor-pointer"
            onClick={() => act("rename")}
          >
            <span className="flex items-center gap-2">
              <Pencil size={13} /> {selectedCount > 1 ? "批量重命名" : "重命名"}
            </span>
            <span style={{ color: "var(--tf-muted)" }}>F2</span>
          </button>

          <button
            className="tf-ctx-item w-full px-3 py-1.5 flex items-center justify-between cursor-pointer"
            style={{ color: "var(--tf-danger)" }}
            onClick={() => act("delete")}
          >
            <span className="flex items-center gap-2">
              <Trash2 size={13} /> 移入回收站
            </span>
            <span style={{ color: "var(--tf-muted)" }}>Del</span>
          </button>

          <div
            className="my-1"
            style={{ borderTop: "1px solid var(--tf-border)" }}
          />

          {/* Copy path variants */}
          <button
            className="tf-ctx-item w-full px-3 py-1.5 flex items-center justify-between cursor-pointer"
            onClick={() => act("copyPath")}
          >
            <span className="flex items-center gap-2">
              <ClipboardCopy size={13} /> 复制完整路径 (\)
            </span>
            <span style={{ color: "var(--tf-muted)" }}>Ctrl+Shift+C</span>
          </button>

          <button
            className="tf-ctx-item w-full px-3 py-1.5 flex items-center gap-2 cursor-pointer pl-8"
            onClick={() => act("copyPathForward")}
          >
            复制正斜杠路径 (/)
          </button>

          <div className="flex items-center gap-1 px-3 py-0.5 pl-8">
            <button
              className="tf-ctx-item flex-1 text-left px-1.5 py-1 rounded cursor-pointer"
              style={{ color: "var(--tf-muted)" }}
              onClick={() => act("copyName")}
            >
              仅文件名
            </button>
            <button
              className="tf-ctx-item flex-1 text-left px-1.5 py-1 rounded cursor-pointer"
              style={{ color: "var(--tf-muted)" }}
              onClick={() => act("copyNameNoExt")}
            >
              无扩展名
            </button>
          </div>

          <div
            className="my-1"
            style={{ borderTop: "1px solid var(--tf-border)" }}
          />

          {menu.target.isDir && (
            <>
              <div className="px-3 py-1 flex items-center justify-between">
                <span
                  className="flex items-center gap-1.5"
                  style={{ color: "var(--tf-muted)" }}
                >
                  <Pin size={12} /> 文件夹颜色
                </span>
                {pinnedInfo?.color && (
                  <button
                    className="text-xs cursor-pointer hover:underline"
                    style={{ color: "var(--tf-danger)" }}
                    onClick={() => act("folderColor", "")}
                  >
                    恢复默认
                  </button>
                )}
              </div>
              <div className="flex items-center gap-1.5 px-3 pb-1.5">
                {PIN_COLORS.map((c) => (
                  <button
                    key={c.value}
                    title={`${c.name}`}
                    onClick={() => act("folderColor", c.value)}
                    className="w-4 h-4 rounded-full cursor-pointer transition hover:scale-125"
                    style={{
                      background: c.value,
                      outline:
                        pinnedInfo?.color === c.value
                          ? "2px solid var(--tf-text)"
                          : "none",
                      outlineOffset: "1px",
                    }}
                  />
                ))}
              </div>
              <button
                className="tf-ctx-item w-full px-3 py-1.5 flex items-center gap-2 cursor-pointer"
                onClick={() => act("pinTop")}
              >
                <Pin size={13} /> {pinnedInfo?.pinTopBar ? "取消顶部固定" : "固定到顶部"}
              </button>
              <button
                className="tf-ctx-item w-full px-3 py-1.5 flex items-center gap-2 cursor-pointer"
                onClick={() => act("pinInDir")}
              >
                <Pin size={13} />{" "}
                {pinnedInfo?.pinInDir ? "取消当前目录置顶" : "置顶到当前目录顶部"}
              </button>
              <button
                className="tf-ctx-item w-full px-3 py-1.5 flex items-center gap-2 cursor-pointer"
                onClick={() => act("toggleFavorite")}
              >
                <Star size={13} /> {isFavorite ? "从收藏夹移除" : "加入收藏夹"}
              </button>
            </>
          )}

          <button
            className="tf-ctx-item w-full px-3 py-1.5 flex items-center gap-2 cursor-pointer"
            onClick={() => act("openCmd")}
          >
            <Terminal size={13} /> 在此处打开 CMD
          </button>

          <button
            className="tf-ctx-item w-full px-3 py-1.5 flex items-center gap-2 cursor-pointer"
            onClick={() => act("openVscode")}
          >
            <ExternalLink size={13} /> 用 VS Code 打开
          </button>

          <button
            className="tf-ctx-item w-full px-3 py-1.5 flex items-center gap-2 cursor-pointer"
            onClick={() => act("revealExplorer")}
          >
            <ExternalLink size={13} /> 在系统资源管理器中显示
          </button>

          {gitRoot && (
            <>
              <div
                className="my-1"
                style={{ borderTop: "1px solid var(--tf-border)" }}
              />
              <button
                className="tf-ctx-item w-full px-3 py-1.5 flex items-center gap-2 cursor-pointer"
                onClick={() => act("openGitRoot")}
              >
                <GitBranch size={13} /> 打开仓库根目录
              </button>
              <button
                className="tf-ctx-item w-full px-3 py-1.5 flex items-center justify-between gap-2 cursor-pointer"
                onClick={() => act("openGitChanges")}
              >
                <span className="flex items-center gap-2">
                  <Terminal size={13} /> 查看 Git 变更
                </span>
                {gitDirtyCount > 0 && (
                  <span className="text-xs tabular" style={{ color: "#d97706" }}>
                    {gitDirtyCount}
                  </span>
                )}
              </button>
            </>
          )}

          <div
            className="my-1"
            style={{ borderTop: "1px solid var(--tf-border)" }}
          />

          <button
            className="tf-ctx-item w-full px-3 py-1.5 flex items-center justify-between gap-3 whitespace-nowrap cursor-pointer font-semibold"
            style={{ color: "var(--tf-accent)" }}
            onClick={() => act("nativeMenu")}
          >
            <span>系统右键菜单</span>
            <span className="text-xs font-normal shrink-0" style={{ color: "var(--tf-muted)" }}>
              Shift+右键
            </span>
          </button>
        </>
      ) : (
        <>
          <button
            className="tf-ctx-item w-full px-3 py-1.5 flex items-center justify-between cursor-pointer"
            onClick={() => act("newFolder")}
          >
            <span className="flex items-center gap-2">
              <FolderPlus size={13} /> 新建文件夹
            </span>
            <span style={{ color: "var(--tf-muted)" }}>Ctrl+Shift+N</span>
          </button>

          <button
            className="tf-ctx-item w-full px-3 py-1.5 flex items-center gap-2 cursor-pointer"
            onClick={() => act("newFile")}
          >
            <Pencil size={13} /> 新建空文件
          </button>

          {hasClipboard && (
            <button
              className="tf-ctx-item w-full px-3 py-1.5 flex items-center justify-between cursor-pointer"
              onClick={() => act("paste")}
            >
              <span className="flex items-center gap-2">
                <Copy size={13} /> 粘贴
              </span>
              <span style={{ color: "var(--tf-muted)" }}>Ctrl+V</span>
            </button>
          )}

          <div
            className="my-1"
            style={{ borderTop: "1px solid var(--tf-border)" }}
          />

          <button
            className="tf-ctx-item w-full px-3 py-1.5 flex items-center justify-between cursor-pointer"
            onClick={() => act("openCmdDir")}
          >
            <span className="flex items-center gap-2">
              <Terminal size={13} /> 在当前目录打开 CMD
            </span>
            <span style={{ color: "var(--tf-muted)" }}>Alt+T</span>
          </button>

          <button
            className="tf-ctx-item w-full px-3 py-1.5 flex items-center gap-2 cursor-pointer"
            onClick={() => act("copyDirPath")}
          >
            <ClipboardCopy size={13} /> 复制当前目录路径 (\)
          </button>

          <button
            className="tf-ctx-item w-full px-3 py-1.5 flex items-center gap-2 cursor-pointer pl-8"
            onClick={() => act("copyDirPathForward")}
          >
            复制正斜杠路径 (/)
          </button>

          <button
            className="tf-ctx-item w-full px-3 py-1.5 flex items-center gap-2 cursor-pointer"
            onClick={() => act("revealDirExplorer")}
          >
            <ExternalLink size={13} /> 在系统资源管理器打开
          </button>

          <button
            className="tf-ctx-item w-full px-3 py-1.5 flex items-center gap-2 cursor-pointer"
            onClick={() => act("refresh")}
          >
            <ExternalLink size={13} /> 刷新 (F5)
          </button>

          {gitRoot && (
            <>
              <div
                className="my-1"
                style={{ borderTop: "1px solid var(--tf-border)" }}
              />
              <button
                className="tf-ctx-item w-full px-3 py-1.5 flex items-center gap-2 cursor-pointer"
                onClick={() => act("openGitRoot")}
              >
                <GitBranch size={13} /> 打开仓库根目录
              </button>
              <button
                className="tf-ctx-item w-full px-3 py-1.5 flex items-center justify-between gap-2 cursor-pointer"
                onClick={() => act("openGitChanges")}
              >
                <span className="flex items-center gap-2">
                  <Terminal size={13} /> 查看 Git 变更
                </span>
                {gitDirtyCount > 0 && (
                  <span className="text-xs tabular" style={{ color: "#d97706" }}>
                    {gitDirtyCount}
                  </span>
                )}
              </button>
            </>
          )}

          <div
            className="my-1"
            style={{ borderTop: "1px solid var(--tf-border)" }}
          />

          <button
            className="tf-ctx-item w-full px-3 py-1.5 flex items-center justify-between gap-3 whitespace-nowrap cursor-pointer font-semibold"
            style={{ color: "var(--tf-accent)" }}
            onClick={() => act("nativeMenuDir")}
          >
            <span>系统右键菜单</span>
            <span className="text-xs font-normal shrink-0" style={{ color: "var(--tf-muted)" }}>
              Shift+右键
            </span>
          </button>
        </>
      )}
    </div>
  );
};

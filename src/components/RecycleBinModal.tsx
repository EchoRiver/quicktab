import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ExternalLink,
  File,
  Folder,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { api } from "../api";
import { confirmDialog } from "../dialogs";
import { useStore } from "../store";
import { FolderIcon } from "./FolderIcon";
import type { TrashEntry } from "../types";
import { formatDate } from "../utils";

interface RecycleBinModalProps {
  onClose: () => void;
  onRestored?: () => void;
}

export const RecycleBinModal: React.FC<RecycleBinModalProps> = ({
  onClose,
  onRestored,
}) => {
  const { showToast } = useStore();
  const [items, setItems] = useState<TrashEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmEmpty, setConfirmEmpty] = useState(false);
  const [busy, setBusy] = useState(false);

  const loadItems = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await api.listTrash();
      setItems(list);
      setSelectedIds(new Set());
      setConfirmEmpty(false);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadItems();
  }, [loadItems]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (it) =>
        it.name.toLowerCase().includes(q) ||
        it.originalParent.toLowerCase().includes(q)
    );
  }, [items, query]);

  const toggleOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    if (selectedIds.size === filtered.length && filtered.length > 0) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filtered.map((x) => x.id)));
    }
  };

  const handleRestore = async (ids: string[]) => {
    if (ids.length === 0 || busy) return;
    setBusy(true);
    try {
      const count = await api.restoreTrash(ids);
      showToast(`已还原 ${count} 项`, "success");
      await loadItems();
      onRestored?.();
    } catch (e) {
      showToast(String(e), "error");
    } finally {
      setBusy(false);
    }
  };

  const handlePurge = async (ids: string[]) => {
    if (ids.length === 0 || busy) return;
    const names = items.filter((it) => ids.includes(it.id)).map((it) => it.name);
    const ok = await confirmDialog({
      title: "永久删除",
      message:
        ids.length === 1
          ? `确定永久删除「${names[0] ?? "该项目"}」吗？此操作无法恢复。`
          : `确定永久删除选中的 ${ids.length} 项吗？此操作无法恢复。`,
      detail: names.slice(0, 6).join("、") + (names.length > 6 ? ` 等 ${names.length} 项` : ""),
      confirmLabel: "永久删除",
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      const count = await api.purgeTrash(ids);
      showToast(`已彻底删除 ${count} 项`, "success");
      await loadItems();
    } catch (e) {
      showToast(String(e), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleEmpty = async () => {
    if (busy || items.length === 0) return;
    setBusy(true);
    try {
      const count = await api.emptyTrash();
      showToast(`已清空回收站（共 ${count} 项）`, "success");
      await loadItems();
    } catch (e) {
      showToast(String(e), "error");
    } finally {
      setBusy(false);
    }
  };

  const allSelected =
    filtered.length > 0 && selectedIds.size === filtered.length;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="回收站"
      className="fixed inset-0 z-50 flex items-center justify-center p-5"
      onClick={onClose}
    >
      <div
        className="absolute inset-0"
        style={{ background: "rgba(0,0,0,0.42)" }}
      />
      <div
        className="relative z-10 w-full max-w-4xl max-h-[82vh] rounded-xl flex flex-col"
        style={{
          background: "var(--tf-elevated)",
          border: "1px solid var(--tf-border)",
          boxShadow: "var(--tf-shadow)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between gap-3 px-4 py-3 text-[13.5px] shrink-0 rounded-t-xl"
          style={{
            background: "var(--tf-chrome)",
            borderBottom: "1px solid var(--tf-border)",
          }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <Trash2 size={16} style={{ color: "var(--tf-muted)" }} />
            <span className="font-semibold">回收站</span>
            <span
              className="text-xs tabular px-1.5 py-0.5 rounded"
              style={{
                background: "var(--tf-surface)",
                color: "var(--tf-muted)",
                border: "1px solid var(--tf-border)",
              }}
            >
              {items.length} 项
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={() => void loadItems()}
              disabled={loading || busy}
              className="flex items-center gap-1 px-2 py-1 rounded hover:bg-[var(--tf-hover)] cursor-pointer text-xs"
              style={{ color: "var(--tf-muted)" }}
              title="刷新"
            >
              <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
              <span>刷新</span>
            </button>
            <button
              onClick={() => void api.openRecycleBin()}
              className="flex items-center gap-1 px-2 py-1 rounded hover:bg-[var(--tf-hover)] cursor-pointer text-xs"
              style={{ color: "var(--tf-muted)" }}
              title="在 Windows 资源管理器中打开回收站"
            >
              <ExternalLink size={13} />
              <span>系统回收站</span>
            </button>
            {items.length > 0 && !confirmEmpty && (
              <button
                onClick={() => setConfirmEmpty(true)}
                disabled={busy}
                className="flex items-center gap-1 px-2.5 py-1 rounded cursor-pointer text-xs font-semibold"
                style={{
                  color: "var(--tf-danger)",
                  border: "1px solid var(--tf-danger)",
                }}
              >
                清空回收站
              </button>
            )}
            {confirmEmpty && (
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => void handleEmpty()}
                  disabled={busy}
                  className="px-2.5 py-1 rounded cursor-pointer text-xs font-semibold"
                  style={{ background: "var(--tf-danger)", color: "#fff" }}
                >
                  确认清空 ({items.length})
                </button>
                <button
                  onClick={() => setConfirmEmpty(false)}
                  className="px-2 py-1 rounded cursor-pointer text-xs hover:bg-[var(--tf-hover)]"
                  style={{ color: "var(--tf-muted)" }}
                >
                  取消
                </button>
              </div>
            )}
            <button
              onClick={onClose}
              className="p-1 rounded hover:bg-[var(--tf-hover)] cursor-pointer ml-1"
              style={{ color: "var(--tf-muted)" }}
              title="关闭 (Esc)"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {/* Search & select-all bar */}
        <div
          className="flex items-center gap-3 px-4 py-2.5 shrink-0"
          style={{
            background: "var(--tf-surface)",
            borderBottom: "1px solid var(--tf-border)",
          }}
        >
          <input
            type="checkbox"
            checked={allSelected}
            onChange={toggleAll}
            className="w-4 h-4 accent-[#3B82F6] cursor-pointer shrink-0"
            title="全选 / 取消全选"
          />
          <div className="relative flex-1">
            <Search
              size={14}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
              style={{ color: "var(--tf-muted)" }}
            />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索文件名或原位置..."
              className="w-full h-8 pl-8 pr-2.5 rounded-lg text-[13px] outline-none placeholder:text-[var(--tf-muted)]"
              style={{
                background: "var(--tf-chrome)",
                border: "1px solid var(--tf-border)",
                color: "var(--tf-text)",
              }}
            />
          </div>
        </div>

        {/* List body */}
        <div
          className="flex-1 overflow-y-auto min-h-[260px]"
          style={{ background: "var(--tf-surface)" }}
        >
          {loading && items.length === 0 ? (
            <div
              className="py-12 text-center text-[13px]"
              style={{ color: "var(--tf-muted)" }}
            >
              正在读取系统回收站...
            </div>
          ) : error ? (
            <div
              className="py-12 text-center text-[13px]"
              style={{ color: "var(--tf-danger)" }}
            >
              {error}
            </div>
          ) : filtered.length === 0 ? (
            <div
              className="py-14 text-center text-[13px]"
              style={{ color: "var(--tf-muted)" }}
            >
              {query ? `没有匹配 “${query}” 的记录` : "回收站是空的"}
            </div>
          ) : (
            <div className="divide-y" style={{ borderColor: "var(--tf-border)" }}>
              {filtered.map((item) => {
                const checked = selectedIds.has(item.id);
                return (
                  <div
                    key={item.id}
                    onClick={() => toggleOne(item.id)}
                    className="tf-row flex items-center gap-3 px-4 py-2.5 cursor-pointer text-[13.5px]"
                    style={{
                      background: checked ? "var(--tf-selected)" : "transparent",
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleOne(item.id)}
                      onClick={(e) => e.stopPropagation()}
                      className="w-4 h-4 accent-[#3B82F6] cursor-pointer shrink-0"
                    />
                    {item.isDir ? (
                      <FolderIcon size={17} />
                    ) : (
                      <File
                        size={16}
                        style={{ color: "var(--tf-muted)" }}
                        className="shrink-0"
                      />
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="truncate" style={{ color: "var(--tf-text)" }}>
                        {item.name}
                      </div>
                      <div
                        className="truncate text-xs"
                        style={{ color: "var(--tf-muted)" }}
                        title={item.originalParent}
                      >
                        {item.originalParent}
                      </div>
                    </div>
                    <div
                      className="hidden sm:block text-xs tabular shrink-0 w-36 text-right"
                      style={{ color: "var(--tf-muted)" }}
                    >
                      {item.deletedMs > 0 ? formatDate(item.deletedMs) : "--"}
                    </div>
                    <div
                      className="flex items-center gap-1 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        onClick={() => void handleRestore([item.id])}
                        disabled={busy}
                        title="还原到原位置"
                        className="p-1.5 rounded hover:bg-[var(--tf-hover)] cursor-pointer"
                        style={{ color: "var(--tf-accent)" }}
                      >
                        <RotateCcw size={14} />
                      </button>
                      <button
                        onClick={() => void handlePurge([item.id])}
                        disabled={busy}
                        title="彻底删除"
                        className="p-1.5 rounded hover:bg-[var(--tf-hover)] cursor-pointer"
                        style={{ color: "var(--tf-danger)" }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer bulk actions */}
        <div
          className="flex items-center justify-between px-4 py-2.5 text-[13px] shrink-0 rounded-b-xl"
          style={{
            background: "var(--tf-chrome)",
            borderTop: "1px solid var(--tf-border)",
          }}
        >
          <span className="text-xs" style={{ color: "var(--tf-muted)" }}>
            与 Windows 系统回收站实时同步
            {selectedIds.size > 0 && ` · 已选 ${selectedIds.size} 项`}
          </span>
          {selectedIds.size > 0 && (
            <div className="flex items-center gap-2">
              <button
                onClick={() => void handleRestore(Array.from(selectedIds))}
                disabled={busy}
                className="flex items-center gap-1 px-3 py-1 rounded-md text-xs font-semibold cursor-pointer"
                style={{ background: "var(--tf-accent)", color: "#fff" }}
              >
                <RotateCcw size={12} /> 还原选中 ({selectedIds.size})
              </button>
              <button
                onClick={() => void handlePurge(Array.from(selectedIds))}
                disabled={busy}
                className="flex items-center gap-1 px-3 py-1 rounded-md text-xs font-semibold cursor-pointer"
                style={{
                  color: "var(--tf-danger)",
                  border: "1px solid var(--tf-danger)",
                }}
              >
                <Trash2 size={12} /> 彻底删除
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

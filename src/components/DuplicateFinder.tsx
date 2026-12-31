import React, { useEffect, useMemo, useState } from "react";
import { Copy, RotateCcw, Trash2 } from "lucide-react";
import { ModalShell } from "./Modals";
import { api } from "../api";
import { confirmDialog } from "../dialogs";
import { useStore } from "../store";
import type { DuplicateGroup } from "../types";
import { formatBytes } from "../utils";

/** Scans the active folder recursively for byte-identical files. */
export const DuplicateFinder: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const root = useStore((s) => s.getActiveTab().path);
  const { showToast, bumpRefresh } = useStore();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [groups, setGroups] = useState<DuplicateGroup[]>([]);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const scan = async () => {
    setLoading(true);
    setError("");
    setChecked(new Set());
    try {
      const res = await api.findDuplicates(root);
      setGroups(res);
    } catch (e) {
      setError(String(e));
      setGroups([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void scan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [root]);

  const wasted = useMemo(
    () => groups.reduce((acc, g) => acc + g.size * (g.paths.length - 1), 0),
    [groups]
  );

  const toggle = (path: string) => {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const keepFirstOnly = (g: DuplicateGroup) => {
    setChecked((prev) => {
      const next = new Set(prev);
      g.paths.slice(1).forEach((p) => next.add(p));
      return next;
    });
  };

  const removeChecked = async () => {
    const paths = Array.from(checked);
    if (paths.length === 0 || busy) return;
    const ok = await confirmDialog({
      title: "移除重复文件",
      message: `将选中的 ${paths.length} 个文件移入回收站？`,
      detail: paths.slice(0, 4).join("、") + (paths.length > 4 ? ` 等 ${paths.length} 项` : ""),
      confirmLabel: "移入回收站",
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      const res = await api.deleteEntries(paths, false);
      if (res.errors.length) {
        showToast(`已删除 ${res.succeeded.length} 项，失败 ${res.errors.length} 项（${res.errors[0]}）`, "error");
      } else {
        showToast(`已移入回收站 ${res.succeeded.length} 项（Ctrl+Z 可撤销）`, "success");
      }
      const removed = new Set(res.succeeded);
      setGroups((prev) =>
        prev
          .map((g) => ({ ...g, paths: g.paths.filter((p) => !removed.has(p)) }))
          .filter((g) => g.paths.length >= 2)
      );
      setChecked(new Set());
      bumpRefresh();
    } catch (e) {
      showToast(String(e), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell title={`查找重复文件 · ${root}`} onClose={() => !busy && onClose()}>
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2 text-[14px]">
          <span style={{ color: "var(--tf-muted)" }}>
            {loading
              ? "正在扫描当前目录及子目录（跳过 node_modules / .git 等）…"
              : error
                ? ""
                : groups.length
                  ? `发现 ${groups.length} 组重复文件，可释放约 ${formatBytes(wasted)}（按字节逐一校验）`
                  : "未发现内容完全相同的文件"}
          </span>
          <button
            type="button"
            className="flex items-center gap-1 px-2 h-7 rounded-md text-xs cursor-pointer shrink-0 hover:bg-[var(--tf-hover)]"
            style={{ color: "var(--tf-muted)", border: "1px solid var(--tf-border)" }}
            disabled={loading || busy}
            onClick={() => void scan()}
          >
            <RotateCcw size={12} /> 重新扫描
          </button>
        </div>

        {error && (
          <div className="p-3 rounded-md text-[14px]" role="alert" style={{ color: "var(--tf-danger)", background: "var(--tf-chrome)" }}>
            {error}
          </div>
        )}

        {!loading && !error && groups.length > 0 && (
          <div className="space-y-2 max-h-[46vh] overflow-y-auto pr-0.5">
            {groups.map((g, gi) => (
              <div
                key={g.hash}
                className="rounded-lg overflow-hidden text-[14px]"
                style={{ border: "1px solid var(--tf-border)" }}
              >
                <div
                  className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs"
                  style={{ background: "var(--tf-chrome)", color: "var(--tf-muted)" }}
                >
                  <span>
                    第 {gi + 1} 组 · {g.paths.length} 个 · 每个 {formatBytes(g.size)} · 可释放 {formatBytes(g.size * (g.paths.length - 1))}
                  </span>
                  <button
                    type="button"
                    className="flex items-center gap-1 cursor-pointer hover:underline shrink-0"
                    style={{ color: "var(--tf-accent)" }}
                    onClick={() => keepFirstOnly(g)}
                  >
                    <Copy size={11} /> 勾选其余副本
                  </button>
                </div>
                {g.paths.map((p, i) => {
                  const parent = p.slice(0, Math.max(0, p.lastIndexOf("\\")));
                  const name = p.slice(p.lastIndexOf("\\") + 1);
                  return (
                    <label
                      key={p}
                      className="flex items-center gap-2 px-3 py-1.5 cursor-pointer"
                      style={{ borderTop: "1px solid var(--tf-border)" }}
                    >
                      <input
                        type="checkbox"
                        checked={checked.has(p)}
                        onChange={() => toggle(p)}
                        className="accent-[var(--tf-accent)] shrink-0"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate" title={p}>
                          {name}
                          {i === 0 && (
                            <span className="ml-1.5 text-[12px]" style={{ color: "var(--tf-success)" }}>
                              原始
                            </span>
                          )}
                        </span>
                        <span className="block truncate text-[12px]" style={{ color: "var(--tf-muted)" }} title={parent}>
                          {parent}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
            ))}
          </div>
        )}

        <div className="flex items-center justify-between gap-2 pt-2" style={{ borderTop: "1px solid var(--tf-border)" }}>
          <span className="text-xs" style={{ color: "var(--tf-muted)" }}>
            已勾选 {checked.size} 项{checked.size > 0 ? ` · ${formatBytes(groups.reduce((a, g) => a + g.paths.filter((p) => checked.has(p)).length * g.size, 0))}` : ""}
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              className="px-3 h-8 rounded-md text-[14px] cursor-pointer hover:bg-[var(--tf-hover)]"
              style={{ color: "var(--tf-muted)" }}
              disabled={busy}
              onClick={onClose}
            >
              关闭
            </button>
            <button
              type="button"
              className="flex items-center gap-1 px-3 h-8 rounded-md text-[14px] font-semibold cursor-pointer disabled:opacity-40"
              style={{ background: "var(--tf-danger)", color: "#fff" }}
              disabled={checked.size === 0 || busy}
              onClick={() => void removeChecked()}
            >
              <Trash2 size={13} /> {busy ? "处理中…" : "移入回收站"}
            </button>
          </div>
        </div>
      </div>
    </ModalShell>
  );
};

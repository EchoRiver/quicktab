import React, { useEffect, useState } from "react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import {
  Archive,
  Check,
  Copy,
  ExternalLink,
  FileText,
  Pencil,
  Save,
  X,
} from "lucide-react";
import { api } from "../api";
import { confirmDialog } from "../dialogs";
import { useStore } from "../store";
import type { ArchiveEntry, FileEntry } from "../types";
import {
  formatBytes,
  getPreviewKind,
  isCodeExt,
  stripExtension,
} from "../utils";
import {
  CodeLineRenderer,
  CsvRenderer,
  JsonRenderer,
  MarkdownRenderer,
} from "./PreviewRenderers";

interface PreviewModalProps {
  entry: FileEntry;
  onClose: () => void;
}

export const PreviewModal: React.FC<PreviewModalProps> = ({ entry, onClose }) => {
  const kind = getPreviewKind(entry.extension, entry.isDir);
  const isTextBased =
    kind === "text" ||
    kind === "markdown" ||
    kind === "json" ||
    kind === "csv" ||
    kind === "html";
  const editable = isTextBased;
  const hasToggle =
    kind === "markdown" || kind === "json" || kind === "csv" || kind === "html";

  const [text, setText] = useState<string>("");
  const [truncated, setTruncated] = useState(false);
  const [encoding, setEncoding] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [viewMode, setViewMode] = useState<"rendered" | "source">("rendered");
  const [copied, setCopied] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [fontSize, setFontSize] = useState(13);
  const [editing, setEditing] = useState(false);
  const [editText, setEditText] = useState("");
  const [saving, setSaving] = useState(false);
  const [archiveEntries, setArchiveEntries] = useState<ArchiveEntry[] | null>(null);
  const [officeText, setOfficeText] = useState<string>("");
  const copyTimerRef = React.useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const [allowedPath, setAllowedPath] = useState("");
  useEffect(() => {
    let active = true;
    setError(null);
    setAllowedPath("");
    setText("");
    setTruncated(false);
    setEncoding("");
    setCopied(false);
    setZoom(1);
    setFontSize(13);
    setEditing(false);
    setArchiveEntries(null);
    setOfficeText("");
    setViewMode(kind === "html" ? "source" : "rendered");
    setLoading(true);
    async function load() {
      if (isTextBased) {
        const res = await api.readTextPreview(entry.path);
        if (!active) return;
        setText(res.content);
        setTruncated(res.truncated);
        setEncoding(res.encoding || "");
      } else if (kind === "archive") {
        const list = await api.archiveList(entry.path);
        if (active) setArchiveEntries(list);
      } else if (kind === "office") {
        const content = await api.officePreview(entry.path);
        if (active) setOfficeText(content);
      } else if (kind !== "none") {
        await invoke("allow_preview", { path: entry.path });
        if (active) setAllowedPath(entry.path);
      }
    }
    void load()
      .catch((e) => {
        if (active) setError(String(e));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [entry.path, kind, isTextBased]);

  const handleCopyAll = () => {
    if (!text) return;
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 1400);
    });
  };

  const startEdit = () => {
    setEditText(text);
    setEditing(true);
    setViewMode("source");
  };

  const saveEdit = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await api.writeTextFile(entry.path, editText);
      setText(editText);
      setEditing(false);
      setTruncated(false);
      useStore.getState().showToast("已保存修改（UTF-8 编码）", "success");
      useStore.getState().bumpRefresh();
    } catch (e) {
      useStore.getState().showToast(String(e), "error");
    } finally {
      setSaving(false);
    }
  };

  const extractTo = async (toOwnFolder: boolean) => {
    const state = useStore.getState();
    const tab = state.getActiveTab();
    if (!tab) return;
    try {
      let dest = tab.path;
      if (toOwnFolder) {
        const base = stripExtension(entry.name, false) || "解压结果";
        // Find a free folder name based on the archive stem.
        let name = base;
        for (let i = 2; i < 200; i++) {
          const cand = `${tab.path.replace(/[\\/]+$/, "")}\\${name}`;
          if (!(await api.pathExists(cand))) break;
          name = `${base} (${i})`;
        }
        dest = await api.createDir(tab.path, name);
      }
      const count = await api.archiveExtract(entry.path, dest);
      state.showToast(
        `已解压 ${count} 个文件${toOwnFolder ? "到新文件夹" : "到当前目录"}`,
        "success"
      );
      state.bumpRefresh();
    } catch (e) {
      state.showToast(String(e), "error");
    }
  };

  const renderedLabel =
    kind === "markdown"
      ? "渲染"
      : kind === "json"
        ? "格式化"
        : kind === "csv"
          ? "表格"
          : "预览";

  const assetUrl = allowedPath === entry.path ? convertFileSrc(entry.path) : "";
  const showingCode =
    isTextBased && !loading && !error && !!text && (viewMode === "source" || kind === "text");
  const highlight = isCodeExt(entry.extension);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`快速预览：${entry.name}`}
      className="fixed inset-0 z-50 flex justify-end"
      onClick={onClose}
    >
      <div className="absolute inset-0" style={{ background: "rgba(0, 0, 0, 0.42)" }} />
      <div
        className="relative z-10 h-full w-[min(780px,62vw)] min-w-[440px] max-w-full flex flex-col rounded-l-xl overflow-hidden"
        style={{
          background: "var(--tf-elevated)",
          borderLeft: "1px solid var(--tf-border)",
          boxShadow: "var(--tf-shadow)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between px-4 py-2.5 text-[13px] shrink-0 gap-3"
          style={{
            background: "var(--tf-chrome)",
            borderBottom: "1px solid var(--tf-border)",
          }}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            {kind === "archive" ? (
              <Archive size={15} style={{ color: "var(--tf-muted)" }} />
            ) : (
              <FileText size={15} style={{ color: "var(--tf-muted)" }} />
            )}
            <span className="font-semibold truncate" title={entry.path}>{entry.name}</span>
            <span className="tabular shrink-0 text-xs" style={{ color: "var(--tf-muted)" }}>
              {formatBytes(entry.size)}
            </span>
            {encoding && !editing && (
              <span
                className="text-[11px] px-1.5 py-0.5 rounded shrink-0"
                title="按内容自动探测的文本编码"
                style={{ color: "var(--tf-muted)", border: "1px solid var(--tf-border)" }}
              >
                {encoding}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {kind === "image" && assetUrl && (
              <div
                className="flex items-center rounded-md p-0.5 text-xs tabular mr-1"
                style={{ background: "var(--tf-surface)", border: "1px solid var(--tf-border)" }}
              >
                <button
                  onClick={() => setZoom((z) => Math.max(0.25, Math.round((z - 0.25) * 100) / 100))}
                  className="px-2 py-0.5 rounded cursor-pointer hover:bg-[var(--tf-hover)]"
                  title="缩小"
                  aria-label="缩小"
                >
                  −
                </button>
                <button
                  onClick={() => setZoom(1)}
                  className="px-1.5 py-0.5 rounded cursor-pointer hover:bg-[var(--tf-hover)] min-w-[44px]"
                  title="点击恢复 100%"
                >
                  {Math.round(zoom * 100)}%
                </button>
                <button
                  onClick={() => setZoom((z) => Math.min(4, Math.round((z + 0.25) * 100) / 100))}
                  className="px-2 py-0.5 rounded cursor-pointer hover:bg-[var(--tf-hover)]"
                  title="放大"
                  aria-label="放大"
                >
                  +
                </button>
              </div>
            )}
            {showingCode && !editing && (
              <div
                className="flex items-center rounded-md p-0.5 text-xs tabular mr-1"
                style={{ background: "var(--tf-surface)", border: "1px solid var(--tf-border)" }}
              >
                <button
                  onClick={() => setFontSize((s) => Math.max(11, s - 1))}
                  className="px-1.5 py-0.5 rounded cursor-pointer hover:bg-[var(--tf-hover)]"
                  title="减小字号"
                  aria-label="减小字号"
                >
                  A−
                </button>
                <button
                  onClick={() => setFontSize(13)}
                  className="px-1.5 py-0.5 rounded cursor-pointer hover:bg-[var(--tf-hover)]"
                  title="点击恢复默认字号"
                >
                  {fontSize}
                </button>
                <button
                  onClick={() => setFontSize((s) => Math.min(20, s + 1))}
                  className="px-1.5 py-0.5 rounded cursor-pointer hover:bg-[var(--tf-hover)]"
                  title="增大字号"
                  aria-label="增大字号"
                >
                  A+
                </button>
              </div>
            )}
            {hasToggle && !loading && !error && !editing && (
              <div
                className="flex items-center rounded-md p-0.5 text-xs mr-1"
                style={{ background: "var(--tf-surface)", border: "1px solid var(--tf-border)" }}
              >
                <button
                  onClick={() => setViewMode("rendered")}
                  className="px-2 py-0.5 rounded cursor-pointer transition"
                  style={{
                    background: viewMode === "rendered" ? "var(--tf-accent-soft)" : "transparent",
                    color: viewMode === "rendered" ? "var(--tf-accent)" : "var(--tf-muted)",
                  }}
                >
                  {renderedLabel}
                </button>
                <button
                  onClick={() => setViewMode("source")}
                  className="px-2 py-0.5 rounded cursor-pointer transition"
                  style={{
                    background: viewMode === "source" ? "var(--tf-accent-soft)" : "transparent",
                    color: viewMode === "source" ? "var(--tf-accent)" : "var(--tf-muted)",
                  }}
                >
                  源码
                </button>
              </div>
            )}
            {editable && !loading && !error && !truncated && !editing && (
              <button
                onClick={startEdit}
                title="编辑并保存为 UTF-8 文本"
                className="flex items-center gap-1 px-2 py-1 rounded hover:bg-[var(--tf-hover)] cursor-pointer text-xs"
                style={{ color: "var(--tf-muted)" }}
              >
                <Pencil size={12} /> 编辑
              </button>
            )}
            {isTextBased && text && !loading && !error && !editing && (
              <button
                onClick={handleCopyAll}
                title="复制全文"
                className="flex items-center gap-1 px-2 py-1 rounded hover:bg-[var(--tf-hover)] cursor-pointer text-xs"
                style={{ color: copied ? "var(--tf-success)" : "var(--tf-muted)" }}
              >
                {copied ? <Check size={12} /> : <Copy size={12} />}
              </button>
            )}
            <button
              onClick={() =>
                void api.openWith(entry.path).catch(() => api.openPath(entry.path))
              }
              title="选择其他程序打开"
              className="flex items-center gap-1 px-2 py-1 rounded hover:bg-[var(--tf-hover)] cursor-pointer text-xs"
              style={{ color: "var(--tf-muted)" }}
            >
              <ExternalLink size={12} /> 打开方式
            </button>
            <button
              onClick={onClose}
              aria-label="关闭预览"
              title="关闭 (Space / Esc)"
              className="flex items-center gap-1 px-2 py-1 rounded hover:bg-[var(--tf-hover)] cursor-pointer text-xs"
              style={{ color: "var(--tf-muted)", border: "1px solid var(--tf-border)" }}
            >
              <X size={12} />
            </button>
          </div>
        </div>

        {/* Body */}
        {editing ? (
          <div className="flex-1 min-h-0 flex flex-col">
            <textarea
              aria-label="编辑文件内容"
              value={editText}
              onChange={(e) => setEditText(e.target.value)}
              spellCheck={false}
              className="flex-1 min-h-0 m-3 p-3 rounded-lg outline-none resize-none select-text"
              style={{
                background: "var(--tf-surface)",
                border: "1px solid var(--tf-border)",
                color: "var(--tf-text)",
                fontFamily: '"Cascadia Code", "JetBrains Mono", Consolas, monospace',
                fontSize: `${fontSize}px`,
                lineHeight: 1.6,
              }}
            />
            <div
              className="flex items-center justify-between px-4 py-2.5 shrink-0"
              style={{ background: "var(--tf-chrome)", borderTop: "1px solid var(--tf-border)" }}
            >
              <span className="text-xs" style={{ color: "var(--tf-muted)" }}>
                保存将以 UTF-8 写入原文件（原编码 {encoding || "未知"}，非 UTF-8 文件建议另存后再编辑）
              </span>
              <div className="flex gap-2">
                <button
                  className="px-3 h-8 rounded-md text-[13px] cursor-pointer hover:bg-[var(--tf-hover)]"
                  style={{ color: "var(--tf-muted)" }}
                  disabled={saving}
                  onClick={() => setEditing(false)}
                >
                  取消
                </button>
                <button
                  className="flex items-center gap-1 px-3 h-8 rounded-md text-[13px] font-semibold cursor-pointer disabled:opacity-50"
                  style={{ background: "var(--tf-accent)", color: "#fff" }}
                  disabled={saving}
                  onClick={() => void saveEdit()}
                >
                  <Save size={13} /> {saving ? "保存中…" : "保存"}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div
            className="flex-1 overflow-auto p-4 flex items-center justify-center min-h-0"
            style={{ background: "var(--tf-surface)" }}
          >
            {!isTextBased && kind !== "archive" && kind !== "office" && error && (
              <div role="alert" className="text-[13px]" style={{ color: "var(--tf-danger)" }}>{error}</div>
            )}
            {assetUrl && kind === "image" && (
              <div
                className="w-full h-full overflow-auto flex items-center justify-center"
                onDoubleClick={() => setZoom(1)}
                title="双击恢复 100%"
              >
                <img
                  src={assetUrl}
                  alt={entry.name}
                  className="object-contain rounded"
                  style={{
                    width: `${zoom * 100}%`,
                    maxWidth: zoom <= 1 ? "100%" : "none",
                    maxHeight: zoom <= 1 ? "100%" : "none",
                    imageRendering: zoom >= 2 ? "pixelated" : undefined,
                  }}
                />
              </div>
            )}

            {assetUrl && kind === "video" && (
              <video src={assetUrl} controls autoPlay className="max-w-full max-h-full rounded" />
            )}

            {assetUrl && kind === "audio" && (
              <div className="w-full max-w-md space-y-3 text-center">
                <div className="text-sm font-semibold">{entry.name}</div>
                <audio src={assetUrl} controls className="w-full" />
              </div>
            )}

            {assetUrl && kind === "pdf" && (
              <iframe
                src={assetUrl}
                title={entry.name}
                className="w-full h-full min-h-[60vh] rounded border-0 bg-white"
              />
            )}

            {kind === "archive" && (
              <div className="w-full self-start space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="text-[13px]" style={{ color: "var(--tf-muted)" }}>
                    {loading
                      ? "正在读取压缩包目录…"
                      : archiveEntries
                        ? `共 ${archiveEntries.length} 项（仅支持 ZIP 目录浏览与解压）`
                        : ""}
                  </div>
                  {!loading && !error && archiveEntries && (
                    <div className="flex gap-2">
                      <button
                        className="px-3 h-8 rounded-md text-[13px] cursor-pointer"
                        style={{ border: "1px solid var(--tf-border)", color: "var(--tf-text)" }}
                        onClick={() => void extractTo(true)}
                      >
                        解压到“{stripExtension(entry.name, false)}”文件夹
                      </button>
                      <button
                        className="px-3 h-8 rounded-md text-[13px] font-semibold cursor-pointer"
                        style={{ background: "var(--tf-accent)", color: "#fff" }}
                        onClick={() => void extractTo(false)}
                      >
                        解压到当前文件夹
                      </button>
                    </div>
                  )}
                </div>
                {error && (
                  <div className="text-[13px] p-3 rounded-md" style={{ color: "var(--tf-danger)", background: "var(--tf-chrome)" }}>
                    {error}
                  </div>
                )}
                {archiveEntries && (
                  <div
                    className="rounded-lg overflow-hidden text-[13px]"
                    style={{ border: "1px solid var(--tf-border)" }}
                  >
                    <div
                      className="grid grid-cols-[1fr_88px_88px] gap-2 px-3 py-1.5 text-xs font-semibold"
                      style={{ background: "var(--tf-chrome)", color: "var(--tf-muted)" }}
                    >
                      <span>名称</span>
                      <span className="text-right">大小</span>
                      <span className="text-right">压缩后</span>
                    </div>
                    <div className="max-h-[56vh] overflow-y-auto">
                      {archiveEntries.map((e, i) => (
                        <div
                          key={`${e.name}-${i}`}
                          className="grid grid-cols-[1fr_88px_88px] gap-2 px-3 py-1 items-center"
                          style={{ borderTop: "1px solid var(--tf-border)" }}
                        >
                          <span className="truncate flex items-center gap-1.5" title={e.name}>
                            <span style={{ color: e.isDir ? "var(--tf-folder)" : "var(--tf-muted)" }}>
                              {e.isDir ? "📁" : "📄"}
                            </span>
                            <span className="truncate">{e.name}</span>
                          </span>
                          <span className="text-right tabular text-xs" style={{ color: "var(--tf-muted)" }}>
                            {e.isDir ? "—" : formatBytes(e.size)}
                          </span>
                          <span className="text-right tabular text-xs" style={{ color: "var(--tf-muted)" }}>
                            {e.isDir ? "—" : formatBytes(e.compressedSize)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {kind === "office" && (
              <div className="w-full self-start space-y-2">
                <div
                  className="text-xs px-2.5 py-1.5 rounded"
                  style={{ background: "var(--tf-accent-soft)", color: "var(--tf-accent)" }}
                >
                  文本摘要预览（仅提取文字内容，不保留排版、图片与公式；完整效果请用外部程序打开）
                </div>
                {loading ? (
                  <div className="text-[13px] py-6 text-center" style={{ color: "var(--tf-muted)" }}>
                    正在解析文档…
                  </div>
                ) : error ? (
                  <div className="text-[13px] py-6 text-center" role="alert" style={{ color: "var(--tf-danger)" }}>
                    {error}
                  </div>
                ) : (
                  <pre
                    className="m-0 p-3.5 rounded-lg text-[13px] leading-[1.65] whitespace-pre-wrap break-words select-text"
                    style={{
                      background: "var(--tf-chrome)",
                      border: "1px solid var(--tf-border)",
                      color: "var(--tf-text)",
                      fontFamily: '"Segoe UI", "Microsoft YaHei UI", sans-serif',
                    }}
                  >
                    {officeText || "（文档中没有可提取的文字）"}
                  </pre>
                )}
              </div>
            )}

            {isTextBased && (
              <div className="w-full h-full self-start">
                {loading && (
                  <div className="text-[13px] py-6 text-center" style={{ color: "var(--tf-muted)" }}>
                    加载中...
                  </div>
                )}
                {error && (
                  <div className="text-[13px] py-6 text-center" style={{ color: "var(--tf-danger)" }}>
                    {error}
                  </div>
                )}
                {!loading && !error && (
                  <>
                    {truncated && (
                      <div
                        className="text-[13px] mb-2 px-2.5 py-1 rounded"
                        style={{ background: "var(--tf-accent-soft)", color: "var(--tf-accent)" }}
                      >
                        文件较大，仅预览前 512 KB 内容（为防截断文件，暂不支持编辑）
                      </div>
                    )}
                    {!text ? (
                      <div className="text-[13px] py-6 text-center" style={{ color: "var(--tf-muted)" }}>
                        (空文件)
                      </div>
                    ) : viewMode === "source" || kind === "text" ? (
                      <CodeLineRenderer content={text} fontSize={fontSize} highlight={highlight} />
                    ) : kind === "markdown" ? (
                      <MarkdownRenderer content={text} />
                    ) : kind === "json" ? (
                      <JsonRenderer content={text} />
                    ) : kind === "csv" ? (
                      <CsvRenderer content={text} isTsv={entry.extension.toLowerCase() === "tsv"} />
                    ) : kind === "html" ? (
                      <iframe
                        srcDoc={`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">${text}`}
                        sandbox=""
                        title={entry.name}
                        className="w-full h-[66vh] rounded-lg bg-white"
                        style={{ border: "1px solid var(--tf-border)" }}
                      />
                    ) : (
                      <CodeLineRenderer content={text} fontSize={fontSize} highlight={highlight} />
                    )}
                  </>
                )}
              </div>
            )}

            {kind === "none" && (
              <div className="text-center space-y-3">
                <div className="text-sm font-semibold">{entry.name}</div>
                <div className="text-[13px]" style={{ color: "var(--tf-muted)" }}>
                  暂不支持内嵌预览此格式（.{entry.extension || "未知"}），可直接使用默认程序或选择其他程序打开
                </div>
                <div className="flex items-center justify-center gap-2">
                  <button
                    onClick={() => void api.openPath(entry.path)}
                    className="px-4 py-1.5 rounded-md text-[13px] font-semibold cursor-pointer"
                    style={{ background: "var(--tf-accent)", color: "#fff" }}
                  >
                    用系统默认程序打开
                  </button>
                  <button
                    onClick={() => void api.openWith(entry.path)}
                    className="px-4 py-1.5 rounded-md text-[13px] cursor-pointer"
                    style={{ border: "1px solid var(--tf-border)", color: "var(--tf-text)" }}
                  >
                    打开方式…
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

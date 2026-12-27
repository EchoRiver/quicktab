import React, { useEffect, useState } from "react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { Check, Copy, ExternalLink, X } from "lucide-react";
import { api } from "../api";
import type { FileEntry } from "../types";
import { formatBytes, getPreviewKind } from "../utils";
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
  const hasToggle =
    kind === "markdown" || kind === "json" || kind === "csv" || kind === "html";

  const [text, setText] = useState<string>("");
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [viewMode, setViewMode] = useState<"rendered" | "source">("rendered");
  const [copied, setCopied] = useState(false);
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
    setCopied(false);
    setViewMode(kind === "html" ? "source" : "rendered");
    setLoading(true);
    async function load() {
      if (isTextBased) {
        const res = await api.readTextPreview(entry.path);
        if (!active) return;
        setText(res.content);
        setTruncated(res.truncated);
      } else if (kind !== "none") {
        await invoke("allow_preview", { path: entry.path });
        if (active) setAllowedPath(entry.path);
      }
    }
    void load().catch((e) => { if (active) setError(String(e)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [entry.path, kind, isTextBased]);

  const handleCopyAll = () => {
    if (!text) return;
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 1400);
    });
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

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-6"
      onClick={onClose}
    >
      <div
        className="absolute inset-0"
        style={{ background: "rgba(0, 0, 0, 0.48)" }}
      />
      <div
        className="relative z-10 w-full max-w-4xl max-h-[85vh] rounded-xl flex flex-col"
        style={{
          background: "var(--tf-elevated)",
          border: "1px solid var(--tf-border)",
          boxShadow: "var(--tf-shadow)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between px-4 py-2.5 text-[13px] shrink-0 rounded-t-xl"
          style={{
            background: "var(--tf-chrome)",
            borderBottom: "1px solid var(--tf-border)",
          }}
        >
          <div className="flex items-center gap-3 min-w-0">
            <span className="font-semibold truncate">{entry.name}</span>
            <span className="tabular shrink-0" style={{ color: "var(--tf-muted)" }}>
              {formatBytes(entry.size)}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {hasToggle && !loading && !error && (
              <div
                className="flex items-center rounded-md p-0.5 text-xs"
                style={{
                  background: "var(--tf-surface)",
                  border: "1px solid var(--tf-border)",
                }}
              >
                <button
                  onClick={() => setViewMode("rendered")}
                  className="px-2 py-0.5 rounded cursor-pointer transition"
                  style={{
                    background:
                      viewMode === "rendered" ? "var(--tf-accent-soft)" : "transparent",
                    color:
                      viewMode === "rendered" ? "var(--tf-accent)" : "var(--tf-muted)",
                  }}
                >
                  {renderedLabel}
                </button>
                <button
                  onClick={() => setViewMode("source")}
                  className="px-2 py-0.5 rounded cursor-pointer transition"
                  style={{
                    background:
                      viewMode === "source" ? "var(--tf-accent-soft)" : "transparent",
                    color:
                      viewMode === "source" ? "var(--tf-accent)" : "var(--tf-muted)",
                  }}
                >
                  源码
                </button>
              </div>
            )}
            {isTextBased && text && !loading && !error && (
              <button
                onClick={handleCopyAll}
                className="flex items-center gap-1 px-2 py-1 rounded hover:bg-[var(--tf-hover)] cursor-pointer text-xs"
                style={{ color: copied ? "var(--tf-success)" : "var(--tf-muted)" }}
              >
                {copied ? <Check size={12} /> : <Copy size={12} />}
                <span>{copied ? "已复制" : "复制"}</span>
              </button>
            )}
            <button
              onClick={() => void api.openPath(entry.path)}
              className="flex items-center gap-1 px-2 py-1 rounded hover:bg-[var(--tf-hover)] cursor-pointer"
              style={{ color: "var(--tf-muted)" }}
            >
              <ExternalLink size={12} /> 外部打开
            </button>
            <button
              onClick={onClose}
              className="flex items-center gap-1 px-2 py-1 rounded hover:bg-[var(--tf-hover)] cursor-pointer"
              style={{
                color: "var(--tf-muted)",
                border: "1px solid var(--tf-border)",
              }}
            >
              <X size={12} /> Space / Esc
            </button>
          </div>
        </div>

        {/* Body */}
        <div
          className="flex-1 overflow-auto p-4 flex items-center justify-center min-h-[260px] rounded-b-xl"
          style={{ background: "var(--tf-surface)" }}
        >
          {!isTextBased && error && <div role="alert">{error}</div>}
          {assetUrl && kind === "image" && (
            <img
              src={assetUrl}
              alt={entry.name}
              className="max-w-full max-h-[70vh] object-contain rounded"
            />
          )}

          {assetUrl && kind === "video" && (
            <video
              src={assetUrl}
              controls
              autoPlay
              className="max-w-full max-h-[70vh] rounded"
            />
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
              className="w-full h-[70vh] rounded border-0 bg-white"
            />
          )}

          {isTextBased && (
            <div className="w-full self-start">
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
                      style={{
                        background: "var(--tf-accent-soft)",
                        color: "var(--tf-accent)",
                      }}
                    >
                      文件较大，仅预览前 512 KB 内容
                    </div>
                  )}
                  {!text ? (
                    <div className="text-[13px] py-6 text-center" style={{ color: "var(--tf-muted)" }}>
                      (空文件)
                    </div>
                  ) : viewMode === "source" || kind === "text" ? (
                    <CodeLineRenderer content={text} />
                  ) : kind === "markdown" ? (
                    <MarkdownRenderer content={text} />
                  ) : kind === "json" ? (
                    <JsonRenderer content={text} />
                  ) : kind === "csv" ? (
                    <CsvRenderer
                      content={text}
                      isTsv={entry.extension.toLowerCase() === "tsv"}
                    />
                  ) : kind === "html" ? (
                    <iframe
                      srcDoc={`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">${text}`}
                      sandbox=""
                      title={entry.name}
                      className="w-full h-[68vh] rounded-lg bg-white"
                      style={{ border: "1px solid var(--tf-border)" }}
                    />
                  ) : (
                    <CodeLineRenderer content={text} />
                  )}
                </>
              )}
            </div>
          )}

          {kind === "none" && (
            <div className="text-center space-y-3">
              <div className="text-sm font-semibold">{entry.name}</div>
              <div className="text-[13px]" style={{ color: "var(--tf-muted)" }}>
                暂不支持内嵌预览此格式（.{entry.extension || "未知"}），可直接使用默认程序打开
              </div>
              <button
                onClick={() => void api.openPath(entry.path)}
                className="px-4 py-1.5 rounded-md text-[13px] font-semibold cursor-pointer"
                style={{
                  background: "var(--tf-accent)",
                  color: "#fff",
                }}
              >
                用系统默认程序打开
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

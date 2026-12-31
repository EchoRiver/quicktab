import { useState } from "react";
import { Pause, Play, RotateCcw, X } from "lucide-react";
import { clearTaskHistory, useActivity } from "../activity";
import { api } from "../api";
import { finishTransfer } from "../transfers";
import type { TransferProgress } from "../types";
import { ModalShell } from "./Modals";
import { formatBytes, generateId } from "../utils";

export function Tasks({
  jobs,
  speeds,
  close,
  onRetryDone,
}: {
  jobs: TransferProgress[];
  speeds: Record<string, number>;
  close: () => void;
  onRetryDone: () => void;
}) {
  const history = useActivity((s) => s.history);
  const [retrying, setRetrying] = useState<number | null>(null);

  const retryFailed = async (id: number) => {
    const item = useActivity.getState().history.find((h) => h.id === id);
    if (!item?.meta || !item.failedPaths.length || retrying !== null) return;
    setRetrying(id);
    try {
      const res = await api.copyOrMoveWithProgress(
        generateId(),
        item.failedPaths,
        item.meta.destDir,
        item.meta.isMove,
        item.meta.conflict
      );
      finishTransfer(res, item.meta.isMove ? "移动" : "复制", item.meta);
      onRetryDone();
    } catch (e) {
      useActivity.setState((s) => ({
        history: [
          {
            id: Date.now(),
            time: Date.now(),
            label: item.label,
            path: item.meta!.destDir,
            succeeded: 0,
            skipped: 0,
            merged: 0,
            cancelled: false,
            errors: [String(e)],
            failedPaths: item.failedPaths,
            failures: 1,
            meta: item.meta,
          },
          ...s.history,
        ].slice(0, 100),
      }));
    } finally {
      setRetrying(null);
    }
  };

  return (
    <ModalShell title="任务中心" onClose={close}>
      <div className="space-y-3">
        {jobs.length === 0 && (
          <div className="text-[13px]" style={{ color: "var(--tf-muted)" }}>
            当前没有正在进行的传输任务
          </div>
        )}
        {jobs.map((job) => {
          const overallTotal = job.overallTotal ?? 0;
          const overallBytes = job.overallBytes ?? job.transferredBytes;
          const pct = overallTotal > 0 ? Math.min(100, Math.round((overallBytes / overallTotal) * 100)) : 0;
          const speed = speeds[job.jobId] ?? 0;
          return (
            <div key={job.jobId} className="rounded-lg p-3 space-y-2" style={{ background: "var(--tf-chrome)" }}>
              <div className="flex justify-between items-center gap-2">
                <strong>
                  {job.paused ? "已暂停" : ""}
                  {job.isMove ? "移动" : "复制"} · {job.doneCount}/{job.totalCount}
                </strong>
                <div className="flex items-center gap-1">
                  <button
                    className="px-2 h-7 rounded-md text-xs cursor-pointer hover:bg-[var(--tf-hover)] flex items-center gap-1"
                    style={{ color: "var(--tf-muted)" }}
                    onClick={() => void api.pauseTransfer(job.jobId, !job.paused)}
                  >
                    {job.paused ? <Play size={12} /> : <Pause size={12} />}
                    {job.paused ? "继续" : "暂停"}
                  </button>
                  <button
                    className="px-2 h-7 rounded-md text-xs cursor-pointer hover:bg-[var(--tf-hover)] flex items-center gap-1"
                    style={{ color: "var(--tf-danger)" }}
                    onClick={() => void api.cancelTransfer(job.jobId)}
                  >
                    <X size={12} /> 取消任务
                  </button>
                </div>
              </div>
              <div className="truncate text-[13px]" title={job.currentFile}>
                {job.currentFile || "正在准备…"}
              </div>
              <div className="h-1.5 rounded-full overflow-hidden" style={{ background: "var(--tf-border)" }}>
                <div
                  className="h-full rounded-full transition-all"
                  style={{
                    width: `${pct}%`,
                    background: job.paused ? "var(--tf-muted)" : "var(--tf-accent)",
                  }}
                />
              </div>
              <div className="flex justify-between text-xs tabular" style={{ color: "var(--tf-muted)" }}>
                <span>
                  {overallTotal > 0
                    ? `${formatBytes(overallBytes)} / ${formatBytes(overallTotal)}`
                    : "正在统计大小…"}
                  {speed > 0 ? ` · ${formatBytes(speed)}/s` : ""}
                </span>
                <span>{pct}%</span>
              </div>
            </div>
          );
        })}
        <div className="flex justify-between items-center pt-1" style={{ color: "var(--tf-muted)" }}>
          <span className="text-[13px]">操作历史 · 最近 100 条（已保存，重启后仍可查看）</span>
          <button
            className="text-xs cursor-pointer hover:underline disabled:opacity-40"
            disabled={!history.length}
            onClick={() => clearTaskHistory()}
          >
            清空记录
          </button>
        </div>
        {!history.length && (
          <div className="py-6 text-center text-[13px]" style={{ color: "var(--tf-muted)" }}>
            暂无已结束的操作
          </div>
        )}
        {history.map((item) => (
          <div key={item.id} className="space-y-1 pb-2 text-[13px]" style={{ borderBottom: "1px solid var(--tf-border)" }}>
            <div className="flex justify-between">
              <strong>
                {item.label}
                {item.cancelled ? " · 已取消" : ""}
              </strong>
              <time style={{ color: "var(--tf-muted)" }}>
                {new Date(item.time).toLocaleString()}
              </time>
            </div>
            <div className="truncate" title={item.path}>
              {item.path}
            </div>
            <div style={{ color: "var(--tf-muted)" }}>
              成功 {item.succeeded} 项
              {item.merged > 0 ? ` · 合并 ${item.merged} 项` : ""} · 跳过 {item.skipped} 项
            </div>
            {!!item.failures && (
              <details className="break-all" style={{ color: "var(--tf-danger)" }}>
                <summary className="cursor-pointer">
                  失败 {item.failures} 项{item.failures > 100 ? "（仅显示前 100 项）" : ""}
                </summary>
                {item.errors.map((error, i) => (
                  <p key={i} className="m-0">{error}</p>
                ))}
              </details>
            )}
            {item.meta && item.failedPaths.length > 0 && (
              <button
                className="flex items-center gap-1 px-2 h-7 rounded-md text-xs font-semibold cursor-pointer disabled:opacity-50"
                style={{ background: "var(--tf-accent-soft)", color: "var(--tf-accent)" }}
                disabled={retrying !== null}
                onClick={() => void retryFailed(item.id)}
              >
                <RotateCcw size={12} /> {retrying === item.id ? "正在重试…" : `重试失败项 (${item.failedPaths.length})`}
              </button>
            )}
          </div>
        ))}
      </div>
    </ModalShell>
  );
}

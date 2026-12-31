import { api } from "./api";
import { useStore } from "./store";
import type { ConflictPolicy, OperationResult } from "./types";

export function finishTransfer(
  result: OperationResult,
  action: "移动" | "复制" | "导入",
  retry?: { destDir: string; isMove: boolean; conflict: ConflictPolicy }
) {
  const { pushUndo, showToast, bumpRefresh } = useStore.getState();
  const { succeeded, skipped, errors, cancelled, createdPaths, merged, failedPaths } = result;
  if (action === "移动" && succeeded.length) {
    const entries = succeeded
      .map((from, i) => ({ from, to: createdPaths[i] }))
      .filter((e): e is { from: string; to: string } => Boolean(e.to));
    if (entries.length) pushUndo({ kind: "move", entries: entries.reverse() });
  }
  bumpRefresh();
  const parts = [`已${action} ${succeeded.length} 项`];
  if (merged?.length) parts.push(`已合并 ${merged.length} 项`);
  if (skipped.length) parts.push(`跳过 ${skipped.length} 项`);
  if (errors.length) parts.push(`失败 ${errors.length} 项（${errors[0]}）`);
  if (cancelled) parts.unshift("已取消");
  const retryAction =
    retry && failedPaths && failedPaths.length > 0
      ? {
          label: "重试失败项",
          run: async () => {
            const jobId = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
            try {
              const res = await api.copyOrMoveWithProgress(
                jobId,
                failedPaths,
                retry.destDir,
                retry.isMove,
                retry.conflict
              );
              finishTransfer(res, retry.isMove ? "移动" : "复制", retry);
            } catch (e) {
              showToast(String(e), "error");
            }
          },
        }
      : undefined;
  showToast(
    parts.join("，"),
    errors.length ? "error" : cancelled || skipped.length ? "info" : "success",
    retryAction
  );
}

import { useStore } from "./store";
import type { OperationResult } from "./types";

export function finishTransfer(result: OperationResult, action: "移动" | "复制" | "导入") {
  const { pushUndo, showToast } = useStore.getState();
  const { succeeded, skipped, errors, cancelled, createdPaths } = result;
  if (action === "移动" && succeeded.length) {
    const entries = succeeded.map((from, i) => ({ from, to: createdPaths[i] }));
    pushUndo({ kind: "move", entries: entries.reverse() });
  }
  const parts = [`已${action} ${succeeded.length} 项`];
  if (skipped.length) parts.push(`跳过 ${skipped.length} 项`);
  if (errors.length) parts.push(`失败 ${errors.length} 项（${errors[0]}）`);
  if (cancelled) parts.unshift("已取消");
  showToast(parts.join("，"), errors.length ? "error" : cancelled || skipped.length ? "info" : "success");
}

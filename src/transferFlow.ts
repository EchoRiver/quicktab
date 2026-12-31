import { api } from "./api";
import { askConflict } from "./dialogs";
import { useStore } from "./store";
import { finishTransfer } from "./transfers";
import { generateId } from "./utils";
import type { ConflictPolicy, OperationResult } from "./types";

/**
 * Checks the destination first and asks the user when names collide, then runs the
 * streaming transfer. Returns false when the user cancelled the conflict dialog.
 */
export async function transferWithConflict(
  sources: string[],
  destDir: string,
  isMove: boolean
): Promise<OperationResult | null> {
  if (sources.length === 0) return null;
  const conflicts = await api.checkConflicts(sources, destDir);
  let policy: ConflictPolicy = "rename";
  if (conflicts.length > 0) {
    const preferred = useStore.getState().settings.conflictDefault || "ask";
    if (preferred === "ask") {
      const chosen = await askConflict(conflicts, destDir, isMove);
      if (!chosen) return null;
      policy = chosen;
    } else {
      policy = preferred;
    }
  }
  const jobId = generateId();
  try {
    const res = await api.copyOrMoveWithProgress(jobId, sources, destDir, isMove, policy);
    finishTransfer(res, isMove ? "移动" : "复制", { destDir, isMove, conflict: policy });
    return res;
  } catch (e) {
    useStore.getState().showToast(String(e), "error");
    return null;
  }
}

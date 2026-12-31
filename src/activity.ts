import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import type { ConflictPolicy, OperationResult } from "./types";

export type TransferMeta = {
  kind: "transfer";
  sources: string[];
  destDir: string;
  isMove: boolean;
  conflict: ConflictPolicy;
};

export type RecordItem = {
  id: number;
  time: number;
  label: string;
  path: string;
  succeeded: number;
  skipped: number;
  merged: number;
  cancelled: boolean;
  errors: string[];
  failedPaths: string[];
  failures: number;
  meta?: TransferMeta;
};

export const useActivity = create<{ history: RecordItem[] }>(() => ({ history: [] }));
let counter = 0;
let persistTimer: number | undefined;

function persistHistory(history: RecordItem[]) {
  try {
    const win = globalThis as unknown as { window?: Window };
    if (win.window?.setTimeout) {
      win.window.clearTimeout(persistTimer);
      persistTimer = win.window.setTimeout(() => {
        void invoke("save_app_json", {
          name: "task_history.json",
          content: JSON.stringify(history.slice(0, 100)),
        }).catch(() => {});
      }, 300);
    }
  } catch {
    // Persistence is best-effort; history stays available in memory.
  }
}

/** Loads the persisted task history once at startup. */
export async function loadTaskHistory() {
  try {
    const raw = await invoke<string | null>("load_app_json", { name: "task_history.json" });
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const restored = parsed.slice(0, 100).map((item: Partial<RecordItem>, i: number) => ({
        id: Number(item.id) || i + 1,
        time: Number(item.time) || 0,
        label: String(item.label ?? ""),
        path: String(item.path ?? ""),
        succeeded: Number(item.succeeded) || 0,
        skipped: Number(item.skipped) || 0,
        merged: Number(item.merged) || 0,
        cancelled: Boolean(item.cancelled),
        errors: Array.isArray(item.errors) ? item.errors.map(String) : [],
        failedPaths: Array.isArray(item.failedPaths) ? item.failedPaths.map(String) : [],
        failures: Number(item.failures) || 0,
        meta: item.meta && typeof item.meta === "object" ? item.meta : undefined,
      }));
      counter = Math.max(counter, ...restored.map((r) => r.id));
      useActivity.setState({ history: restored });
    }
  } catch {
    // Ignore corrupt or missing history.
  }
}

/** Clears the history in memory and in the persisted task_history.json. */
export function clearTaskHistory() {
  useActivity.setState({ history: [] });
  persistHistory([]);
}

export function record<T extends OperationResult | string | number | void>(
  label: string,
  path: string,
  operation: Promise<T>,
  meta?: TransferMeta
): Promise<T> {
  const save = (
    succeeded: number,
    errors: string[],
    skipped = 0,
    cancelled = false,
    merged = 0,
    failedPaths: string[] = []
  ) => {
    const item: RecordItem = {
      id: ++counter,
      time: Date.now(),
      label,
      path,
      succeeded,
      skipped,
      merged,
      cancelled,
      errors: errors.slice(0, 100),
      failedPaths: failedPaths.slice(0, 100),
      failures: errors.length,
      ...(meta ? { meta } : {}),
    };
    let next: RecordItem[] = [];
    useActivity.setState((s) => {
      next = [item, ...s.history].slice(0, 100);
      return { history: next };
    });
    persistHistory(next);
  };
  return operation.then(
    (res) => {
      if (typeof res === "object" && res !== null) {
        save(
          res.succeeded.length,
          res.errors,
          res.skipped.length,
          res.cancelled,
          res.merged?.length ?? 0,
          res.failedPaths ?? []
        );
      } else {
        save(typeof res === "number" ? res : 1, []);
      }
      return res;
    },
    (e) => {
      save(0, [String(e)]);
      throw e;
    }
  );
}

import { create } from "zustand";
import type { ConflictItem, ConflictPolicy } from "./types";

export interface ConfirmOptions {
  title: string;
  message: string;
  detail?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

interface ConfirmState {
  pending: (ConfirmOptions & { resolve: (ok: boolean) => void }) | null;
  open: (opts: ConfirmOptions) => Promise<boolean>;
  settle: (ok: boolean) => void;
}

export const useConfirmDialog = create<ConfirmState>((set, get) => ({
  pending: null,
  open: (opts) =>
    new Promise<boolean>((resolve) => {
      const previous = get().pending;
      if (previous) previous.resolve(false);
      set({ pending: { ...opts, resolve } });
    }),
  settle: (ok) => {
    const cur = get().pending;
    set({ pending: null });
    cur?.resolve(ok);
  },
}));

/** Promise-based confirm dialog rendered by <DialogHost />. */
export function confirmDialog(opts: ConfirmOptions): Promise<boolean> {
  return useConfirmDialog.getState().open(opts);
}

export interface ConflictRequest {
  conflicts: ConflictItem[];
  destDir: string;
  isMove: boolean;
  resolve: (policy: ConflictPolicy | null) => void;
  applyToAll?: boolean;
}

interface ConflictState {
  pending: ConflictRequest | null;
  ask: (conflicts: ConflictItem[], destDir: string, isMove: boolean) => Promise<ConflictPolicy | null>;
  settle: (policy: ConflictPolicy | null) => void;
}

export const useConflictDialog = create<ConflictState>((set, get) => ({
  pending: null,
  ask: (conflicts, destDir, isMove) =>
    new Promise<ConflictPolicy | null>((resolve) => {
      const previous = get().pending;
      if (previous) previous.resolve(null);
      set({ pending: { conflicts, destDir, isMove, resolve } });
    }),
  settle: (policy) => {
    const cur = get().pending;
    set({ pending: null });
    cur?.resolve(policy);
  },
}));

/** Asks the user how to resolve name collisions; resolves null when cancelled. */
export function askConflict(
  conflicts: ConflictItem[],
  destDir: string,
  isMove: boolean
): Promise<ConflictPolicy | null> {
  return useConflictDialog.getState().ask(conflicts, destDir, isMove);
}

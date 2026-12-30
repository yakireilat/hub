"use client";

import { useHub } from "@/components/shell/HubProvider";
import { useToast } from "@/components/shell/Toast";

/** Runs an item's action and says how it went, with Undo when the action can be taken back. */
export function useAct() {
  const { act } = useHub();
  const toast = useToast();
  return async function run(itemId: string, actionId: string): Promise<void> {
    const r = await act(itemId, actionId);
    toast({ ...r, action: r.undo ? { label: "Undo", run: () => void run(itemId, r.undo!) } : undefined });
  };
}

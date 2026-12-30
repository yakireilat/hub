"use client";

import type { ActResult, Command, TodayView } from "@hub/core";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { createHubClient, type HubClient } from "@/lib/client";

interface HubState {
  today: TodayView | null;
  commands: Command[];
  /** How many items the Inbox has under Needs action. Not Today's count: Today leaves out media requests. */
  needsCount: number;
  error: string | null;
  /** For screens with their own data, such as Services. */
  client: HubClient;
  /** Reloads Today and the palette, e.g. after a service was added. */
  refresh(): Promise<void>;
  act(itemId: string, actionId: string): Promise<ActResult>;
  capture(text: string): Promise<ActResult>;
}

const HubContext = createContext<HubState | null>(null);

export function useHub(): HubState {
  const ctx = useContext(HubContext);
  if (!ctx) throw new Error("useHub outside HubProvider");
  return ctx;
}

export function HubProvider({ children }: { children: ReactNode }) {
  const [client] = useState(createHubClient);
  const [today, setToday] = useState<TodayView | null>(null);
  const [commands, setCommands] = useState<Command[]>([]);
  const [needsCount, setNeedsCount] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [t, c, inbox] = await Promise.all([client.today(), client.commands(), client.inbox()]);
      setToday(t);
      setCommands(c);
      setNeedsCount(inbox.entries.filter((e) => e.item.route === "needs_action").length);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [client]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 60_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const value = useMemo<HubState>(
    () => ({
      today,
      commands,
      needsCount,
      error,
      client,
      refresh,
      async act(itemId, actionId) {
        const result = await client.act(itemId, actionId);
        await refresh();
        return result;
      },
      async capture(text) {
        const result = await client.capture(text);
        void refresh();
        return result;
      },
    }),
    [client, commands, error, needsCount, refresh, today],
  );

  return <HubContext.Provider value={value}>{children}</HubContext.Provider>;
}

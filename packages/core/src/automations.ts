import type { Item } from "./item";

/** One n8n run, as the hub shows it. */
export interface RunView {
  id: string;
  status: "success" | "error" | "running" | "waiting" | "canceled";
  /** Epoch ms. */
  startedAt: number;
  /** Milliseconds; null while still running. */
  durationMs: number | null;
  href: string;
}

export interface WorkflowView {
  id: string;
  name: string;
  active: boolean;
  /** When it starts, in words: "daily 17:00", "when called". */
  when: string;
  /** Why it looks dated, when it does. */
  warning?: { label: string; detail: string };
  /** Newest run first, up to five. */
  recent: RunView[];
  runsToday: number;
  failedToday: number;
  href: string;
}

export interface AutomationsPayload {
  /** Archived ones are left out. */
  workflows: WorkflowView[];
  /** The automations outside n8n (backups, jobs on the machines, the weekly email); `meta.when` says when each runs. */
  jobs: Item[];
  /** Says so when some of the jobs couldn't be read. */
  jobsError?: string;
  /** True while n8n isn't connected (no N8N_API_KEY) and the screen shows sample data. */
  sample: boolean;
  /** Set when n8n didn't answer. */
  error?: string;
}

/** Late: half as long again as it should take, plus an hour, without a good run. */
export const isLate = (okAt: number, everyMs: number, now: number) => now - okAt > everyMs * 1.5 + 3_600_000;

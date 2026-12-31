"use client";

import type { ContainerView } from "@hub/core";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useHub } from "@/components/shell/HubProvider";

/** A container's last 300 log lines, refreshed every 3 s while Live is on. A native <dialog>, so Esc closes it. */
export function LogSheet({ container: c, onClose }: { container: ContainerView; onClose: () => void }) {
  const { client } = useHub();
  const dialog = useRef<HTMLDialogElement>(null);
  const pre = useRef<HTMLPreElement>(null);
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState(true);
  const [filter, setFilter] = useState("");

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  useEffect(() => {
    let stop = false;
    const load = async () => {
      try {
        const t = await client.containerLogs(c.node, c.name);
        if (stop) return;
        const atBottom = !pre.current || pre.current.scrollHeight - pre.current.scrollTop - pre.current.clientHeight < 40;
        setText(t);
        setError(null);
        // Follow the tail unless the reader has scrolled up.
        if (atBottom) requestAnimationFrame(() => pre.current && (pre.current.scrollTop = pre.current.scrollHeight));
      } catch (e) {
        if (!stop) setError(e instanceof Error ? e.message : String(e));
      }
    };
    void load();
    const t = live ? window.setInterval(load, 3_000) : undefined;
    return () => {
      stop = true;
      window.clearInterval(t);
    };
  }, [client, c.node, c.name, live]);

  const f = filter.trim().toLowerCase();
  const lines = (text ?? "").split("\n").filter((l) => l && (!f || l.toLowerCase().includes(f)));

  return (
    <dialog
      ref={dialog}
      onClose={onClose}
      aria-label={`Logs of ${c.name}`}
      className="m-0 h-dvh max-h-none w-full max-w-none bg-surface p-0 text-fg backdrop:bg-black/40 md:m-auto md:h-[80vh] md:max-w-[960px] md:rounded-[22px] md:border md:border-line"
    >
      <div className="flex h-full flex-col">
        <div className="flex flex-wrap items-center gap-2 border-b border-divider px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
          <h2 className="mr-auto text-[17px] font-semibold">
            {c.name} <span className="text-[13px] font-normal text-muted">· {c.node}</span>
          </h2>
          <input
            type="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter lines"
            aria-label="Filter log lines"
            className="min-h-9 w-40 rounded-[10px] border border-edge bg-raised px-3 text-[13px] outline-none placeholder:text-muted focus-visible:border-accent touch:min-h-11"
          />
          <button
            type="button"
            aria-pressed={live}
            onClick={() => setLive((l) => !l)}
            className={`min-h-9 touch:min-h-11 rounded-full px-3.5 text-[13px] font-medium ${live ? "bg-st-up/15 text-st-up" : "bg-raised text-muted"}`}
          >
            {live ? "● Live" : "◌ Paused"}
          </button>
          <button type="button" onClick={() => dialog.current?.close()} className="min-h-9 touch:min-h-11 rounded-full bg-raised px-3.5 text-[13px] font-medium text-accent-soft">
            Done
          </button>
        </div>
        {error && <p className="px-4 py-2 text-[13px] text-st-failed">■ {error}</p>}
        <pre ref={pre} className="min-h-0 flex-1 overflow-auto px-4 py-3 font-mono text-[12px] leading-relaxed text-fg-soft">
          {text === null ? "Loading…" : lines.length ? lines.flatMap((l, i): ReactNode[] => [highlight(l, i), "\n"]) : "No lines."}
        </pre>
      </div>
    </dialog>
  );
}

/** Timestamp in local time, dimmed; errors and warnings tinted, so problems stand out in a long log. */
function highlight(line: string, i: number) {
  const m = /^(\S+Z) (.*)$/.exec(line);
  const [ts, body] = m ? [m[1]!, m[2]!] : ["", line];
  const tone = /\b(error|fatal|panic|exception|fail(ed)?)\b/i.test(body) ? "text-st-failed" : /\bwarn(ing)?\b/i.test(body) ? "text-st-slow" : "";
  return (
    <span key={i}>
      {ts && <span className="text-muted">{new Date(ts).toLocaleTimeString([], { hour12: false })} </span>}
      <span className={tone}>{body}</span>
    </span>
  );
}

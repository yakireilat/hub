"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { useHub } from "@/components/shell/HubProvider";
import { useToast } from "@/components/shell/Toast";

export function Capture() {
  const [text, setText] = useState("");
  const [pending, start] = useTransition();
  const ref = useRef<HTMLInputElement>(null);
  const toast = useToast();
  const { capture } = useHub();
  const params = useSearchParams();

  useEffect(() => {
    if (params.get("capture")) ref.current?.focus();
  }, [params]);

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          // Whatever goes wrong, the text stays in the box.
          const r = await capture(text).catch(() => ({ ok: false, message: "Not saved: can't reach the hub" }));
          toast(r);
          if (r.ok) setText("");
        });
      }}
    >
      <label htmlFor="capture" className="label-caps">
        Capture
      </label>
      <div className="flex min-h-12 items-center gap-2 rounded-[14px] border border-edge bg-surface pl-4 pr-0.5 focus-within:ring-2 focus-within:ring-accent/50">
        <input
          id="capture"
          ref={ref}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Escape" && e.currentTarget.blur()}
          placeholder="A note, task or link…"
          autoComplete="off"
          className="min-h-11 min-w-0 flex-1 bg-transparent text-fg outline-none placeholder:text-muted"
        />
        <button
          type="submit"
          disabled={pending}
          aria-label="Save capture"
          className="group flex size-11 items-center justify-center rounded-full disabled:opacity-60"
        >
          <span className="flex size-9 items-center justify-center rounded-full bg-fill text-on-accent group-hover:bg-fill-hover">
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
              <path d="M12 19V5M5 12l7-7 7 7" />
            </svg>
          </span>
        </button>
      </div>
    </form>
  );
}

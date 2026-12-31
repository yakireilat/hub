"use client";

import { parseQuery, type Command as HubCommand, type Scope } from "@hub/core";
import { Command } from "cmdk";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { useAct } from "@/components/item/useAct";
import { NAV } from "@/lib/nav";

const SCOPES: { scope: Scope | "all"; prefix: string; label: string }[] = [
  { scope: "all", prefix: "", label: "All" },
  { scope: "action", prefix: ">", label: "Actions" },
  { scope: "note", prefix: "#", label: "Notes & docs" },
  { scope: "calendar", prefix: "@", label: "Calendar" },
  { scope: "service", prefix: "/", label: "Services" },
];

const GROUPS: { scope: Scope; label: string; icon: string; tone: string }[] = [
  { scope: "action", label: "Actions", icon: ">", tone: "text-accent-soft" },
  { scope: "note", label: "Notes & docs", icon: "#", tone: "text-[#C49AF2]" },
  { scope: "calendar", label: "Calendar", icon: "@", tone: "text-st-info" },
  { scope: "service", label: "Services", icon: "/", tone: "text-st-up" },
  { scope: "nav", label: "Go to", icon: "→", tone: "text-muted" },
];

const navCommands: HubCommand[] = [
  ...NAV.map((n) => ({
    id: `nav:${n.slug}`,
    label: `Go to ${n.label}`,
    keywords: [`g ${n.key}`],
    scope: "nav" as const,
    href: n.href,
  })),
  { id: "nav:more", label: "Go to More", keywords: ["apps"], scope: "nav", href: "/more" },
  { id: "services:add", label: "Add a service", keywords: ["monitor", "new", "uptime"], scope: "service", href: "/services?add=1" },
  { id: "services:edit", label: "Edit services", keywords: ["remove", "delete", "monitor"], scope: "service", href: "/services?edit=1" },
  { id: "tokens:new", label: "Create an API token", keywords: ["api", "key", "settings", "system user"], scope: "action", href: "/settings?new=1" },
  { id: "tokens:revoke", label: "Revoke an API token", keywords: ["api", "key", "settings", "audit"], scope: "action", href: "/settings#tokens" },
];

function matches(cmd: HubCommand, text: string) {
  if (!text) return true;
  const hay = [cmd.label, ...(cmd.keywords ?? [])].join(" ").toLowerCase();
  return text.toLowerCase().split(/\s+/).every((w) => hay.includes(w));
}

function Highlight({ label, text }: { label: string; text: string }) {
  const word = text.trim().split(/\s+/)[0] ?? "";
  const at = word ? label.toLowerCase().indexOf(word.toLowerCase()) : -1;
  if (at < 0) return <>{label}</>;
  return (
    <>
      {label.slice(0, at)}
      <mark className="rounded-[3px] bg-accent/25 text-accent-soft">{label.slice(at, at + word.length)}</mark>
      {label.slice(at + word.length)}
    </>
  );
}

export function CommandPalette({
  open,
  onOpenChange,
  commands,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  commands: HubCommand[];
}) {
  const [raw, setRaw] = useState("");
  const [, start] = useTransition();
  const router = useRouter();
  const act = useAct();
  const { scope, text } = parseQuery(raw);

  const groups = useMemo(() => {
    const all = [...commands, ...navCommands].filter(
      (c) => (scope === "all" || c.scope === scope) && matches(c, text),
    );
    return GROUPS.map((g) => ({ ...g, items: all.filter((c) => c.scope === g.scope) })).filter((g) => g.items.length);
  }, [commands, scope, text]);

  function setScope(s: Scope | "all") {
    const prefix = SCOPES.find((x) => x.scope === s)?.prefix ?? "";
    setRaw(prefix ? `${prefix} ${text}` : text);
  }

  function close() {
    onOpenChange(false);
    setRaw("");
  }

  function run(cmd: HubCommand, inSource = false) {
    close();
    if (cmd.action && !inSource) {
      const { itemId, actionId } = cmd.action;
      start(() => act(itemId ?? cmd.id, actionId));
    } else if (cmd.href?.startsWith("/")) {
      router.push(cmd.href);
    } else if (cmd.href) {
      window.open(cmd.href, "_blank", "noreferrer");
    }
  }

  return (
    <Command.Dialog
      open={open}
      onOpenChange={(o) => (o ? onOpenChange(true) : close())}
      label="Command palette"
      shouldFilter={false}
      overlayClassName="fixed inset-0 z-40 bg-black/30"
      contentClassName="fixed inset-0 z-50 flex flex-col overflow-hidden bg-surface pt-[env(safe-area-inset-top)] md:inset-x-3 md:bottom-auto md:top-[12vh] md:mx-auto md:max-w-[640px] md:rounded-[22px] md:border md:border-line md:bg-surface/90 md:pt-0 md:shadow-[0_24px_80px_rgba(0,0,0,0.35)] md:backdrop-blur-2xl md:backdrop-saturate-150"
    >
      <div className="flex items-center gap-3 px-3 pb-2 pt-3">
        <label className="flex min-h-11 flex-1 items-center gap-2 rounded-[12px] border border-edge bg-raised px-3">
        <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="flex-none text-muted">
          <circle cx="11" cy="11" r="7" />
          <path d="M20 20l-3.5-3.5" />
        </svg>
        <Command.Input
          value={raw}
          onValueChange={setRaw}
          placeholder="Search or run a command"
          className="min-h-11 min-w-0 flex-1 bg-transparent text-[17px] text-fg outline-none placeholder:text-muted focus-visible:outline-none"
          onKeyDown={(e) => {
            if (e.key === "Tab") {
              e.preventDefault();
              const i = SCOPES.findIndex((s) => s.scope === scope);
              setScope(SCOPES[(i + (e.shiftKey ? SCOPES.length - 1 : 1)) % SCOPES.length]!.scope);
            }
          }}
        />
        <kbd className="hidden flex-none font-sans text-xs text-muted md:inline">esc</kbd>
        </label>
        <button type="button" onClick={close} className="min-h-11 text-[17px] text-accent md:hidden">
          Cancel
        </button>
      </div>

      <div role="tablist" aria-label="Scope" className="flex gap-2 overflow-x-auto border-b border-divider px-3 pb-3 [scrollbar-width:none]">
        {SCOPES.map((s) => (
          <button
            key={s.scope}
            type="button"
            role="tab"
            aria-selected={scope === s.scope}
            onClick={() => setScope(s.scope)}
            className={`min-h-8 min-w-11 flex-none whitespace-nowrap touch:min-h-11 rounded-full px-3 text-[13px] font-medium ${
              scope === s.scope ? "bg-fill text-on-accent" : "bg-raised text-fg-soft"
            }`}
          >
            {s.prefix && <span className="hidden md:inline">{s.prefix} </span>}
            {s.label}
          </button>
        ))}
      </div>

      <Command.List className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-2 md:max-h-[52vh]">
        <Command.Empty className="px-5 py-6 text-muted">Nothing matches “{text}”.</Command.Empty>
        {groups.map((g) => (
          <Command.Group
            key={g.scope}
            heading={g.label}
            className="[&_[cmdk-group-heading]]:label-caps [&_[cmdk-group-heading]]:px-4 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-2.5"
          >
            {g.items.map((c) => (
              <Command.Item
                key={c.id}
                value={c.id}
                onSelect={() => run(c)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) run(c, true);
                }}
                className="group mx-2 flex min-h-12 cursor-pointer items-center gap-3 rounded-[10px] px-2.5 data-[selected=true]:bg-accent/15"
              >
                <span aria-hidden="true" className={`flex size-7 flex-none items-center justify-center rounded-[8px] bg-raised text-xs ${g.tone}`}>
                  {g.icon}
                </span>
                <span className="min-w-0 flex-1 truncate">
                  <Highlight label={c.label} text={text} />
                </span>
                <span className="hidden text-xs text-muted md:group-data-[selected=true]:inline">
                  {c.action ? "↵ run" : "↵ open"}
                </span>
              </Command.Item>
            ))}
          </Command.Group>
        ))}
      </Command.List>

      <div className="hidden gap-4 border-t border-divider px-4 py-2.5 text-xs text-muted md:flex">
        <span><kbd className="font-sans">↑↓</kbd> move</span>
        <span><kbd className="font-sans">tab</kbd> scope</span>
        <span><kbd className="font-sans">⌘↵</kbd> open in source</span>
        <span className="ml-auto">{groups.reduce((n, g) => n + g.items.length, 0)} results</span>
      </div>
    </Command.Dialog>
  );
}

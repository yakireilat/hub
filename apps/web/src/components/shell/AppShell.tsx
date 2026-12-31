"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { CommandPalette } from "@/components/palette/CommandPalette";
import { MORE_PAGES, NAV, TABS } from "@/lib/nav";
import { Icon, Logo } from "./icons";
import { useHub } from "./HubProvider";
import { ThemeToggle } from "./ThemeToggle";

function typing(target: EventTarget | null) {
  const el = target as HTMLElement | null;
  return !!el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName));
}

export function AppShell({ children }: { children: ReactNode }) {
  const { commands, needsCount } = useHub();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const router = useRouter();
  const pathname = usePathname();
  const pendingG = useRef<number | null>(null);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((o) => !o);
        return;
      }
      if (paletteOpen || typing(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;

      if (pendingG.current !== null) {
        window.clearTimeout(pendingG.current);
        pendingG.current = null;
        const entry = NAV.find((n) => n.key === e.key);
        if (entry) {
          e.preventDefault();
          router.push(entry.href);
        }
        return;
      }
      if (e.key === "g") {
        pendingG.current = window.setTimeout(() => (pendingG.current = null), 1200);
      } else if (e.key === "c") {
        e.preventDefault();
        const field = document.getElementById("capture");
        if (field) field.focus();
        else router.push("/?capture=1");
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [paletteOpen, router]);

  const active = (href: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href));
  const activeTab = (href: string) => active(href) || (href === "/more" && MORE_PAGES.some((n) => active(n.href)));

  return (
    <div className="flex min-h-dvh">
      <nav
        aria-label="Main"
        className="material sticky top-0 hidden h-dvh w-60 flex-none flex-col gap-0.5 border-r border-divider px-3 py-4 md:flex"
      >
        <div className="flex items-center gap-2.5 px-2 pb-5 pt-1">
          <Logo size={34} />
          <span className="flex flex-col leading-tight">
            <span className="text-[15px] font-semibold">Hub</span>
            <span className="text-[12px] text-muted">Mesh control center</span>
          </span>
        </div>
        {NAV.map((n) => (
          <Link
            key={n.slug}
            href={n.href}
            aria-current={active(n.href) ? "page" : undefined}
            title={`g ${n.key}`}
            className={`flex min-h-9 touch:min-h-11 items-center gap-2.5 rounded-lg px-2 text-[14px] ${
              active(n.href) ? "bg-accent/15 font-medium text-fg" : "text-fg-soft hover:bg-raised/70"
            }`}
          >
            <Icon name={n.slug} size={18} className="text-accent" />
            <span className="flex-1">{n.label}</span>
            {n.slug === "inbox" && needsCount > 0 && <span className="text-[13px] tabular-nums text-muted">{needsCount}</span>}
          </Link>
        ))}
      </nav>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="material sticky top-0 z-20 flex items-center gap-2 border-b border-divider px-4 py-2 md:px-8">
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="flex min-h-9 touch:min-h-11 min-w-0 max-w-md flex-1 items-center gap-2 rounded-[10px] border border-edge bg-raised/80 px-2.5 text-left text-muted"
          >
            <Icon name="search" size={16} />
            <span className="flex-1 truncate">Search or run a command…</span>
            <kbd className="hidden font-sans text-xs md:inline">⌘K</kbd>
          </button>
          <div className="ml-auto" />
          <ThemeToggle />
        </header>
        <main className="w-full max-w-[1120px] flex-1 px-4 pb-28 pt-6 md:px-8 md:pb-12 md:pt-8">{children}</main>
      </div>

      <nav
        aria-label="Tabs"
        className="material fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-divider px-2 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-1.5 md:hidden"
      >
        {TABS.map((n) => (
          <Link
            key={n.slug}
            href={n.href}
            aria-current={activeTab(n.href) ? "page" : undefined}
            className={`relative flex min-h-12 flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${activeTab(n.href) ? "text-accent" : "text-muted"}`}
          >
            <Icon name={n.slug} size={24} />
            {n.label}
            {n.slug === "inbox" && needsCount > 0 && (
              <span className="absolute left-1/2 top-0.5 ml-2 min-w-[18px] rounded-full bg-st-failed px-1 text-center text-[11px] leading-[18px] text-white">
                {needsCount}
              </span>
            )}
          </Link>
        ))}
      </nav>

      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} commands={commands} />
    </div>
  );
}

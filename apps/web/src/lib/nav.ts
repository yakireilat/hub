export interface NavEntry {
  slug: string;
  href: string;
  label: string;
  /** Second key of the `g <key>` shortcut. */
  key: string;
}

export const NAV: NavEntry[] = [
  { slug: "today", href: "/", label: "Today", key: "t" },
  { slug: "inbox", href: "/inbox", label: "Inbox", key: "i" },
  { slug: "calendar", href: "/calendar", label: "Calendar", key: "c" },
  { slug: "media", href: "/media", label: "Media", key: "m" },
  { slug: "services", href: "/services", label: "Services", key: "s" },
  { slug: "containers", href: "/containers", label: "Containers", key: "d" },
  { slug: "updates", href: "/updates", label: "Updates", key: "u" },
  { slug: "automations", href: "/automations", label: "Automations", key: "a" },
  { slug: "settings", href: "/settings", label: "Settings", key: "," },
];

const PHONE_TABS = ["today", "inbox", "calendar", "media"];

/** The phone's tab bar. More (/more) lists the apps, then the screens without a tab of their own. */
export const TABS: Omit<NavEntry, "key">[] = [
  ...NAV.filter((n) => PHONE_TABS.includes(n.slug)),
  { slug: "more", href: "/more", label: "More" },
];
export const MORE_PAGES = NAV.filter((n) => !PHONE_TABS.includes(n.slug));

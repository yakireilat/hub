/** Line icons for navigation, drawn on a 24 px grid in the SF Symbols manner. Decorative: labels carry the meaning. */
const PATHS: Record<string, string> = {
  today: "M12 3v2M12 19v2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M3 12h2M19 12h2M5.6 18.4 7 17M17 7l1.4-1.4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z",
  inbox: "M3 13h5l1.5 3h5L16 13h5M5.5 5h13L21 13v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-5z",
  calendar: "M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v11a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5zM4 9h16M8 2.5v3M16 2.5v3",
  media: "M4 6.5A1.5 1.5 0 0 1 5.5 5h13A1.5 1.5 0 0 1 20 6.5v11a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5zM10 9l5 3-5 3z",
  services: "M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v3A1.5 1.5 0 0 1 18.5 10h-13A1.5 1.5 0 0 1 4 8.5zM4 15.5A1.5 1.5 0 0 1 5.5 14h13a1.5 1.5 0 0 1 1.5 1.5v3a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5zM7.5 7h.01M7.5 17h.01",
  containers: "M12 3 20 7.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9",
  updates: "M20 12a8 8 0 1 1-2.34-5.66M20 4v4.5h-4.5M12 8v4.5l3 1.8",
  automations: "M13 3 5 13.5h6L10 21l8-10.5h-6z",
  settings: "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM19.4 13.5a7.6 7.6 0 0 0 0-3l2-1.6-2-3.4-2.4 1a7.5 7.5 0 0 0-2.6-1.5L14 2.5h-4l-.4 2.5A7.5 7.5 0 0 0 7 6.5l-2.4-1-2 3.4 2 1.6a7.6 7.6 0 0 0 0 3l-2 1.6 2 3.4 2.4-1a7.5 7.5 0 0 0 2.6 1.5l.4 2.5h4l.4-2.5a7.5 7.5 0 0 0 2.6-1.5l2.4 1 2-3.4z",
  more: "M5.8 4h2.9a1.8 1.8 0 0 1 1.8 1.8v2.9a1.8 1.8 0 0 1-1.8 1.8H5.8A1.8 1.8 0 0 1 4 8.7V5.8A1.8 1.8 0 0 1 5.8 4zM15.3 4h2.9A1.8 1.8 0 0 1 20 5.8v2.9a1.8 1.8 0 0 1-1.8 1.8h-2.9a1.8 1.8 0 0 1-1.8-1.8V5.8A1.8 1.8 0 0 1 15.3 4zM5.8 13.5h2.9a1.8 1.8 0 0 1 1.8 1.8v2.9A1.8 1.8 0 0 1 8.7 20H5.8A1.8 1.8 0 0 1 4 18.2v-2.9a1.8 1.8 0 0 1 1.8-1.8zM15.3 13.5h2.9a1.8 1.8 0 0 1 1.8 1.8v2.9a1.8 1.8 0 0 1-1.8 1.8h-2.9a1.8 1.8 0 0 1-1.8-1.8v-2.9a1.8 1.8 0 0 1 1.8-1.8z",
  search: "M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5 20 20",
};

export function Icon({ name, size = 20, className }: { name: keyof typeof PATHS | string; size?: number; className?: string }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d={PATHS[name]} />
    </svg>
  );
}

/** The mascot's small form: the hood, with the spider for a face. The app icon is the same drawing
 * (scripts/icons.mjs), and the whole figure is on the sign-in and error pages (deploy/auth). */
export function Logo({ size = 32 }: { size?: number }) {
  return (
    <svg aria-hidden="true" data-logo viewBox="34 12 172 172" width={size} height={size} className="flex-none">
      <path d="M120 12C97 12 83 25 76 46L50 124C46 136 47 142 56 147L120 184Z" fill="var(--hub-hood)" />
      <path d="M120 12C97 12 83 25 76 46L50 124C46 136 47 142 56 147L120 184Z" fill="var(--hub-hood-lit)" transform="matrix(-1 0 0 1 240 0)" />
      <path d="M120 38C111 38 106 43 98 49L88 57C82 62 80 68 78 77L72 108L58 134C56 138 57 140 60 142L120 174L180 142C183 140 184 138 182 134L168 108L162 77C160 68 158 62 152 57L142 49C134 43 129 38 120 38Z" fill="#111113" />
      <g transform="translate(73.2 52.2) scale(.39)" fill="none" stroke="#0A84FF" strokeWidth="20" strokeLinejoin="round">
        <path d="M106 108L36 98V70L110 28M106 132L36 142V170L110 212" />
        <path d="M106 108L36 98V70L110 28M106 132L36 142V170L110 212" transform="matrix(-1 0 0 1 240 0)" />
        <path fillRule="evenodd" d="M120 76L158 99V141L120 164L82 141V99ZM120 102A18 18 0 1 0 120.1 102Z" fill="#0A84FF" stroke="none" />
      </g>
    </svg>
  );
}

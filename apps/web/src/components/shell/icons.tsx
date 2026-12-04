/** Line icons for navigation, drawn on a 24 px grid in the SF Symbols manner. Decorative: labels carry the meaning. */
const PATHS: Record<string, string> = {
  today: "M12 3v2M12 19v2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M3 12h2M19 12h2M5.6 18.4 7 17M17 7l1.4-1.4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z",
  inbox: "M3 13h5l1.5 3h5L16 13h5M5.5 5h13L21 13v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-5z",
  calendar: "M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v11a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5zM4 9h16M8 2.5v3M16 2.5v3",
  services: "M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v3A1.5 1.5 0 0 1 18.5 10h-13A1.5 1.5 0 0 1 4 8.5zM4 15.5A1.5 1.5 0 0 1 5.5 14h13a1.5 1.5 0 0 1 1.5 1.5v3a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5zM7.5 7h.01M7.5 17h.01",
  containers: "M12 3 20 7.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9",
  updates: "M20 12a8 8 0 1 1-2.34-5.66M20 4v4.5h-4.5M12 8v4.5l3 1.8",
  automations: "M13 3 5 13.5h6L10 21l8-10.5h-6z",
  settings: "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM19.4 13.5a7.6 7.6 0 0 0 0-3l2-1.6-2-3.4-2.4 1a7.5 7.5 0 0 0-2.6-1.5L14 2.5h-4l-.4 2.5A7.5 7.5 0 0 0 7 6.5l-2.4-1-2 3.4 2 1.6a7.6 7.6 0 0 0 0 3l-2 1.6 2 3.4 2.4-1a7.5 7.5 0 0 0 2.6 1.5l.4 2.5h4l.4-2.5a7.5 7.5 0 0 0 2.6-1.5l2.4 1 2-3.4z",
  search: "M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5 20 20",
};

export function Icon({ name, size = 20, className }: { name: keyof typeof PATHS | string; size?: number; className?: string }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d={PATHS[name]} />
    </svg>
  );
}

/** The hub's mark: a triangular lattice of six nodes, the hub in blue (same drawing as the app icon). */
export function Logo({ size = 32 }: { size?: number }) {
  return (
    <span
      aria-hidden="true"
      className="flex flex-none items-center justify-center rounded-[22%] bg-gradient-to-b from-[#2A2D35] to-[#0E0F13] shadow-sm ring-1 ring-white/10"
      style={{ width: size, height: size }}
    >
      <svg viewBox="0 0 512 512" width={size * 0.84} height={size * 0.84}>
        <path d="M256 86L180 218 M256 86L332 218 M180 218L332 218 M180 218L104 350 M180 218L256 350 M332 218L256 350 M332 218L408 350 M104 350L256 350 M256 350L408 350" fill="none" stroke="#fff" strokeOpacity="0.9" strokeWidth="17" strokeLinecap="round"/><circle cx="256" cy="86" r="23" fill="#fff"/><circle cx="180" cy="218" r="23" fill="#fff"/><circle cx="104" cy="350" r="23" fill="#fff"/><circle cx="256" cy="350" r="23" fill="#fff"/><circle cx="408" cy="350" r="23" fill="#fff"/><circle cx="332" cy="218" r="30" fill="#0A84FF" stroke="#fff" strokeWidth="10"/>
      </svg>
    </span>
  );
}

const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const day = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long" });

/** Formats in the viewer's time zone; data renders only in the browser, so there is no hydration mismatch. */
export const hhmm = (iso: string | Date) => clock.format(new Date(iso));
const shortDay = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const shortDayYear = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

/** "14:20" today, "28 Dec" this year, "28 Dec 2025" before that. */
export function timeOrDay(iso: string, now = new Date()): string {
  const d = new Date(iso);
  if (d.toDateString() === now.toDateString()) return hhmm(d);
  return (d.getFullYear() === now.getFullYear() ? shortDay : shortDayYear).format(d);
}
export const longDay = (d: Date) => day.format(d);

/** "<1 min", "12 min", "5 h", "3 d": how long ago `from` was. */
export function duration(from: number, now = Date.now()): string {
  const min = Math.floor((now - from) / 60_000);
  if (min < 1) return "<1 min";
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 48) return `${h} h`;
  return `${Math.floor(h / 24)} d`;
}

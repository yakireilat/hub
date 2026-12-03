import type { Incident } from "@hub/core";
import { duration, hhmm } from "@/lib/format";

const day = (t: number) => new Date(t).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });

/** Outages in the last 7 days, newest first: who, when, how long. */
export function Incidents({ incidents }: { incidents: Incident[] }) {
  return (
    <section aria-labelledby="incidents" className="flex flex-col gap-2">
      <h2 id="incidents" className="px-1 text-[20px] font-semibold tracking-tight">
        Incidents
      </h2>
      {incidents.length === 0 ? (
        <p className="rounded-[18px] bg-surface p-4 text-muted">
          <span className="text-st-up">● None in 7 days.</span> Every service has stayed up.
        </p>
      ) : (
        <ol className="flex flex-col divide-y divide-divider rounded-[18px] bg-surface px-4">
          {incidents.slice(0, 10).map((i) => (
            <li key={`${i.id}-${i.start}`} className="flex min-h-12 flex-wrap items-center justify-between gap-x-3 py-2">
              <span>
                <span className={i.end ? "text-muted" : "text-st-failed"}>■</span> <span className="font-medium">{i.name}</span>{" "}
                <span className="text-[13px] text-muted">· {i.node}</span>
              </span>
              <span className="text-[13px] tabular-nums text-muted">
                {i.end === null ? (
                  <span className="text-st-failed">Down {duration(i.start)} · since {hhmm(new Date(i.start))}</span>
                ) : (
                  <>
                    {day(i.start)} {hhmm(new Date(i.start))}–{hhmm(new Date(i.end))} · down {duration(i.start, i.end)}
                  </>
                )}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

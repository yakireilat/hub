import type { NodesPayload, NodeView } from "@hub/core";
import { statusText } from "@/components/item/Item";
import { duration } from "@/lib/format";

/** Rings turn amber past 80 % and red past 90 %; the number is always printed inside them. */
function tone(pct: number) {
  return pct >= 90 ? "text-st-failed" : pct >= 80 ? "text-st-slow" : "text-accent";
}

const R = 21;
const C = 2 * Math.PI * R;

function Meter({ label, pct, text, sub }: { label: string; pct: number | null; text: string; sub?: string }) {
  return (
    <div className="flex flex-col items-center gap-1 text-center">
      <span className="relative flex size-14 items-center justify-center">
        <svg aria-hidden="true" viewBox="0 0 50 50" className="absolute inset-0 -rotate-90">
          <circle cx="25" cy="25" r={R} fill="none" strokeWidth="4.5" className="stroke-divider" />
          {pct !== null && (
            <circle
              cx="25"
              cy="25"
              r={R}
              fill="none"
              strokeWidth="4.5"
              strokeLinecap="round"
              stroke="currentColor"
              strokeDasharray={`${(Math.min(100, Math.max(2, pct)) / 100) * C} ${C}`}
              className={tone(pct)}
            />
          )}
        </svg>
        <span className="text-[13px] font-semibold tabular-nums">{text}</span>
      </span>
      <span className="text-[11px] text-muted">
        {label}
        {sub && <> · {sub}</>}
      </span>
    </div>
  );
}

/** "Disk" when a machine has one; with more, "System" for / and the mount's last folder for the rest. */
function diskName(mount: string, count: number) {
  if (count === 1) return "Disk";
  return mount === "/" ? "System" : mount.split("/").filter(Boolean).pop()!.replace(/^./, (c) => c.toUpperCase());
}

const gb = (bytes: number) => `${(bytes / 1e9).toFixed(bytes >= 1e10 ? 0 : 1)} GB`;

function presenceLine(n: NodeView): { status: "up" | "idle" | "info"; text: string } {
  if (!n.presence) return { status: "info", text: "Not on the tailnet" };
  if (n.presence.online) return { status: "up", text: "Online" };
  return { status: "idle", text: n.presence.lastSeen ? `Offline · seen ${duration(n.presence.lastSeen)} ago` : "Offline" };
}

const SHAPE = { up: "●", idle: "◌", info: "◆" } as const;

function Tile({ n, tailscaleOn }: { n: NodeView; tailscaleOn: boolean }) {
  const p = tailscaleOn ? presenceLine(n) : null;
  const m = n.metrics;
  const summary = [
    p?.text,
    n.services ? `${n.services} services${n.failing ? `, ${n.failing} failing` : ""}` : null,
    m
      ? `CPU ${Math.round(m.cpu ?? 0)}%, memory ${Math.round(m.memory ?? 0)}%, ${
          m.disks && m.disks.length > 1
            ? m.disks.map((d) => `${diskName(d.mount, m.disks!.length).toLowerCase()} disk ${Math.round(d.pct)}%`).join(", ")
            : `disk ${Math.round(m.disk ?? 0)}%`
        }`
      : null,
  ]
    .filter(Boolean)
    .join(". ");

  return (
    <article aria-label={`${n.id}. ${summary}`} className={`flex flex-col gap-3 rounded-[18px] bg-surface p-4 ${p?.status === "idle" ? "opacity-70" : ""}`} data-testid="node">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="font-semibold">{n.id}</h3>
        {n.presence?.address && <span className="text-[11px] tabular-nums text-muted">{n.presence.address}</span>}
      </div>
      {p && (
        <p className="text-[13px]">
          <span className={statusText[p.status]}>
            {SHAPE[p.status]} {p.text}
          </span>
          {n.presence?.os && <span className="text-muted"> · {n.presence.os}</span>}
        </p>
      )}
      {m ? (
        <div className="flex flex-wrap justify-between gap-x-1 gap-y-2">
          <Meter label="CPU" pct={m.cpu} text={m.cpu === null ? "—" : `${Math.round(m.cpu)}%`} />
          <Meter
            label="RAM"
            pct={m.memory}
            text={m.memory === null ? "—" : `${Math.round(m.memory)}%`}
            sub={m.memory !== null && m.memoryTotalBytes ? gb((m.memory / 100) * m.memoryTotalBytes) : undefined}
          />
          {m.disks?.length ? (
            m.disks.map((d) => (
              <Meter key={d.mount} label={diskName(d.mount, m.disks!.length)} pct={d.pct} text={`${Math.round(d.pct)}%`} />
            ))
          ) : (
            <Meter label="Disk" pct={m.disk} text={m.disk === null ? "—" : `${Math.round(m.disk)}%`} />
          )}
          {m.tempC !== null && <Meter label="Temp" pct={Math.min(100, (m.tempC / 95) * 100)} text={`${Math.round(m.tempC)}°`} />}
        </div>
      ) : (
        <p className="text-xs text-muted">No metrics: node-exporter isn&apos;t reporting for this machine.</p>
      )}
      {n.services > 0 && (
        <p className="text-xs text-muted">
          {n.services} {n.services === 1 ? "service" : "services"}
          {n.failing > 0 && <span className="text-st-failed"> · ■ {n.failing} failing</span>}
        </p>
      )}
    </article>
  );
}

export function NodeTiles({ data }: { data: NodesPayload }) {
  if (!data.nodes.length) return null;
  const notes = [
    data.sources.tailscale === "off" && !data.sample && "Online state needs a Tailscale API client (TS_API_CLIENT_ID).",
    data.sources.tailscale === "error" && "Tailscale didn't answer, so online state is missing.",
    data.sources.prometheus === "off" && !data.sample && "Metrics need a prometheus: address in hub.yaml.",
    data.sources.prometheus === "error" && "Prometheus didn't answer, so metrics are missing.",
    ...data.unmatchedExporters.map(
      (e) =>
        `Prometheus has a node-exporter at ${e.instance}${e.hostname ? ` (hostname ${e.hostname})` : ""} that matches no node. Set instance: "${e.instance}" on its node in hub.yaml.`,
    ),
  ].filter(Boolean) as string[];

  return (
    <section aria-labelledby="nodes" className="flex flex-col gap-2">
      <h2 id="nodes" className="px-1 text-[20px] font-semibold tracking-tight">
        Nodes
      </h2>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {data.nodes.map((n) => (
          <Tile key={n.id} n={n} tailscaleOn={data.sources.tailscale !== "off" || data.sample} />
        ))}
      </div>
      {notes.map((t) => (
        <p key={t} className="text-xs text-st-slow">
          ▲ {t}
        </p>
      ))}
    </section>
  );
}

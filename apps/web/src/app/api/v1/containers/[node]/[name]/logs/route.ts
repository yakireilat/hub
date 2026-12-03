import { guarded } from "@/lib/api";
import { containerLogs } from "@/lib/hub";

export const dynamic = "force-dynamic";

export const GET = guarded(async (_req: Request, { params }: { params: Promise<{ node: string; name: string }> }) => {
  const { node, name } = await params;
  try {
    const text = await containerLogs(node, name);
    return text === null
      ? Response.json({ error: `No Docker proxy for ${node}` }, { status: 404 })
      : new Response(text, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 });
  }
});

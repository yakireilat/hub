import { guarded } from "@/lib/api";
import { imageUpdate } from "@/lib/hub";

/** diun's webhook (hub stack, inside the mesh network): a new image version, kept for the hub's daily updates email. */
export const POST = guarded(async (req: Request) => {
  const result = imageUpdate((await req.json().catch(() => ({}))) as Record<string, unknown>);
  return Response.json(result, { status: result.ok ? 200 : 422 });
});

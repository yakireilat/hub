import { guarded } from "@/lib/api";
import { startUpdate } from "@/lib/hub";

/** Reviews and, when nothing blocks it, starts updating one image: { image }. Answers before it finishes. */
export const POST = guarded(async (req: Request) => {
  const { image } = (await req.json().catch(() => ({}))) as { image?: unknown };
  const result = await startUpdate(image);
  return Response.json(result, { status: result.ok ? 202 : 422 });
});

import { guarded } from "@/lib/api";
import { reviewUpdate } from "@/lib/hub";

/** What updating one image would do and what stands in the way: { image }. */
export const POST = guarded(async (req: Request) => {
  const { image } = (await req.json().catch(() => ({}))) as { image?: unknown };
  if (typeof image !== "string") return Response.json({ ok: false, message: "Send the image." }, { status: 422 });
  return Response.json(await reviewUpdate(image));
});

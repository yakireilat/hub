import { guarded } from "@/lib/api";
import { hubDb } from "@/lib/hub";
import { capture } from "@/lib/notes";

export const POST = guarded(async (req: Request) => {
  const body = (await req.json().catch(() => ({}))) as { text?: unknown };
  const result = capture(hubDb(), typeof body.text === "string" ? body.text : "");
  return Response.json(result, { status: result.ok ? 200 : 422 });
});

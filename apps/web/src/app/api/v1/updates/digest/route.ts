import { guarded } from "@/lib/api";
import { updatesDigest } from "@/lib/hub";

/** Sends the weekly updates email now, marked as a test; the schedule and the list stay as they are. */
export const POST = guarded(async () => {
  const result = await updatesDigest({ test: true });
  return Response.json(result, { status: result.ok ? 200 : 502 });
});

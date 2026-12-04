import { guarded } from "@/lib/api";
import { checkUpdates, updatesPayload } from "@/lib/hub";

/** Starts a registry check (a minute or so) and answers at once with checking: true; GET shows when it's done. */
export const POST = guarded(async () => {
  void checkUpdates().catch((e) => console.error("update check failed", e));
  return Response.json(await updatesPayload());
});

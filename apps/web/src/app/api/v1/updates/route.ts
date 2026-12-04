import { guarded } from "@/lib/api";
import { updatesPayload } from "@/lib/hub";

export const dynamic = "force-dynamic";

/** Every pinned image on the nodes, what the last registry check found, and how each is watched. */
export const GET = guarded(async () => Response.json(await updatesPayload()));

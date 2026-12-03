import { guarded } from "@/lib/api";
import { containersPayload } from "@/lib/hub";

export const dynamic = "force-dynamic";

export const GET = guarded(async () => Response.json(await containersPayload()));

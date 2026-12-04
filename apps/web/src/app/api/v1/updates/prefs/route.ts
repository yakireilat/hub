import { guarded } from "@/lib/api";
import { setUpdatePrefs } from "@/lib/hub";

/** How one repository is watched: { repo, monitor?, track?, skip? }. */
export const PATCH = guarded(async (req: Request) => {
  const result = setUpdatePrefs((await req.json().catch(() => ({}))) as Record<string, unknown>);
  return Response.json(result, { status: result.ok ? 200 : 422 });
});

import { guarded } from "@/lib/api";
import { restartContainer } from "@/lib/hub";

export const POST = guarded(async (_req: Request, { params }: { params: Promise<{ node: string; name: string }> }) => {
  const { node, name } = await params;
  const result = await restartContainer(node, name);
  return Response.json(result, { status: result.ok ? 200 : 502 });
});

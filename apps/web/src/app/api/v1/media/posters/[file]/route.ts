import { POSTER_FILE } from "@hub/adapter-seerr";
import { guarded } from "@/lib/api";

/** Posters come through the hub, so a phone or laptop never tells TMDB what is being looked at. */
export const GET = guarded(async (_req: Request, { params }: { params: Promise<{ file: string }> }) => {
  const { file } = await params;
  if (!POSTER_FILE.test(file)) return new Response(null, { status: 404 });
  const res = await fetch(`https://image.tmdb.org/t/p/w185/${file}`, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
  const type = res?.headers.get("content-type") ?? "";
  if (!res?.ok || !/^image\/(jpeg|png|webp)$/.test(type)) return new Response(null, { status: 404 });
  return new Response(res.body, {
    headers: { "content-type": type, "cache-control": "private, max-age=2592000, immutable", "x-content-type-options": "nosniff" },
  });
});

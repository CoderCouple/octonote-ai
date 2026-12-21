import { redirect } from "next/navigation";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** Old URLs (/workspace/studio/…): Studio is now called Interactivity. Same path and query under the new name. */
export default async function StudioPathRedirect({ params, searchParams }: { params: Promise<{ path: string[] }>; searchParams: SearchParams }) {
  const { path } = await params;
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(await searchParams)) for (const one of [v ?? []].flat()) qs.append(k, one);
  const s = qs.toString();
  redirect(`/workspace/interactivity/${path.map(encodeURIComponent).join("/")}${s ? `?${s}` : ""}`);
}

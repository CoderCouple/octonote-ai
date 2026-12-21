import { redirect } from "next/navigation";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** Old URL: Studio is now called Interactivity. Keeps any query string. */
export default async function StudioRedirect({ searchParams }: { searchParams: SearchParams }) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(await searchParams)) for (const one of [v ?? []].flat()) qs.append(k, one);
  const s = qs.toString();
  redirect(`/workspace/interactivity${s ? `?${s}` : ""}`);
}

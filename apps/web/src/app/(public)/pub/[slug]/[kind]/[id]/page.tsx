import { PublicBadge } from "@/components/made-with-badge";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  PublicPage,
  publicKindFromUrl,
  type ProjectContext,
  type PublicView,
} from "@/features/public";
import {
  fetchPublishedChild,
  fetchPublishedRoot,
} from "@/features/public/lib/fetch-public";
import { JsonLd } from "@/components/json-ld";
import { articleJsonLd, describe } from "../../../_lib/describe";

type Params = { params: Promise<{ slug: string; kind: string; id: string }> };

async function pathOf({ params }: Params) {
  const { slug, kind, id } = await params;
  // Old links (…/project/prj_…, …/notebook/ntb_…) canonicalise to the new words.
  return `/pub/${slug}/${publicKindFromUrl(kind, id) ?? kind}/${id}`;
}

async function load({ params }: Params, countView = false) {
  const { slug, kind, id } = await params;
  const k = publicKindFromUrl(kind, id);
  if (!k) return null;
  return fetchPublishedChild(slug, k, id, { countView });
}

export async function generateMetadata(props: Params): Promise<Metadata> {
  const view = await load(props, true);
  if (!view) return { title: "Not found · Octonote AI" };
  return describe(view, await pathOf(props));
}

export default async function PublishedChildPage(props: Params) {
  // Together: the project for the rail needn't wait for the item.
  const { slug } = await props.params;
  const [view, root] = await Promise.all([load(props, true), fetchPublishedRoot(slug)]);
  if (!view) notFound();
  return (
    <>
      <JsonLd data={articleJsonLd(view, await pathOf(props))} />
      <PublicPage view={view} project={projectFor(view, root)} />
      <PublicBadge show={view.badge} />
    </>
  );
}

/**
 * Opened from inside a published project: load the project too, for the
 * left rail (desktop) and the project sheet (phones).
 */
function projectFor(view: PublicView, root: PublicView | null): ProjectContext | null {
  if (view.root.kind !== "project") return null;
  if (!root || root.resource.kind !== "project") return null;
  return {
    slug: view.root.slug,
    name: root.resource.name,
    items: root.resource.items.map(({ kind, id, title, folderId }) => ({
      kind,
      id,
      title,
      folderId: folderId ?? null,
    })),
    // Names and order only, from the published project itself (no extra fetch).
    folders: (root.resource.folders ?? []).map(({ id, parentId, name, position }) => ({
      id,
      parentId,
      name,
      position,
    })),
    current: { kind: view.resource.kind, id: view.resource.id },
  };
}

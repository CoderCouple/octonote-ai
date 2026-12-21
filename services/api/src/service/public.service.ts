/**
 * Anonymous read access to published content (/pub/<slug>).
 *
 * A published project or stack exposes its contents too, but only items
 * actually inside it: getChild verifies the requested item's ancestor chain
 * reaches the published root. Responses carry content plus a byline (the
 * author's display name and avatar, like any blog) — never emails, user ids
 * or workspace details.
 */
import { Injectable } from "@nestjs/common";
import { firstImageUrl, previewFromMarkdown, readingMinutes } from "@octonote/shared";
import { NotFound } from "../common/error/error-factory";
import { PlanLimitsService } from "../common/plan-limits.service";
import { CanvasesRepository } from "../db/repository/canvases.repository";
import { DecksRepository } from "../db/repository/decks.repository";
import { FoldersRepository } from "../db/repository/folders.repository";
import { ProjectsRepository } from "../db/repository/projects.repository";
import { PagesRepository } from "../db/repository/pages.repository";
import { StacksRepository } from "../db/repository/stacks.repository";
import { SharingRepository, type ShareableRow } from "../db/repository/sharing.repository";
import { UsersRepository } from "../db/repository/users.repository";
import type { ResourceKind } from "../model/sharing.model";
import { toOctodrawDocument } from "@octonote/content/server";
import { emailLocalPart } from "./me.service";

export interface PublicNote {
  kind: "page";
  id: string;
  title: string;
  document: unknown;
  contentMd: string;
  updatedAt: string;
}

export interface PublicCanvas {
  kind: "canvas";
  id: string;
  title: string;
  document: unknown;
  thumbnailUrl: string | null;
  updatedAt: string;
}

export interface PublicStack {
  kind: "stack";
  id: string;
  name: string;
  description: string | null;
  defaultView: string | null;
  note: PublicNote | null;
  canvas: PublicCanvas | null;
  updatedAt: string;
}

export interface PublicDeck {
  kind: "deck";
  id: string;
  title: string;
  /** A @octonote/slides deck. */
  document: unknown;
  updatedAt: string;
}

export interface PublicProject {
  kind: "project";
  id: string;
  name: string;
  /** Its folders, flat (parent, then position). Names and order only: a folder has no page of its own. */
  folders: PublicFolder[];
  items: PublicProjectItem[];
  updatedAt: string;
}

/** A folder of a published project, as its reader sees it. */
export interface PublicFolder {
  id: string;
  parentId: string | null;
  name: string;
  position: number;
}

/** What a project's grid card / list row shows for each item. */
export interface PublicProjectItem {
  kind: ResourceKind;
  id: string;
  title: string;
  /** The project folder it sits in; null at the top level. */
  folderId: string | null;
  updatedAt: string;
  /** Canvas thumbnail (a stack's comes from its canvas, else its note's first image); a note's first image; or null. */
  thumbnailUrl: string | null;
  /** The opening of the note (a stack's own note), plain text. */
  excerpt: string | null;
  /** Reading time of the note; null for canvases. */
  minutes: number | null;
  /** How many slides a deck has; absent for other kinds. */
  slideCount?: number;
}

export type PublicResource = PublicNote | PublicCanvas | PublicStack | PublicProject | PublicDeck;

export interface PublicByline {
  /** Who made the item: display name and avatar only. */
  author: { name: string | null; avatarUrl: string | null } | null;
  /** When the published root went public. */
  publishedAt: string | null;
}

export interface PublicView {
  /** The published entry point (what the slug points at). */
  root: { kind: ResourceKind; id: string; title: string; slug: string };
  resource: PublicResource;
  byline: PublicByline;
  /** Whether the page, its embeds and downloads carry the "Octonote AI" badge (off only for Pro workspaces that hid it). */
  badge: boolean;
}

@Injectable()
export class PublicService {
  constructor(
    private readonly sharingRepo: SharingRepository,
    private readonly pagesRepo: PagesRepository,
    private readonly canvasesRepo: CanvasesRepository,
    private readonly stacksRepo: StacksRepository,
    private readonly projectsRepo: ProjectsRepository,
    private readonly usersRepo: UsersRepository,
    private readonly decksRepo: DecksRepository,
    private readonly planLimits: PlanLimitsService,
    private readonly foldersRepo: FoldersRepository,
  ) {}

  async getBySlug(slug: string): Promise<PublicView> {
    const root = await this.publishedRoot(slug);
    return {
      root: rootRef(root, slug),
      resource: await this.render(root.kind, root.id),
      byline: await this.byline(root.kind, root.id, root),
      badge: await this.planLimits.showsBadge(root.workspaceId),
    };
  }

  /**
   * An item is readable under a published root if it's inside that root, or
   * if it's public in its own right (it or an ancestor is published) — e.g.
   * a canvas linked from a published note. Anything else is 404.
   */
  async getChild(slug: string, kind: ResourceKind, id: string): Promise<PublicView> {
    const root = await this.assertReadable(slug, kind, id);
    return {
      root: rootRef(root, slug),
      resource: await this.render(kind, id),
      byline: await this.byline(kind, id, root),
      badge: await this.badgeFor(kind, id, root),
    };
  }

  /**
   * Throws 404 unless `kind/id` can be read under the published `slug` (it is
   * the root, inside it, or public in its own right). Returns the root.
   */
  async assertReadable(slug: string, kind: ResourceKind, id: string): Promise<ShareableRow> {
    const root = await this.publishedRoot(slug);
    if (root.kind === kind && root.id === id) return root;
    const target = { kind, id };
    if (!(await this.isWithin(target, root)) && !(await this.isPublished(target))) {
      throw NotFound("Not found.");
    }
    return root;
  }

  /** The item's own workspace decides: one linked in from elsewhere can belong to another. */
  private async badgeFor(kind: ResourceKind, id: string, root: ShareableRow): Promise<boolean> {
    const row = root.kind === kind && root.id === id ? root : await this.sharingRepo.findResource(kind, id);
    return this.planLimits.showsBadge(row?.workspaceId ?? root.workspaceId);
  }

  private async byline(kind: ResourceKind, id: string, root: ShareableRow): Promise<PublicByline> {
    const repo = {
      page: this.pagesRepo,
      canvas: this.canvasesRepo,
      stack: this.stacksRepo,
      project: this.projectsRepo,
      deck: this.decksRepo,
    }[kind] as { findById: (id: string) => Promise<{ createdByUserId: string } | null> };
    const row = await repo.findById(id);
    const user = row ? await this.usersRepo.findById(row.createdByUserId) : null;
    // Never publish an email-derived placeholder name ("sam.lee" from
    // sam.lee@…): show no name until the author sets one in Settings.
    const named = user && user.name !== emailLocalPart(user.email) ? user.name : null;
    return {
      author: user ? { name: named, avatarUrl: user.avatarUrl } : null,
      publishedAt: root.publishedAt?.toISOString() ?? null,
    };
  }

  private async isPublished(target: { kind: ResourceKind; id: string }): Promise<boolean> {
    let cursor: { kind: ResourceKind; id: string } | null = target;
    while (cursor) {
      const row = await this.sharingRepo.findResource(cursor.kind, cursor.id);
      if (!row) return false;
      if (row.publishedAt) return true;
      cursor = row.parent;
    }
    return false;
  }

  private async publishedRoot(slug: string): Promise<ShareableRow> {
    const root = await this.sharingRepo.findByPublicSlug(slug);
    if (!root || !root.publishedAt) throw NotFound("Not found.");
    return root;
  }

  private async isWithin(
    target: { kind: ResourceKind; id: string },
    root: ShareableRow,
  ): Promise<boolean> {
    let cursor: { kind: ResourceKind; id: string } | null = target;
    while (cursor) {
      if (cursor.kind === root.kind && cursor.id === root.id) return true;
      const row = await this.sharingRepo.findResource(cursor.kind, cursor.id);
      if (!row) return false;
      cursor = row.parent;
    }
    return false;
  }

  private async render(kind: ResourceKind, id: string): Promise<PublicResource> {
    switch (kind) {
      case "page":
        return this.renderNote(id);
      case "canvas":
        return this.renderCanvas(id);
      case "stack":
        return this.renderStack(id);
      case "project":
        return this.renderProject(id);
      case "deck":
        return this.renderDeck(id);
    }
  }

  private async renderNote(id: string): Promise<PublicNote> {
    const row = await this.pagesRepo.findById(id);
    if (!row || row.deletedAt) throw NotFound("Not found.");
    return {
      kind: "page",
      id: row.id,
      title: row.title,
      document: row.document,
      contentMd: row.contentMd,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private async renderCanvas(id: string): Promise<PublicCanvas> {
    const row = await this.canvasesRepo.findById(id);
    if (!row || row.deletedAt) throw NotFound("Not found.");
    return {
      kind: "canvas",
      id: row.id,
      title: row.title,
      document: toOctodrawDocument(row.document),
      thumbnailUrl: row.thumbnailUrl,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private async renderStack(id: string): Promise<PublicStack> {
    const row = await this.stacksRepo.findById(id);
    if (!row || row.archivedAt) throw NotFound("Not found.");
    const [page, canvas] = await Promise.all([
      this.pagesRepo.findActiveByStack(id),
      this.canvasesRepo.findActiveByStack(id),
    ]);
    const settings = (row.settings ?? {}) as { defaultView?: string };
    return {
      kind: "stack",
      id: row.id,
      name: row.name,
      description: row.description,
      defaultView: settings.defaultView ?? null,
      note: page ? await this.renderNote(page.id) : null,
      canvas: canvas ? await this.renderCanvas(canvas.id) : null,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private async renderDeck(id: string): Promise<PublicDeck> {
    const row = await this.decksRepo.findActiveById(id);
    if (!row) throw NotFound("Not found.");
    return { kind: "deck", id: row.id, title: row.title, document: withoutNotes(row.document), updatedAt: row.updatedAt.toISOString() };
  }

  private async renderProject(id: string): Promise<PublicProject> {
    const row = await this.projectsRepo.findById(id);
    if (!row) throw NotFound("Not found.");
    // Always by project: what's listed is what's inside this (published) project.
    const [notes, canvases, stacks, decks, folders] = await Promise.all([
      this.pagesRepo.listByProject(id),
      this.canvasesRepo.listByProject(id),
      this.stacksRepo.listByProject(id),
      this.decksRepo.listByProject(id),
      this.foldersRepo.listByProject(id),
    ]);
    // A stack's card reads its own note (excerpt, reading time).
    const noteByStack = await this.pagesRepo.findActiveByStacks(stacks.map((p) => p.id));
    const noteMeta = (md: string, title: string) => ({
      excerpt: previewFromMarkdown(md, title, 220) || null,
      minutes: readingMinutes(md),
    });
    return {
      kind: "project",
      id: row.id,
      name: row.name,
      folders: folders.map((f) => ({ id: f.id, parentId: f.parentId, name: f.name, position: f.position })),
      items: [
        ...notes.map((n) => ({
          kind: "page" as const,
          id: n.id,
          title: n.title,
          folderId: n.folderId,
          updatedAt: n.updatedAt.toISOString(),
          // The note's first image, if it has one.
          thumbnailUrl: firstImageUrl(n.contentMd),
          ...noteMeta(n.contentMd, n.title),
        })),
        ...canvases.map((c) => ({
          kind: "canvas" as const,
          id: c.id,
          title: c.title,
          folderId: c.folderId,
          updatedAt: c.updatedAt.toISOString(),
          thumbnailUrl: c.thumbnailUrl,
          excerpt: null,
          minutes: null,
        })),
        ...stacks.map((p) => {
          const note = noteByStack.get(p.id);
          return {
            kind: "stack" as const,
            id: p.id,
            title: p.name,
            folderId: p.folderId,
            updatedAt: p.updatedAt.toISOString(),
            // Its canvas's picture, else the first image in its note.
            thumbnailUrl: p.thumbnailUrl ?? (note ? firstImageUrl(note.contentMd) : null),
            ...(note
              ? noteMeta(note.contentMd, note.title)
              : { excerpt: p.description, minutes: null }),
          };
        }),
        ...decks.map((d) => ({
          kind: "deck" as const,
          id: d.id,
          title: d.title,
          folderId: d.folderId,
          updatedAt: d.updatedAt.toISOString(),
          thumbnailUrl: null,
          excerpt: null,
          minutes: null,
          slideCount: d.slideCount,
        })),
      ],
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}

/** Presenter notes are the speaker's own: a published deck never carries them. */
function withoutNotes(document: unknown): unknown {
  if (!document || typeof document !== "object" || !Array.isArray((document as { slides?: unknown }).slides)) return document;
  const deck = document as { slides: Record<string, unknown>[] };
  return { ...deck, slides: deck.slides.map((s) => (s && typeof s === "object" ? { ...s, notes: "" } : s)) };
}

function rootRef(root: ShareableRow, slug: string) {
  return { kind: root.kind, id: root.id, title: root.title, slug };
}

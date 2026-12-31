/**
 * Decks. A deck lives in the workspace, optionally in a
 * project, and shares and publishes like any other item. Its document is
 * checked by @octonote/slides on every save: an invalid deck is refused with
 * the reason, a valid one is stored in its repaired, canonical form.
 */
import { Inject, Injectable, Optional } from "@nestjs/common";
import { markdownToNoteDocument } from "@octonote/content/server";
import { buildFolderTree, flattenFolderTree, kindOfId } from "@octonote/shared";
import type { DeckCreate, DeckFromSource, DeckUpdate } from "../api/v1/request/deck.request";
import { ChangeEventsService } from "../common/change-events.service";
import { RevisionSnapshotsService } from "../common/revision-snapshots.service";
import { BadRequest, NotFound, StaleRevision } from "../common/error/error-factory";
import { changedFields } from "./lib/changed-fields";
import { PermissionsService, type ResolvedAccess } from "../common/permissions.service";
import { CanvasesRepository } from "../db/repository/canvases.repository";
import { DecksRepository, type DeckSummaryRow } from "../db/repository/decks.repository";
import { FoldersRepository } from "../db/repository/folders.repository";
import { ProjectsRepository } from "../db/repository/projects.repository";
import { PagesRepository } from "../db/repository/pages.repository";
import { StacksRepository } from "../db/repository/stacks.repository";
import { toDeck, type Deck } from "../model/deck.model";
import { ComposeAiService } from "./compose-ai.service";
import { ProjectPlacement, projectChanged } from "./lib/project-placement";
import { WorkspacesService } from "./workspaces.service";

const MEMBER_ROLES = ["OWNER", "ADMIN", "MEMBER"] as const;

/** A stored deck's JSON may not exceed this (custom apps and quizzes make big blocks). */
export const DECK_MAX_BYTES = 8 * 1024 * 1024;

type Slides = typeof import("@octonote/slides/core");
// ESM package; the API is CommonJS, so it's loaded on first use (like the AI libraries).
let slides: Promise<Slides> | null = null;
const loadSlides = (): Promise<Slides> => (slides ??= import("@octonote/slides/core"));

@Injectable()
export class DecksService {
  constructor(
    private readonly decksRepo: DecksRepository,
    private readonly permissions: PermissionsService,
    private readonly placement: ProjectPlacement,
    private readonly workspacesService: WorkspacesService,
    private readonly changeEvents: ChangeEventsService,
    private readonly pagesRepo: PagesRepository,
    private readonly canvasesRepo: CanvasesRepository,
    private readonly stacksRepo: StacksRepository,
    private readonly projectsRepo: ProjectsRepository,
    private readonly foldersRepo: FoldersRepository,
    /** Checks quizzes, widgets and other blocks written as markdown; absent in some tests. */
    @Optional() private readonly interactive?: ComposeAiService,
    /** Version history; absent in some tests. */
    @Optional() @Inject(RevisionSnapshotsService) private readonly snapshots?: RevisionSnapshotsService,
  ) {}

  async list(workspaceId: string, actorUserId: string): Promise<DeckSummaryRow[]> {
    await this.workspacesService.requireRole(actorUserId, workspaceId, [...MEMBER_ROLES]);
    return this.decksRepo.listInWorkspace(workspaceId);
  }

  async getOne(id: string, actorUserId: string | null): Promise<{ deck: Deck; access: ResolvedAccess }> {
    const access = await this.permissions.require(actorUserId, { kind: "deck", id }, "view");
    const row = await this.decksRepo.findActiveById(id);
    if (!row) throw NotFound("Deck not found.");
    // Decks saved in the first format are read in the current one (they're stored that way on their next save).
    const deck = toDeck(row);
    return { deck: { ...deck, document: (await loadSlides()).toDeckDocument(deck.document) }, access };
  }

  async create(workspaceId: string, input: DeckCreate, actorUserId: string): Promise<Deck> {
    await this.workspacesService.requireRole(actorUserId, workspaceId, [...MEMBER_ROLES]);
    const place = await this.placement.placeNew(input, workspaceId, actorUserId);
    if (input.source) input = { ...input, source: sourceByIdPrefix(input.source) };
    if (input.source) {
      // Recording a source reveals nothing, but only something you can open may be one.
      const access = await this.permissions.require(actorUserId, { kind: input.source.kind, id: input.source.id }, "view");
      if (access.workspaceId !== workspaceId) throw BadRequest("The source belongs to a different workspace.");
    }
    if (input.document !== undefined && input.markdown !== undefined) throw BadRequest("Send either document or markdown, not both.");
    const document =
      input.markdown !== undefined
        ? await this.checked(await this.fromMarkdown(input.markdown))
        : input.document === undefined
          ? (await loadSlides()).emptyDeck(input.title)
          : await this.checked(input.document);
    const row = await this.decksRepo.insert({
      workspaceId,
      ...place,
      createdByUserId: actorUserId,
      title: input.title,
      document,
      source: input.source ?? null,
    });
    await this.changeEvents.record({
      workspaceId,
      userId: actorUserId,
      entityType: "deck",
      entityId: row.id,
      action: "deck.create",
      after: { title: row.title, projectId: row.projectId, folderId: row.folderId, source: row.source },
    });
    return toDeck(row);
  }

  async update(id: string, patch: DeckUpdate, actorUserId: string): Promise<Deck> {
    const access = await this.permissions.require(actorUserId, { kind: "deck", id }, "edit");
    const document = patch.document === undefined ? undefined : await this.checked(patch.document);
    const fields = {
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(document !== undefined ? { document } : {}),
      updatedAt: new Date(),
    };
    // Document saves are checked against the revision they were made on; renames aren't.
    const content = document !== undefined;
    const base = content ? patch.baseRevision : undefined;
    const updated = content ? await this.decksRepo.updateContent(id, fields, base) : await this.decksRepo.updateById(id, fields);
    if (!updated) {
      const now = base !== undefined ? await this.decksRepo.findActiveById(id) : null;
      if (now) throw StaleRevision("deck", now.revision);
      throw NotFound("Deck not found.");
    }
    if (content) await this.snapshots?.afterSave("deck", updated, actorUserId);
    await this.changeEvents.record({
      workspaceId: access.workspaceId,
      userId: actorUserId,
      entityType: "deck",
      entityId: id,
      action: "deck.update",
      patch: { fields: changedFields(patch) },
      revision: content ? updated.revision : null,
    });
    return toDeck(updated);
  }

  /** Into or out of a project (`manage`), or between the folders of its project (`edit`). */
  async moveToProject(id: string, projectId: string | null, actorUserId: string, folderId?: string | null): Promise<Deck> {
    const access = await this.permissions.require(actorUserId, { kind: "deck", id }, "edit");
    const existing = await this.decksRepo.findActiveById(id);
    if (!existing) throw NotFound("Deck not found.");
    if (projectChanged(existing, { projectId })) this.permissions.assert(access, "manage");
    const place = await this.placement.placeMove(existing, { projectId, folderId }, access.workspaceId, actorUserId);
    const updated = await this.decksRepo.updateById(id, { ...place, updatedAt: new Date() });
    if (!updated) throw NotFound("Deck not found.");
    await this.changeEvents.record({
      workspaceId: access.workspaceId,
      userId: actorUserId,
      entityType: "deck",
      entityId: id,
      action: "deck.move",
      before: { projectId: existing.projectId, folderId: existing.folderId },
      after: place,
    });
    return toDeck(updated);
  }

  async softDelete(id: string, actorUserId: string): Promise<Deck> {
    const access = await this.permissions.require(actorUserId, { kind: "deck", id }, "manage");
    const updated = await this.decksRepo.softDeleteById(id);
    if (!updated) throw NotFound("Deck not found.");
    await this.changeEvents.record({
      workspaceId: access.workspaceId,
      userId: actorUserId,
      entityType: "deck",
      entityId: id,
      action: "deck.delete",
      before: { title: updated.title },
    });
    return toDeck(updated);
  }

  /**
   * A deck made from a note, stack or project on the server (CLI, agents),
   * the same way the app's "Make deck" does. The source stays as it
   * is; the deck is a copy that remembers it.
   */
  async createFromSource(workspaceId: string, input: DeckFromSource, actorUserId: string): Promise<Deck> {
    const source = sourceByIdPrefix(input.source);
    const access = await this.permissions.require(actorUserId, { kind: source.kind, id: source.id }, "view");
    if (access.workspaceId !== workspaceId) throw BadRequest("The source belongs to a different workspace.");
    const slides = await loadSlides();
    const options = { split: source.split, textToNotes: input.textToNotes, onePerSlide: input.onePerSlide };
    // "Let AI design it": refuse early (before loading anything) when AI isn't available to this person.
    if (input.design === "ai") {
      if (!this.interactive) throw BadRequest("AI design isn't available here.");
      await this.interactive.assertReady(actorUserId);
    }
    type Item = import("@octonote/slides/core").DesignItem;
    const designItems: Item[] = [];
    const asNote = (n: { title: string; blocks: Record<string, unknown>[] }): Item => ({ kind: "note", title: n.title, blocks: n.blocks });
    const ofStack = (p: Awaited<ReturnType<DecksService["stack"]>>): Item[] => [
      ...(p.note ? [asNote({ ...p.note, title: p.title })] : []),
      ...(p.canvas ? [{ kind: "canvas" as const, title: p.canvas.title, canvas: p.canvas }] : []),
    ];
    let title: string;
    let projectId: string | null;
    // The source's folder, where the deck goes too unless it's put in another project.
    let folderId: string | null = null;
    let document: unknown;
    if (source.kind === "page") {
      const note = await this.note(source.id);
      title = note.title;
      projectId = note.projectId;
      folderId = note.folderId;
      document = slides.deckFromNote(note, options);
      designItems.push(asNote(note));
    } else if (source.kind === "stack") {
      const stack = await this.stack(source.id);
      title = stack.title;
      projectId = stack.projectId;
      folderId = stack.folderId;
      document = slides.deckFromStack(stack, options);
      designItems.push(...ofStack(stack));
    } else {
      const project = await this.projectsRepo.findById(source.id);
      if (!project) throw NotFound("Project not found.");
      const [notes, canvases, stacks, folders] = await Promise.all([
        this.pagesRepo.listByProject(source.id),
        this.canvasesRepo.listByProject(source.id),
        this.stacksRepo.listByProject(source.id),
        this.foldersRepo.listByProject(source.id),
      ]);
      // In the order the project shows them: the top level first, then each
      // folder in the tree (depth first); inside each, by name, the way people number things.
      const folderOrder = new Map(flattenFolderTree(buildFolderTree(folders)).map((n, i) => [n.folder.id, i + 1]));
      const rank = (folderId: string | null) => (folderId ? (folderOrder.get(folderId) ?? 0) : 0);
      const refs = [
        ...notes.map((n) => ({ kind: "page" as const, id: n.id, title: n.title, folderId: n.folderId })),
        ...canvases.map((c) => ({ kind: "canvas" as const, id: c.id, title: c.title, folderId: c.folderId })),
        ...stacks.map((p) => ({ kind: "stack" as const, id: p.id, title: p.name, folderId: p.folderId })),
      ].sort(
        (a, b) =>
          rank(a.folderId) - rank(b.folderId) ||
          a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: "base" }),
      );
      const items = await Promise.all(
        refs.map(async (ref) => {
          if (ref.kind === "page") return { kind: "page" as const, ...(await this.note(ref.id)) };
          if (ref.kind === "canvas") return { kind: "canvas" as const, ...(await this.canvas(ref.id)) };
          return { kind: "stack" as const, ...(await this.stack(ref.id)) };
        }),
      );
      title = project.name;
      projectId = project.id;
      document = slides.deckFromProject({ title: project.name, items }, options);
      for (const it of items) {
        if (it.kind === "page") designItems.push(asNote(it));
        else if (it.kind === "canvas") designItems.push({ kind: "canvas", title: it.title, canvas: it });
        else designItems.push(...ofStack(it));
      }
    }
    if (input.design === "ai") {
      const brief = slides.designBrief(input.title ?? title, designItems);
      const plan = await this.interactive!.designSlides(actorUserId, brief, slides.DESIGN_SCHEMA as unknown as Record<string, unknown>, slides.DESIGN_SYSTEM);
      document = slides.deckFromDesign(plan, brief);
    }
    return this.create(
      workspaceId,
      {
        title: (input.title ?? title).trim().slice(0, 120) || "Untitled deck",
        // A folder given on its own picks the project; otherwise the deck goes in
        // the source's project, and its folder while it stays in that project.
        projectId: input.folderId && !input.projectId ? undefined : (input.projectId ?? projectId ?? undefined),
        folderId: input.folderId ?? (!input.projectId || input.projectId === projectId ? folderId ?? undefined : undefined),
        document,
        source,
      },
      actorUserId,
    );
  }

  private async note(id: string) {
    const row = await this.pagesRepo.findById(id);
    if (!row || row.deletedAt) throw NotFound("Note not found.");
    const blocks = (row.document as { blocks?: unknown[] } | null)?.blocks;
    return { title: row.title, blocks: Array.isArray(blocks) ? (blocks as Record<string, unknown>[]) : [], projectId: row.projectId, folderId: row.folderId };
  }

  private async canvas(id: string) {
    const row = await this.canvasesRepo.findById(id);
    if (!row || row.deletedAt) throw NotFound("Canvas not found.");
    return { title: row.title, canvasId: row.id, slides: (await loadSlides()).canvasSlideRefs(row.document), document: row.document };
  }

  private async stack(id: string) {
    const row = await this.stacksRepo.findById(id);
    if (!row || row.archivedAt) throw NotFound("Stack not found.");
    const [page, canvas] = await Promise.all([this.pagesRepo.findActiveByStack(id), this.canvasesRepo.findActiveByStack(id)]);
    const note = page ? await this.note(page.id) : null;
    const pictured = canvas ? await this.canvas(canvas.id) : null;
    // An empty canvas adds nothing to the talk.
    const hasCanvas = pictured && pictured.slides.length > 0;
    return { title: row.name, projectId: row.projectId, folderId: row.folderId, note, canvas: hasCanvas ? { ...pictured, title: row.name } : null };
  }

  /** Slide markdown (--- between slides, ??? before notes) → a deck, its blocks checked like a note's. */
  private async fromMarkdown(markdown: string) {
    const { splitSlideMarkdown, deckFromSlides } = await loadSlides();
    const parts = splitSlideMarkdown(markdown);
    if (!parts.length) throw BadRequest("The markdown has no slides. Separate slides with a line of ---.");
    const slides = await Promise.all(parts.map(async (p) => ({ blocks: p.markdown ? (await markdownToNoteDocument(p.markdown)).blocks : [], notes: p.notes })));
    // A quiz, widget or app that doesn't validate is refused with the reason, as notes written as markdown are.
    await this.interactive?.assertValid({ blocks: slides.flatMap((s) => s.blocks) });
    return deckFromSlides(slides);
  }

  /** Refuses a deck that's too big or malformed (with the reasons); returns its canonical form. */
  private async checked(document: unknown) {
    const size = Buffer.byteLength(JSON.stringify(document ?? null));
    if (size > DECK_MAX_BYTES) throw BadRequest(`The deck is too large (${Math.round(size / 1024 / 1024)} MB; the limit is 8 MB).`);
    const { deckProblems, toDeckDocument } = await loadSlides();
    const problems = deckProblems(document);
    if (problems.length) throw BadRequest(`The deck can't be saved: ${problems.slice(0, 5).join(" ")}`);
    return toDeckDocument(document);
  }
}

/**
 * Callers from before 2026-12-20 send kind "project" for a stack (prj_ id) and
 * "notebook" for a project; the id's prefix says which it really is.
 */
function sourceByIdPrefix<S extends { kind: "page" | "stack" | "project"; id: string }>(source: S): S {
  const kind = kindOfId(source.id);
  return kind === "stack" || kind === "project" ? { ...source, kind } : source;
}

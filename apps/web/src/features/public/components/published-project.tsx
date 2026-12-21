"use client";

/**
 * A published project: the front page of a small publication. A header
 * (name, item count, author, votes, share), kind filters, and the items as
 * a grid of cards or a list of rows — the reader's choice, remembered in
 * their browser (grid on desktop, list on phones until they pick). Cards
 * show a canvas thumbnail (a stack's canvas) or a note's opening lines.
 *
 * Folders: one level at a time, folders first, with breadcrumbs. The open
 * folder is `?folder=fld_…` (view state only, from the project data the
 * page already has; an id that isn't one of this project's folders shows
 * the top level). Opening one is a history entry without a server round
 * trip, so it doesn't count another view.
 */
import {
  BookOpen,
  Check,
  ChevronRight,
  FileText,
  Folder,
  FolderKanban,
  LayoutGrid,
  Link2,
  List,
  Presentation,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import {
  openFolderId,
  projectLevel,
  type FolderSummary,
} from "../lib/project-outline";
import type {
  PublicByline,
  PublicKind,
  PublicProject,
  PublicProjectItem,
} from "../types";
import { MadeWithCta } from "./made-with-cta";
import { ReaderBar } from "./reader-bar";
import { VoteButtons, VotesProvider } from "./votes";

type View = "grid" | "list";
type KindFilter = "all" | "page" | "canvas" | "stack" | "deck";

const KIND_NAME: Record<PublicKind, string> = {
  page: "Note",
  canvas: "Canvas",
  stack: "Stack",
  project: "Project",
  deck: "Deck",
};
const KIND_ICON: Record<PublicKind, typeof FileText> = {
  page: FileText,
  canvas: LayoutGrid,
  stack: FolderKanban,
  project: BookOpen,
  deck: Presentation,
};
const FILTERS: [KindFilter, string][] = [
  ["all", "All"],
  ["page", "Notes"],
  ["canvas", "Canvases"],
  ["stack", "Stacks"],
  ["deck", "Decks"],
];
// Stored key kept from before the rename, so readers keep their choice.
const VIEW_KEY = "octonote:pub-notebook-view";

function useReaderView(): [View, (v: View) => void] {
  const [view, setView] = useState<View>("grid");
  useEffect(() => {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(VIEW_KEY);
    } catch {
      // Storage blocked: fall back to the screen-size default.
    }
    if (saved === "grid" || saved === "list") setView(saved);
    else if (window.matchMedia("(max-width: 767px)").matches) setView("list");
  }, []);
  return [
    view,
    (v) => {
      setView(v);
      try {
        localStorage.setItem(VIEW_KEY, v);
      } catch {
        // Not remembered; fine for this visit.
      }
    },
  ];
}

export function PublishedProject({
  project,
  slug,
  byline,
}: {
  project: PublicProject;
  slug: string;
  byline: PublicByline;
}) {
  const [view, setView] = useReaderView();
  const [picked, setFilter] = useState<KindFilter>("all");
  const folders = useMemo(() => project.folders ?? [], [project.folders]);
  const searchParams = useSearchParams();
  const current = openFolderId(folders, searchParams.get("folder"));
  const openFolder = useCallback(
    (id: string | null) => {
      window.history.pushState(null, "", folderHref(slug, id, searchParams));
      setFilter("all");
    },
    [slug, searchParams],
  );
  const level = useMemo(() => {
    const sorted = [...project.items].sort((a, b) =>
      a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: "base" }),
    );
    return projectLevel(sorted, folders, current);
  }, [project.items, folders, current]);
  const items = level.items;
  const counts = useMemo(() => {
    const c: Record<KindFilter, number> = {
      all: items.length,
      page: 0,
      canvas: 0,
      stack: 0,
      deck: 0,
    };
    for (const i of items) if (i.kind in c) c[i.kind as KindFilter] += 1;
    return c;
  }, [items]);
  // A kind this level has none of (e.g. after Back to another folder) shows everything.
  const filter: KindFilter = picked !== "all" && counts[picked] === 0 ? "all" : picked;
  const shown =
    filter === "all" ? items : items.filter((i) => i.kind === filter);
  const filters = FILTERS.filter(([k]) => k === "all" || counts[k] > 0);

  const author = byline.author;
  const published = new Date(
    byline.publishedAt ?? project.updatedAt,
  ).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  const updated = new Date(project.updatedAt).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
  const title = project.name || "Untitled project";

  return (
    <VotesProvider slug={slug} kind="project" id={project.id}>
      <div className="mx-auto w-full max-w-6xl px-5 pt-6 pb-28 md:px-10 md:pt-14 lg:pb-16">
        <header className="flex flex-col gap-2 md:gap-3.5">
          <p className="text-muted-foreground text-2xs font-semibold tracking-[0.14em] uppercase">
            Project · {project.items.length}{" "}
            {project.items.length === 1 ? "item" : "items"}
          </p>
          <h1 className="text-foreground-strong text-3xl leading-[1.08] font-extrabold tracking-tight md:text-5xl">
            {title}
          </h1>
          <div className="mt-1 flex flex-wrap items-center justify-between gap-3 md:mt-3 md:border-y md:py-3">
            <div className="flex items-center gap-2.5 md:gap-3">
              <AuthorAvatar author={author} />
              <span className="flex flex-col">
                {author?.name ? (
                  <span className="text-foreground-strong text-sm font-semibold md:text-[15px]">
                    {author.name}
                  </span>
                ) : null}
                <span className="text-muted-foreground text-xs md:text-sm">
                  Published {published}
                  {updated !== published ? ` · updated ${updated}` : null}
                </span>
              </span>
            </div>
            <div className="hidden items-center gap-2 md:flex">
              <VoteButtons />
              <CopyLink />
            </div>
          </div>
        </header>

        {current ? (
          <FolderHeading
            slug={slug}
            projectName={title}
            path={level.path}
            folderCount={level.folders.length}
            itemCount={items.length}
            onOpen={openFolder}
          />
        ) : null}

        <div className="mt-6 flex items-center justify-between gap-3 border-b pb-3 md:mt-8 md:border-0 md:pb-0">
          <div
            role="tablist"
            aria-label="Filter by kind"
            className="hide-scrollbar flex min-w-0 gap-1.5 overflow-x-auto"
          >
            {/* Only folders at this level: nothing to filter. */}
            {(items.length ? filters : []).map(([k, label]) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={filter === k}
                onClick={() => setFilter(k)}
                className={cn(
                  "flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm transition-colors",
                  filter === k
                    ? "bg-foreground-strong text-background border-transparent font-semibold"
                    : "text-foreground hover:bg-accent font-medium",
                )}
              >
                {label}
                <span
                  className={cn(
                    "tabular-nums",
                    filter === k ? "opacity-80" : "text-muted-foreground",
                  )}
                >
                  {counts[k]}
                </span>
              </button>
            ))}
          </div>
          <ViewToggle value={view} onChange={setView} />
        </div>

        {level.folders.length > 0 ? (
          view === "grid" ? (
            <ul className="mt-5 grid grid-cols-1 gap-x-5 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
              {level.folders.map((f) => (
                <li key={f.id}>
                  <FolderCard
                    folder={f}
                    href={folderHref(slug, f.id, searchParams)}
                    onOpen={openFolder}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <ul className="mt-2 flex flex-col md:mt-5 md:border-t">
              {level.folders.map((f) => (
                <li key={f.id}>
                  <FolderRow
                    folder={f}
                    href={folderHref(slug, f.id, searchParams)}
                    onOpen={openFolder}
                  />
                </li>
              ))}
            </ul>
          )
        ) : null}

        {shown.length === 0 ? (
          level.folders.length > 0 && items.length === 0 ? null : (
            <p className="text-muted-foreground mt-12 text-center text-sm">
              {current
                  ? "This folder is empty."
                  : "This project is empty."}
            </p>
          )
        ) : view === "grid" ? (
          <ul className="mt-5 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {shown.map((item) => (
              <li key={`${item.kind}:${item.id}`}>
                <ItemCard item={item} href={hrefFor(slug, item)} />
              </li>
            ))}
          </ul>
        ) : (
          <ul
            className={cn(
              "flex flex-col",
              level.folders.length > 0 ? "" : "mt-2 md:mt-5 md:border-t",
            )}
          >
            {shown.map((item) => (
              <li key={`${item.kind}:${item.id}`}>
                <ItemRow item={item} href={hrefFor(slug, item)} />
              </li>
            ))}
          </ul>
        )}

        <MadeWithCta slug={slug} className="mt-16" />
      </div>
      <ReaderBar sections={[]} title={title} />
    </VotesProvider>
  );
}

function hrefFor(slug: string, item: PublicProjectItem) {
  return `/pub/${slug}/${item.kind}/${item.id}`;
}

/** The project page at a folder (null: the top level), keeping any other query. */
function folderHref(
  slug: string,
  folderId: string | null,
  searchParams: URLSearchParams | { toString(): string },
) {
  const params = new URLSearchParams(searchParams.toString());
  if (folderId) params.set("folder", folderId);
  else params.delete("folder");
  const qs = params.toString();
  return `/pub/${slug}${qs ? `?${qs}` : ""}`;
}

/**
 * A real link (open in a new tab, crawlers), but a plain click opens the
 * folder in place: no server round trip, so no second view is counted.
 */
function FolderAnchor({
  href,
  folderId,
  onOpen,
  className,
  children,
  ...rest
}: {
  href: string;
  folderId: string | null;
  onOpen: (id: string | null) => void;
  className?: string;
  children: React.ReactNode;
} & Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, "href" | "onClick">) {
  return (
    <a
      {...rest}
      href={href}
      className={className}
      onClick={(e) => {
        if (e.defaultPrevented || e.button !== 0) return;
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        onOpen(folderId);
        window.scrollTo({ top: 0 });
      }}
    >
      {children}
    </a>
  );
}

function folderSummary(f: FolderSummary) {
  const parts = [
    f.folderCount
      ? `${f.folderCount} ${f.folderCount === 1 ? "folder" : "folders"}`
      : null,
    `${f.itemCount} ${f.itemCount === 1 ? "item" : "items"}`,
  ];
  return parts.filter(Boolean).join(" · ");
}

/** Project › Week 1 › Day 2, then the open folder's name and what's in it. */
function FolderHeading({
  slug,
  projectName,
  path,
  folderCount,
  itemCount,
  onOpen,
}: {
  slug: string;
  projectName: string;
  path: { id: string; name: string }[];
  folderCount: number;
  itemCount: number;
  onOpen: (id: string | null) => void;
}) {
  const here = path[path.length - 1];
  const crumbs = [{ id: null as string | null, name: projectName }, ...path.slice(0, -1)];
  return (
    <section aria-label="Folder" className="mt-8 flex flex-col gap-2 md:mt-12">
      <nav aria-label="Breadcrumb">
        <ol className="text-muted-foreground flex flex-wrap items-center gap-1 text-sm">
          {crumbs.map((c) => (
            <li key={c.id ?? "root"} className="flex min-w-0 items-center gap-1">
              <FolderAnchor
                href={`/pub/${slug}${c.id ? `?folder=${encodeURIComponent(c.id)}` : ""}`}
                folderId={c.id}
                onOpen={onOpen}
                className="hover:text-foreground-strong max-w-[40vw] truncate underline-offset-4 transition-colors hover:underline md:max-w-64"
              >
                {c.name}
              </FolderAnchor>
              <ChevronRight aria-hidden className="size-3.5 shrink-0 opacity-60" />
            </li>
          ))}
          <li aria-current="page" className="text-foreground-strong min-w-0 truncate font-medium">
            {here?.name}
          </li>
        </ol>
      </nav>
      <div className="flex items-center gap-3">
        <span className="bg-muted/60 grid size-10 shrink-0 place-items-center rounded-xl border md:size-11">
          <Folder className="text-foreground-strong size-5" />
        </span>
        <div className="min-w-0">
          <h2 className="text-foreground-strong truncate text-xl font-bold tracking-tight md:text-2xl">
            {here?.name}
          </h2>
          <p className="text-muted-foreground text-sm">
            {folderSummary({ id: "", name: "", folderCount, itemCount })}
          </p>
        </div>
      </div>
    </section>
  );
}

function FolderCard({
  folder,
  href,
  onOpen,
}: {
  folder: FolderSummary;
  href: string;
  onOpen: (id: string | null) => void;
}) {
  return (
    <FolderAnchor
      href={href}
      folderId={folder.id}
      onOpen={onOpen}
      className="group bg-card flex h-full items-center gap-3.5 rounded-2xl border px-4 py-3.5 transition-shadow hover:shadow-md"
    >
      <span className="bg-muted/60 grid size-11 shrink-0 place-items-center rounded-xl border">
        <Folder className="text-foreground-strong size-5" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-foreground-strong truncate text-[17px] leading-snug font-bold underline-offset-4 group-hover:underline">
          {folder.name}
        </span>
        <span className="text-muted-foreground text-sm">{folderSummary(folder)}</span>
      </span>
      <ChevronRight className="text-muted-foreground size-4 shrink-0 transition-transform group-hover:translate-x-0.5" />
    </FolderAnchor>
  );
}

function FolderRow({
  folder,
  href,
  onOpen,
}: {
  folder: FolderSummary;
  href: string;
  onOpen: (id: string | null) => void;
}) {
  return (
    <FolderAnchor
      href={href}
      folderId={folder.id}
      onOpen={onOpen}
      className="group hover:bg-accent/40 flex items-center gap-4 border-b py-3.5 transition-colors md:gap-5 md:px-2 md:py-4"
    >
      <span className="bg-muted/40 grid h-14 w-[72px] shrink-0 place-items-center rounded-lg border md:h-[76px] md:w-[120px]">
        <Folder className="text-foreground-strong size-5 md:size-6" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-foreground-strong truncate text-[15px] leading-snug font-bold underline-offset-4 group-hover:underline md:text-[17px]">
          {folder.name}
        </span>
        <span className="text-muted-foreground text-xs md:text-sm">
          Folder · {folderSummary(folder)}
        </span>
      </span>
      <ChevronRight className="text-muted-foreground size-4 shrink-0" />
    </FolderAnchor>
  );
}

function metaLine(item: PublicProjectItem) {
  const date = new Date(item.updatedAt).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
  if (item.slideCount !== undefined) return `${item.slideCount} ${item.slideCount === 1 ? "slide" : "slides"} · ${date}`;
  return item.minutes ? `${item.minutes} min read · ${date}` : date;
}

/** The card's picture: a canvas thumbnail, a note's opening, or the kind. */
function Picture({
  item,
  size,
}: {
  item: PublicProjectItem;
  size: "card" | "row";
}) {
  const Icon = KIND_ICON[item.kind];
  if (item.thumbnailUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={item.thumbnailUrl}
        alt=""
        loading="lazy"
        className="h-full w-full bg-white object-contain p-2"
      />
    );
  }
  if (item.excerpt) {
    return (
      <span
        className={cn(
          "bg-background text-muted-foreground block h-full overflow-hidden [mask-image:linear-gradient(to_bottom,black_55%,transparent)]",
          size === "card"
            ? "px-5 pt-4 text-sm leading-relaxed"
            : "px-2 pt-1.5 text-[7px] leading-snug",
        )}
      >
        {item.excerpt}
      </span>
    );
  }
  return (
    <span className="grid h-full place-items-center">
      <Icon
        className={cn(
          "text-muted-foreground/70",
          size === "card" ? "size-8" : "size-5",
        )}
      />
    </span>
  );
}

function ItemCard({ item, href }: { item: PublicProjectItem; href: string }) {
  return (
    <Link
      href={href}
      className="group bg-card flex h-full flex-col overflow-hidden rounded-2xl border transition-shadow hover:shadow-md"
    >
      <span className="bg-muted/40 block aspect-[16/10] overflow-hidden border-b">
        <Picture item={item} size="card" />
      </span>
      <span className="flex flex-1 flex-col gap-1.5 px-4 pt-3.5 pb-4">
        <span className="text-muted-foreground text-2xs font-semibold tracking-[0.08em] uppercase">
          {item.kind === "stack"
            ? "Stack · note + canvas"
            : KIND_NAME[item.kind]}
        </span>
        <span className="text-foreground-strong line-clamp-2 text-[17px] leading-snug font-bold underline-offset-4 group-hover:underline">
          {item.title || "Untitled"}
        </span>
        <span className="text-muted-foreground mt-auto pt-1 text-sm">
          {metaLine(item)}
        </span>
      </span>
    </Link>
  );
}

function ItemRow({ item, href }: { item: PublicProjectItem; href: string }) {
  return (
    <Link
      href={href}
      className="group hover:bg-accent/40 flex items-center gap-4 border-b py-3.5 transition-colors md:gap-5 md:px-2 md:py-4"
    >
      <span className="bg-muted/40 block h-14 w-[72px] shrink-0 overflow-hidden rounded-lg border md:h-[76px] md:w-[120px]">
        <Picture item={item} size="row" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-foreground-strong line-clamp-2 text-[15px] leading-snug font-bold underline-offset-4 group-hover:underline md:text-[17px]">
          {item.title || "Untitled"}
        </span>
        {item.excerpt ? (
          <span className="text-muted-foreground hidden truncate text-sm md:block">
            {item.excerpt}
          </span>
        ) : null}
        <span className="text-muted-foreground text-xs md:text-sm">
          {KIND_NAME[item.kind]} · {metaLine(item)}
        </span>
      </span>
    </Link>
  );
}

function ViewToggle({
  value,
  onChange,
}: {
  value: View;
  onChange: (v: View) => void;
}) {
  const options: [View, string, typeof List][] = [
    ["grid", "Grid view", LayoutGrid],
    ["list", "List view", List],
  ];
  return (
    <div
      role="radiogroup"
      aria-label="View"
      className="bg-muted flex h-9 shrink-0 items-center gap-0.5 rounded-lg p-[3px]"
    >
      {options.map(([v, label, Icon]) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={value === v}
          aria-label={label}
          title={label}
          onClick={() => onChange(v)}
          className={cn(
            "grid h-full w-8 place-items-center rounded-md transition-colors",
            value === v
              ? "bg-background text-foreground-strong shadow-sm"
              : "text-muted-foreground hover:text-foreground-strong",
          )}
        >
          <Icon className="size-4" />
        </button>
      ))}
    </div>
  );
}

function AuthorAvatar({ author }: { author: PublicByline["author"] }) {
  if (author?.avatarUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={author.avatarUrl}
        alt=""
        className="size-7 shrink-0 rounded-full object-cover md:size-10"
      />
    );
  }
  const initials = (author?.name ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
  return (
    <span
      aria-hidden
      className="bg-foreground-strong text-background grid size-7 shrink-0 place-items-center rounded-full text-2xs font-bold md:size-10 md:text-sm"
    >
      {initials || <BookOpen className="size-1/2" />}
    </span>
  );
}

function CopyLink() {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard.writeText(window.location.href).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
      className="hover:bg-accent flex h-9 items-center gap-1.5 rounded-lg border px-3 text-sm"
    >
      {copied ? <Check className="size-3.5" /> : <Link2 className="size-3.5" />}
      {copied ? "Copied" : "Copy link"}
    </button>
  );
}

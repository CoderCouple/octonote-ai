"use client";

import type { FolderLike } from "@octonote/shared";
import { Folder } from "lucide-react";
import { Fragment } from "react";
import { cn } from "@/lib/utils";
import { dropClasses, useFolderDroppable } from "./folder-dnd";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";

/**
 * Project › A › B. Every crumb but the last opens that level. With
 * `dropProjectId` (inside a FolderDnd), items and folders can be dropped on
 * those crumbs to move them up.
 */
export function FolderBreadcrumbs({
  projectName,
  path,
  onOpen,
  dropProjectId,
}: {
  projectName: string;
  /** The open folder and its ancestors, top level first (folderPath). */
  path: FolderLike[];
  /** null: the project's top level. */
  onOpen: (folderId: string | null) => void;
  dropProjectId?: string;
}) {
  const crumbs = [{ id: null as string | null, name: projectName || "Untitled project" }, ...path];
  return (
    <Breadcrumb>
      <BreadcrumbList className="text-sm">
        {crumbs.map((c, i) => {
          const last = i === crumbs.length - 1;
          return (
            <Fragment key={c.id ?? "root"}>
              {i > 0 ? <BreadcrumbSeparator /> : null}
              <BreadcrumbItem className="min-w-0">
                {last ? (
                  <BreadcrumbPage className="flex min-w-0 items-center gap-1.5 font-medium">
                    {i === 0 ? null : <Folder className="size-3.5 shrink-0" />}
                    <span className="max-w-48 truncate">{c.name}</span>
                  </BreadcrumbPage>
                ) : (
                  <Crumb id={c.id} name={c.name} onOpen={onOpen} dropProjectId={dropProjectId} />
                )}
              </BreadcrumbItem>
            </Fragment>
          );
        })}
      </BreadcrumbList>
    </Breadcrumb>
  );
}

function Crumb({
  id,
  name,
  onOpen,
  dropProjectId,
}: {
  id: string | null;
  name: string;
  onOpen: (folderId: string | null) => void;
  dropProjectId?: string;
}) {
  const drop = useFolderDroppable(
    `crumb:${id ?? "root"}`,
    { target: { projectId: dropProjectId ?? null, folderId: id }, label: name },
    !dropProjectId,
  );
  return (
    <button
      ref={drop.setNodeRef}
      type="button"
      onClick={() => onOpen(id)}
      className={cn(
        "hover:text-foreground-strong max-w-48 truncate rounded-md px-1 transition-colors -mx-1",
        dropClasses(drop.zone),
      )}
    >
      {name}
    </button>
  );
}

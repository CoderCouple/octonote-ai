"use client";

import type { FolderLike } from "@octonote/shared";
import { Folder } from "lucide-react";
import { Fragment } from "react";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";

/** Project › A › B. Every crumb but the last opens that level. */
export function FolderBreadcrumbs({
  projectName,
  path,
  onOpen,
}: {
  projectName: string;
  /** The open folder and its ancestors, top level first (folderPath). */
  path: FolderLike[];
  /** null: the project's top level. */
  onOpen: (folderId: string | null) => void;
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
                  <button
                    type="button"
                    onClick={() => onOpen(c.id)}
                    className="hover:text-foreground-strong max-w-48 truncate transition-colors"
                  >
                    {c.name}
                  </button>
                )}
              </BreadcrumbItem>
            </Fragment>
          );
        })}
      </BreadcrumbList>
    </Breadcrumb>
  );
}

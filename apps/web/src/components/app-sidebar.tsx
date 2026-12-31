"use client";

import {
  Columns2,
  FileText,
  Home,
  LayoutGrid,
  PanelsTopLeft,
  Presentation,
  Search,
  Settings,
  ShieldCheck,
  Users,
} from "lucide-react";
import * as React from "react";

import { NavFolders } from "@/components/nav-folders";
import { NavMain } from "@/components/nav-main";
import { NavUser } from "@/components/nav-user";
import { TeamSwitcher, type TeamSummary } from "@/components/team-switcher";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from "@/components/ui/sidebar";
import { useIdeMounted } from "@/features/ide/ide-store";
import { openCommandPalette, paletteShortcutLabel } from "@/features/command-palette";
import { cn } from "@/lib/utils";

type NavView = "type" | "folders";
const VIEW_KEY = "octonote:sidebar-view";

/** Type (Notes, Canvases…) or Project (each project with what's in it); each person's choice is remembered. */
function useNavView() {
  const [view, setView] = React.useState<NavView>("type");
  React.useEffect(() => {
    try {
      if (localStorage.getItem(VIEW_KEY) === "folders") setView("folders");
    } catch {
      // Storage blocked: stay on Type.
    }
  }, []);
  const choose = (next: NavView) => {
    setView(next);
    try {
      localStorage.setItem(VIEW_KEY, next);
    } catch {
      // Storage blocked: the choice lasts until reload.
    }
  };
  // The IDE uses the project tree as its file tree: switch to it there, without saving the choice.
  const ide = useIdeMounted();
  React.useEffect(() => {
    if (ide) setView("folders");
  }, [ide]);
  return [view, choose] as const;
}

function ViewToggle({ view, onChange }: { view: NavView; onChange: (v: NavView) => void }) {
  return (
    <div role="radiogroup" aria-label="Sidebar view" className="bg-muted mx-3 mb-2 grid grid-cols-2 rounded-md p-0.5 text-xs group-data-[collapsible=icon]:hidden">
      {(
        [
          ["type", "Type"],
          ["folders", "Project"],
        ] as const
      ).map(([value, label]) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={view === value}
          onClick={() => onChange(value)}
          className={cn(
            "rounded-[5px] py-1 font-medium transition-colors",
            view === value ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/** "Search ⌘K" at the top of the sidebar: opens the command palette. */
function SearchRow() {
  const [shortcut, setShortcut] = React.useState("⌘K");
  React.useEffect(() => setShortcut(paletteShortcutLabel()), []);
  return (
    <SidebarGroup className="px-3 pt-0 pb-2">
      <SidebarMenu>
        <SidebarMenuItem>
          <SidebarMenuButton
            onClick={openCommandPalette}
            tooltip={`Search (${shortcut})`}
            aria-keyshortcuts="Meta+K Control+K"
            className="text-muted-foreground hover:text-foreground-strong h-9 gap-3 rounded-md px-2.5 text-sm [&>svg]:size-[18px]"
          >
            <Search strokeWidth={1.8} />
            <span className="flex-1">Search</span>
            <kbd className="border-border rounded border px-1.5 py-px font-sans text-[11px] group-data-[collapsible=icon]:hidden">
              {shortcut}
            </kbd>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
    </SidebarGroup>
  );
}

interface AppSidebarProps extends React.ComponentProps<typeof Sidebar> {
  workspace: { id: string; name: string; slug: string };
  memberships: TeamSummary[];
  user: {
    id: string;
    name: string;
    email: string;
    avatarUrl: string | null;
    isAdmin?: boolean;
  };
}

/** The links that stay above the tree in the Project view. */
const FOLDER_VIEW_LINKS = new Set(["/workspace/home", "/workspace/shared"]);

export function AppSidebar({
  workspace,
  memberships,
  user,
  ...props
}: AppSidebarProps) {
  const [view, setView] = useNavView();
  const { state } = useSidebar();
  // Collapsed to icons, the tree has no room: show the type links.
  const folders = view === "folders" && state === "expanded";
  // Type view. Projects show in the Project view; the Projects, Interactivity and
  // Collections pages still work, they just have no menu entry.
  const navMain = [
    { title: "Home", url: "/workspace/home", icon: Home },
    { title: "Notes", url: "/workspace/notes", icon: FileText },
    { title: "Canvases", url: "/workspace/canvases", icon: LayoutGrid },
    { title: "Stacks", url: "/workspace/stacks", icon: Columns2 },
    { title: "Decks", url: "/workspace/decks", icon: Presentation },
    { title: "Shared", url: "/workspace/shared", icon: Users },
  ];

  return (
    <Sidebar collapsible="icon" {...props}>
      {/* Exactly 48px with a bottom border: lines up with the top bar's border. */}
      <SidebarHeader className="border-sidebar-border h-12 shrink-0 justify-center border-b px-3 py-0">
        <TeamSwitcher activeWorkspaceId={workspace.id} teams={memberships} />
      </SidebarHeader>
      <SidebarContent className="pt-2">
        <SearchRow />
        <ViewToggle view={view} onChange={setView} />
        {folders ? (
          <>
            <NavMain items={navMain.filter((i) => FOLDER_VIEW_LINKS.has(i.url))} />
            <NavFolders workspaceId={workspace.id} />
          </>
        ) : (
          <NavMain items={navMain} />
        )}
      </SidebarContent>
      <SidebarFooter className="gap-1 pb-3">
        <NavMain
          items={[
            // Opt-in: items as tabs, side by side.
            { title: "Open in IDE", url: "/ide", icon: PanelsTopLeft },
            { title: "Settings", url: "/workspace/settings", icon: Settings },
            // Octonote staff only (the admin API checks too).
            ...(user.isAdmin
              ? [
                  {
                    title: "Admin",
                    url: "/workspace/admin-open",
                    icon: ShieldCheck,
                  },
                ]
              : []),
          ]}
          className="p-0 px-1"
        />
        <NavUser
          workspace={workspace}
          user={{
            id: user.id,
            name: user.name,
            email: user.email,
            avatar: user.avatarUrl ?? "",
          }}
        />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

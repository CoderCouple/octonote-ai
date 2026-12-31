import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AppSidebar } from "@/components/app-sidebar";
import { CreateButton } from "@/components/create-dialog";
import { Separator } from "@/components/ui/separator";
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import {
  getActiveWorkspaceIdCookie,
  resolveActiveMembership,
} from "@/features/workspaces";
import { getMeApi } from "@/features/workspaces/api/workspaces-api";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { serverSupportToken } from "@/lib/support-session-server";
import { UpgradeNudge, WorkspaceBadgeSetting } from "@/features/billing";
import { FeedbackProvider } from "@/features/feedback";
import { AppAnalyticsGate } from "@/lib/product-analytics/app-analytics-gate";
import { ChatPanel, ChatProvider, ChatToggle } from "@/features/chat";
// By path, not the barrel: the barrel brings the IDE's editors along.
import { IdeTerminalButton } from "@/features/ide/terminal-button";
import { HideInIde, TopBarIdeActions, TopBarIdeShare, TopBarStart } from "@/features/ide/top-bar";
import { CommandPalette } from "@/features/command-palette";

/** App pages never belong in search results. */
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function WorkspaceLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const supabase = await createSupabaseServerClient();
  const { data: authData } = await supabase.auth.getClaims();
  const user = authData?.claims ?? null;
  const support = Boolean(await serverSupportToken());
  if (!user && !support) redirect("/login");

  const me = await getMeApi();
  const activeId = await getActiveWorkspaceIdCookie();
  const active = resolveActiveMembership(me.memberships, activeId);

  if (!active) {
    return (
      <main className="grid min-h-screen place-items-center p-8 text-sm text-muted-foreground">
        No workspace found. Sign out and back in to bootstrap one.
      </main>
    );
  }

  return (
    <FeedbackProvider
      email={me.user.email}
      userId={me.user.id}
      workspaceId={active.workspace.id}
      workspaceName={active.workspace.name}
    >
    <ChatProvider workspaceId={active.workspace.id}>
    <SidebarProvider>
      <AppSidebar
        workspace={active.workspace}
        memberships={me.memberships.map((m) => ({
          id: m.workspace.id,
          name: m.workspace.name,
          slug: m.workspace.slug,
          role: m.membership.role,
        }))}
        user={me.user}
      />
      <SidebarInset>
        {/* Slim top bar: sidebar toggle, where you are, Ask AI, Terminal (in the IDE only) and Create. Theme lives in the profile menu.
            In the IDE it is the only bar: tabs replace the breadcrumbs, the focused item's tools and Share join it, and Create moves to the tabs' "+". */}
        <header className="bg-background flex h-12 shrink-0 items-center gap-2 border-b px-3 md:px-4">
          <SidebarTrigger className="text-muted-foreground hover:text-foreground-strong size-8" />
          <Separator orientation="vertical" className="mr-1 !h-4" />
          <TopBarStart workspaceName={active.workspace.name} />
          <TopBarIdeActions />
          <ChatToggle />
          <IdeTerminalButton />
          <TopBarIdeShare />
          <HideInIde>
            <CreateButton workspaceId={active.workspace.id} />
          </HideInIde>
        </header>
        <div className="flex-1 overflow-auto">{children}</div>
        <UpgradeNudge workspaceId={active.workspace.id} />
        <WorkspaceBadgeSetting workspaceId={active.workspace.id} />
      </SidebarInset>
      {/* The AI chat sits beside the page, on every page (⌘J). */}
      <ChatPanel />
      {/* Outside the sidebar: on phones that's a sheet that unmounts when closed, and ⌘K must still work. */}
      <CommandPalette workspaceId={active.workspace.id} />
      <AppAnalyticsGate />
    </SidebarProvider>
    </ChatProvider>
    </FeedbackProvider>
  );
}

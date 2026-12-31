import "server-only";

import { getActiveWorkspaceIdCookie, resolveActiveMembership } from "@/features/workspaces";
import { getMeApi } from "@/features/workspaces/api/workspaces-api";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { serverSupportToken } from "@/lib/support-session-server";

import { CommandPalette } from "./command-palette";

/**
 * The ⌘K palette for layouts that also serve signed-out visitors (the item
 * routes in (focus), which open "anyone with the link" items). Signed in, it
 * searches the active workspace, picked the way the (workspace) layout picks
 * it; signed out, or when /me fails, there is no palette and the page is
 * unaffected. Render it inside <Suspense> so the page never waits on /me.
 */
export async function SignedInCommandPalette() {
  const supabase = await createSupabaseServerClient();
  const { data: authData } = await supabase.auth.getClaims();
  if (!authData?.claims && !(await serverSupportToken())) return null;
  try {
    const me = await getMeApi();
    const active = resolveActiveMembership(me.memberships, await getActiveWorkspaceIdCookie());
    return active ? <CommandPalette workspaceId={active.workspace.id} /> : null;
  } catch {
    return null;
  }
}

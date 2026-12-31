/**
 * Browser-side API client for interactive calls (autosave, share dialog,
 * thumbnail upload). Server components use `serverFetch` instead.
 */
import { createApiClient } from "@octonote/api-client";
import { env } from "@/env/client";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { readSupportToken } from "@/lib/support-session";

/** The token API calls carry: a support session's when staff view an account, else the person's own. */
export async function bearerToken(): Promise<string | null> {
  // Staff viewing someone's account (read-only) act as that person.
  const support = readSupportToken();
  if (support) return support;
  const {
    data: { session },
  } = await createSupabaseBrowserClient().auth.getSession();
  return session?.access_token ?? null;
}

/**
 * This tab's id for live updates: sent on every save and echoed back in live
 * events, so an editor can skip the changes it made itself.
 */
export const liveSession: string =
  typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : Math.random().toString(36).slice(2);

export const clientApi = createApiClient({
  baseUrl: env.NEXT_PUBLIC_API_URL,
  // Pages opened inside the mobile app's WebView count as mobile use.
  client: () => (navigator.userAgent.includes("OctonoteApp") ? "mobile" : "web"),
  getBearerToken: bearerToken,
  session: liveSession,
});

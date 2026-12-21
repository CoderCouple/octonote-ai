"use client";

/**
 * Mobile WebView handoff. The native app opens
 *   /embed/enter?to=/n/<id>#at=<access>&rt=<refresh>
 * Tokens travel in the URL fragment, which browsers never send to servers.
 * We set the Supabase session (writing the auth cookies), drop the fragment
 * from history, and replace ourselves with the target route.
 */
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { safeNext } from "@/lib/safe-next";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";

function EmbedEnter() {
  const router = useRouter();
  const params = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  // Run the handoff once. Stripping the fragment changes the URL, which can
  // re-run this effect — the second run then found no tokens and flashed
  // "Missing session" while the first was still signing in.
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    // The mobile app may still open the old /p/<id> and /nb/<id> addresses.
    const target = (safeNext(params.get("to")) ?? "/workspace")
      .replace(/^\/p\//, "/stack/")
      .replace(/^\/nb\//, "/project/");
    const hash = new URLSearchParams(window.location.hash.slice(1));
    const access_token = hash.get("at");
    const refresh_token = hash.get("rt");
    window.history.replaceState(
      null,
      "",
      window.location.pathname + window.location.search,
    );
    if (!access_token || !refresh_token) {
      // No tokens (e.g. the page re-mounted after the fragment was stripped):
      // if the handoff already signed us in, carry on to the target.
      void createSupabaseBrowserClient()
        .auth.getSession()
        .then(({ data }) =>
          data.session ? router.replace(target) : setError("Missing session."),
        );
      return;
    }
    void createSupabaseBrowserClient()
      .auth.setSession({ access_token, refresh_token })
      .then(({ error: err }) => {
        if (err) setError(err.message);
        else router.replace(target);
      });
  }, [params, router]);

  return (
    <main className="text-muted-foreground grid h-svh place-items-center text-sm">
      {error ? `Couldn't open: ${error}` : "Opening…"}
    </main>
  );
}

export default function EmbedEnterPage() {
  return (
    <Suspense fallback={null}>
      <EmbedEnter />
    </Suspense>
  );
}

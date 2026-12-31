import { describe, expect, it } from "vitest";
import {
  authHosts,
  bridgeAllowed,
  canOpenExternally,
  deepLinkFromArgv,
  deepLinkToAppUrl,
  desktopUserAgent,
  ideUrl,
  isAppUrl,
  isIdePath,
  navigationDecision,
  resolveWebUrl,
  systemBrowserSignIn,
} from "../src/main/url-policy";

const WEB = "https://octonote.ai";
const policy = { webOrigin: WEB, authHosts: authHosts(undefined) };

describe("resolveWebUrl", () => {
  it("defaults to octonote.ai", () => {
    expect(resolveWebUrl(undefined).origin).toBe(WEB);
    expect(resolveWebUrl("  ").origin).toBe(WEB);
  });

  it("keeps https and local http, reduced to the origin", () => {
    expect(resolveWebUrl("https://preview.octonote.ai/some/path").origin).toBe(
      "https://preview.octonote.ai",
    );
    expect(resolveWebUrl("http://localhost:3000").origin).toBe(
      "http://localhost:3000",
    );
    expect(resolveWebUrl("http://127.0.0.1:3000/ide").origin).toBe(
      "http://127.0.0.1:3000",
    );
  });

  it("refuses plain http elsewhere, other schemes, credentials and junk", () => {
    for (const bad of [
      "http://octonote.ai",
      "file:///etc/passwd",
      "javascript:alert(1)",
      "https://user:pw@octonote.ai",
      "not a url",
    ]) {
      expect(resolveWebUrl(bad).origin).toBe(WEB);
    }
  });

  it("opens the IDE", () => {
    expect(ideUrl(new URL(WEB))).toBe("https://octonote.ai/ide");
  });
});

describe("isAppUrl", () => {
  it("matches only the exact origin", () => {
    expect(isAppUrl("https://octonote.ai/ide?x=1", WEB)).toBe(true);
    expect(isAppUrl("https://octonote.ai:443/ide", WEB)).toBe(true);
    expect(isAppUrl("http://octonote.ai/ide", WEB)).toBe(false);
    expect(isAppUrl("https://octonote.ai.evil.com/ide", WEB)).toBe(false);
    expect(isAppUrl("https://evil.com/?https://octonote.ai", WEB)).toBe(false);
    expect(isAppUrl("https://api.octonote.ai/", WEB)).toBe(false);
    expect(isAppUrl("https://octonote.ai:8443/", WEB)).toBe(false);
    expect(isAppUrl("garbage", WEB)).toBe(false);
  });
});

describe("navigationDecision", () => {
  it("shows the web app", () => {
    expect(
      navigationDecision("https://octonote.ai/workspace/abc", policy),
    ).toBe("allow");
  });

  it("shows only our Supabase auth pages in the window (they never get the bridge)", () => {
    expect(
      navigationDecision("https://auth.octonote.ai/auth/v1/authorize", policy),
    ).toBe("allow");
    expect(
      navigationDecision(
        "https://xdjeshxjvrbgksgmurnh.supabase.co/auth/v1/verify",
        policy,
      ),
    ).toBe("allow");
    // Other Supabase projects, and Storage on ours, can serve anyone's HTML.
    expect(
      navigationDecision(
        "https://evil.supabase.co/storage/v1/object/public/b/login.html",
        policy,
      ),
    ).toBe("external");
    expect(
      navigationDecision("https://evil.supabase.co/auth/v1/authorize", policy),
    ).toBe("external");
    expect(
      navigationDecision(
        "https://xdjeshxjvrbgksgmurnh.supabase.co/storage/v1/object/public/b/x.html",
        policy,
      ),
    ).toBe("external");
    expect(
      navigationDecision(
        "https://auth.octonote.ai/storage/v1/object/x",
        policy,
      ),
    ).toBe("external");
    // Providers run in the system browser now.
    expect(
      navigationDecision(
        "https://accounts.google.com/o/oauth2/v2/auth",
        policy,
      ),
    ).toBe("external");
    expect(
      navigationDecision("https://appleid.apple.com/auth/authorize", policy),
    ).toBe("external");
    expect(
      navigationDecision("http://auth.octonote.ai/auth/v1/authorize", policy),
    ).toBe("external");
  });

  it("sends every other web link to the system browser", () => {
    expect(navigationDecision("https://github.com/octonote", policy)).toBe(
      "external",
    );
    expect(
      navigationDecision("https://checkout.stripe.com/c/pay", policy),
    ).toBe("external");
    expect(navigationDecision("http://example.com", policy)).toBe("external");
  });

  it("never opens other schemes", () => {
    for (const bad of [
      "file:///Applications",
      "javascript:alert(1)",
      "smb://server/share",
      "octonote://ide",
      "data:text/html,x",
    ]) {
      expect(navigationDecision(bad, policy)).toBe("deny");
      expect(canOpenExternally(bad)).toBe(false);
    }
  });

  it("lets local Supabase load only next to a local web app", () => {
    const local = {
      webOrigin: "http://localhost:3000",
      authHosts: authHosts(undefined),
    };
    expect(
      navigationDecision("http://127.0.0.1:54321/auth/v1/authorize", local),
    ).toBe("allow");
    expect(
      navigationDecision("http://127.0.0.1:54321/auth/v1/authorize", policy),
    ).toBe("external");
  });

  it("takes extra auth hosts from OCTONOTE_AUTH_HOSTS", () => {
    const p = {
      webOrigin: WEB,
      authHosts: authHosts(" staging.example.com , *.supabase.example"),
    };
    expect(
      navigationDecision("https://staging.example.com/auth/v1/authorize", p),
    ).toBe("allow");
    expect(
      navigationDecision("https://acme.supabase.example/auth/v1/verify", p),
    ).toBe("allow");
    // Wildcards need a real subdomain, and still only /auth/v1/.
    expect(
      navigationDecision("https://supabase.example/auth/v1/verify", p),
    ).toBe("external");
    expect(navigationDecision("https://staging.example.com/login", p)).toBe(
      "external",
    );
  });
});

describe("bridgeAllowed", () => {
  it("is only the IDE on the web origin", () => {
    expect(bridgeAllowed("https://octonote.ai/ide", WEB)).toBe(true);
    expect(bridgeAllowed("https://octonote.ai/ide/stk_1?x=1", WEB)).toBe(true);
    for (const bad of [
      "https://octonote.ai/pub/some-slug",
      "https://octonote.ai/s/std_1",
      "https://octonote.ai/f/fig_1",
      "https://octonote.ai/",
      "https://octonote.ai/ideas",
      "https://octonote.ai/workspace",
      "https://octonote.ai/pub/x?/ide",
      "https://evil.com/ide",
      "http://octonote.ai/ide",
      "https://auth.octonote.ai/ide",
    ]) {
      expect(bridgeAllowed(bad, WEB)).toBe(false);
    }
    expect(isIdePath("/ide")).toBe(true);
    expect(isIdePath("/ide/")).toBe(true);
    expect(isIdePath("/idea")).toBe(false);
  });
});

describe("systemBrowserSignIn", () => {
  const authorize = (redirect: string, provider = "google") =>
    `https://xdjeshxjvrbgksgmurnh.supabase.co/auth/v1/authorize?provider=${provider}&redirect_to=${encodeURIComponent(redirect)}&code_challenge=abc&code_challenge_method=s256`;

  it("sends social sign-in to the browser, coming back through the app's deep link", () => {
    const out = systemBrowserSignIn(
      authorize("https://octonote.ai/auth/callback?next=%2Fide%2Fstk_1"),
      policy,
    );
    expect(out).not.toBeNull();
    const url = new URL(out!);
    expect(url.host).toBe("xdjeshxjvrbgksgmurnh.supabase.co");
    expect(url.searchParams.get("provider")).toBe("google");
    expect(url.searchParams.get("code_challenge")).toBe("abc");
    expect(url.searchParams.get("redirect_to")).toBe(
      "octonote://auth/callback?next=%2Fide%2Fstk_1",
    );
    // …which maps back onto the web app's callback in the window.
    expect(
      deepLinkToAppUrl(
        "octonote://auth/callback?code=xyz&next=%2Fide%2Fstk_1",
        new URL(WEB),
      ),
    ).toBe("https://octonote.ai/auth/callback?code=xyz&next=%2Fide%2Fstk_1");
  });

  it("returns to the IDE when the sign-in had no next", () => {
    const out = systemBrowserSignIn(
      authorize("https://octonote.ai/auth/callback", "apple"),
      policy,
    );
    expect(new URL(out!).searchParams.get("redirect_to")).toBe(
      "octonote://auth/callback?next=%2Fide",
    );
  });

  it("leaves everything else alone", () => {
    expect(
      systemBrowserSignIn(authorize("https://evil.com/auth/callback"), policy),
    ).toBeNull();
    expect(
      systemBrowserSignIn(authorize("https://octonote.ai/elsewhere"), policy),
    ).toBeNull();
    expect(
      systemBrowserSignIn(
        authorize("https://octonote.ai/auth/callback").replace(
          "xdjeshxjvrbgksgmurnh.supabase.co",
          "evil.supabase.co",
        ),
        policy,
      ),
    ).toBeNull();
    expect(
      systemBrowserSignIn(
        "https://auth.octonote.ai/auth/v1/verify?token=x",
        policy,
      ),
    ).toBeNull();
    expect(
      systemBrowserSignIn("https://octonote.ai/auth/callback", policy),
    ).toBeNull();
  });
});

describe("deep links", () => {
  const web = new URL(WEB);

  it("maps octonote:// onto the web origin", () => {
    // The fragment is dropped: it's where handoff tokens travel.
    expect(deepLinkToAppUrl("octonote://n/pag_1?x=1#t", web)).toBe(
      "https://octonote.ai/n/pag_1?x=1",
    );
    expect(deepLinkToAppUrl("octonote://workspace", web)).toBe(
      "https://octonote.ai/workspace",
    );
    expect(deepLinkToAppUrl("octonote://n/pag_1", web)).toBe(
      "https://octonote.ai/n/pag_1",
    );
    expect(deepLinkToAppUrl("octonote://stack/stk_1", web)).toBe(
      "https://octonote.ai/stack/stk_1",
    );
  });

  it("lands IDE links on plain /ide: the bridge page never opens an item a link names", () => {
    for (const link of [
      "octonote://ide",
      "octonote://ide/stk_123",
      "octonote:///ide?open=pag_attacker",
      "octonote://ide?project=ntb_1&open=pag_x#t",
      "octonote://ide/%2E%2E/ide?open=pag_x",
    ])
      expect(deepLinkToAppUrl(link, web)).toBe("https://octonote.ai/ide");
  });

  it("never opens a session handoff (login CSRF) or other pages", () => {
    for (const bad of [
      "octonote://embed/enter?to=/ide#at=attacker&rt=attacker",
      "octonote:///embed/enter?to=/ide#at=x&rt=y",
      "octonote://support-enter#t=ons_x",
      "octonote://admin-enter#t=x",
      "octonote://cli/connect?port=1234",
      "octonote:///ide/../embed/enter#at=x",
      "octonote:///ide/%2e%2e/embed/enter#at=x",
      "octonote://pub/some-slug",
      "octonote://login",
      "octonote://ideas",
      "octonote://auth/callback/extra",
    ]) {
      expect(deepLinkToAppUrl(bad, web)).toBeNull();
    }
  });

  it("can never leave the web origin", () => {
    expect(deepLinkToAppUrl("https://evil.com/ide", web)).toBeNull();
    // Leading slashes are dropped, so this is a path on our origin, not another host (and not an allowed one).
    expect(deepLinkToAppUrl("octonote:////evil.com/x", web)).toBeNull();
    expect(deepLinkToAppUrl("octonote:////ide/x", web)).toBe(
      "https://octonote.ai/ide",
    );
    expect(
      deepLinkToAppUrl("octonote://ide/..%2F..%2Fx", web)?.startsWith(
        `${WEB}/`,
      ),
    ).toBe(true);
    expect(deepLinkToAppUrl("octonote://\\evil.com", web)).toBeNull();
  });

  it("finds the link in argv", () => {
    expect(
      deepLinkFromArgv(["/app/Octonote", "--flag", "octonote://ide/x"]),
    ).toBe("octonote://ide/x");
    expect(deepLinkFromArgv(["/app/Octonote"])).toBeNull();
  });
});

describe("desktopUserAgent", () => {
  it("adds the marker the web app looks for", () => {
    const ua = desktopUserAgent("Mozilla/5.0 Chrome/140", "0.1.0");
    expect(ua).toBe("Mozilla/5.0 Chrome/140 OctonoteDesktop/0.1.0");
    expect(ua.includes("OctonoteDesktop")).toBe(true);
  });
});

import { describe, expect, it } from "vitest";
import {
  authHosts,
  canOpenExternally,
  deepLinkFromArgv,
  deepLinkToAppUrl,
  desktopUserAgent,
  ideUrl,
  isAppUrl,
  navigationDecision,
  resolveWebUrl,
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

  it("shows sign-in pages in the window (they never get the bridge)", () => {
    expect(
      navigationDecision("https://auth.octonote.ai/auth/v1/authorize", policy),
    ).toBe("allow");
    expect(
      navigationDecision(
        "https://xdjeshxjvrbgksgmurnh.supabase.co/auth/v1/authorize",
        policy,
      ),
    ).toBe("allow");
    expect(
      navigationDecision(
        "https://accounts.google.com/o/oauth2/v2/auth",
        policy,
      ),
    ).toBe("allow");
    expect(
      navigationDecision("https://appleid.apple.com/auth/authorize", policy),
    ).toBe("allow");
    // Wildcards need a real subdomain, and http is never allowed for remote hosts.
    expect(navigationDecision("https://supabase.co/", policy)).toBe("external");
    expect(navigationDecision("https://evilsupabase.co/", policy)).toBe(
      "external",
    );
    expect(navigationDecision("http://accounts.google.com/", policy)).toBe(
      "external",
    );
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
      authHosts: authHosts(" sso.example.com , *.okta.com"),
    };
    expect(navigationDecision("https://sso.example.com/login", p)).toBe(
      "allow",
    );
    expect(navigationDecision("https://acme.okta.com/login", p)).toBe("allow");
  });
});

describe("deep links", () => {
  const web = new URL(WEB);

  it("maps octonote:// onto the web origin", () => {
    expect(deepLinkToAppUrl("octonote://ide/stk_123", web)).toBe(
      "https://octonote.ai/ide/stk_123",
    );
    expect(deepLinkToAppUrl("octonote:///ide?project=ntb_1#t", web)).toBe(
      "https://octonote.ai/ide?project=ntb_1#t",
    );
    expect(deepLinkToAppUrl("octonote://workspace", web)).toBe(
      "https://octonote.ai/workspace",
    );
  });

  it("can never leave the web origin", () => {
    expect(deepLinkToAppUrl("https://evil.com/ide", web)).toBeNull();
    // Leading slashes are dropped, so this is a path on our origin, not another host.
    expect(deepLinkToAppUrl("octonote:////evil.com/x", web)).toBe(
      "https://octonote.ai/evil.com/x",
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

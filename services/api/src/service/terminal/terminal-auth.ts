/**
 * Who a terminal relay connection belongs to, from its first frame's token.
 * The same checks as SupabaseAuthGuard's (CLI token lookup, Supabase claims),
 * plus the terminal's own rules:
 *   - support `ons_…` tokens are refused: staff viewing an account read-only
 *     must never reach the person's computer;
 *   - only "full" CLI tokens may host (a Clipper token can't);
 *   - hosts sign in with a CLI token, browsers with a Supabase session — the
 *     relay enforces which role each may play.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildIdFromUuid } from "@octonote/shared";
import { isCliToken, type CliTokensService } from "../cli-tokens.service";
import { isSupportToken } from "../support-access.service";

export interface TerminalPrincipal {
  userId: string;
  email: string | null;
  /** "cli" = an `ont_…` token (may host), "web" = a Supabase session (may attach). */
  via: "cli" | "web";
  /** When the token stops working (ms since epoch); null when it has no fixed end. */
  expiresAt: number | null;
  /**
   * The CLI token a host signed in with (null for browsers). A computer's id
   * is only as trustworthy as the token that registered it, so the relay lets
   * only the same token replace a connected host, and shows which token it is.
   */
  token: TerminalTokenInfo | null;
}

export interface TerminalTokenInfo {
  id: string;
  name: string;
  createdAt: string;
}

export type TerminalAuthResult = { ok: true; principal: TerminalPrincipal } | { ok: false; message: string };

export interface TerminalTokenVerifier {
  verify(token: string): Promise<TerminalAuthResult>;
}

export class DefaultTerminalTokenVerifier implements TerminalTokenVerifier {
  constructor(
    private readonly supabase: Pick<SupabaseClient, "auth">,
    private readonly cliTokens: Pick<CliTokensService, "verify">,
  ) {}

  async verify(token: string): Promise<TerminalAuthResult> {
    if (isSupportToken(token)) return { ok: false, message: "Support access can't open terminals." };
    if (isCliToken(token)) {
      const found = await this.cliTokens.verify(token).catch(() => null);
      if (!found) return { ok: false, message: "Invalid or revoked CLI token." };
      if (found.scope !== "full") return { ok: false, message: "This token can't be used for terminals." };
      return {
        ok: true,
        principal: {
          userId: found.user.id,
          email: found.user.email ?? null,
          via: "cli",
          expiresAt: null,
          token: { id: found.tokenId, name: found.name, createdAt: found.createdAt.toISOString() },
        },
      };
    }
    const { data, error } = await this.supabase.auth.getClaims(token).catch((e: unknown) => ({ data: null, error: e }));
    const claims = data?.claims;
    if (error || !claims?.sub || claims.role !== "authenticated") return { ok: false, message: "Invalid Supabase session." };
    const exp = typeof claims.exp === "number" ? claims.exp * 1000 : null;
    if (exp !== null && exp <= Date.now()) return { ok: false, message: "Session expired." };
    return {
      ok: true,
      principal: {
        userId: buildIdFromUuid("usr", claims.sub),
        email: typeof claims.email === "string" ? claims.email : null,
        via: "web",
        expiresAt: exp,
        token: null,
      },
    };
  }
}

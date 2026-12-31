/**
 * GET /terminal/hosts — the signed-in person's computers connected to the
 * terminal relay (`octonote connect`), for the web terminal's picker. The
 * relay itself is the WebSocket /terminal/ws (TerminalRelayService).
 */
import { Controller, Get, Req, UseGuards } from "@nestjs/common";
import type { AuthenticatedRequest } from "../../../auth/supabase-auth.guard";
import { SupabaseAuthGuard } from "../../../auth/supabase-auth.guard";
import { Forbidden } from "../../../common/error/error-factory";
import { TerminalRelayService, type TerminalHostDto } from "../../../service/terminal/terminal-relay.service";

@Controller("terminal")
@UseGuards(SupabaseAuthGuard)
export class TerminalController {
  constructor(private readonly relay: TerminalRelayService) {}

  @Get("hosts")
  hosts(@Req() req: AuthenticatedRequest): { hosts: TerminalHostDto[] } {
    // Support access is read-only and never reaches the person's computers.
    if (req.user.supportSessionId) throw Forbidden("Support access can't see terminals.", { code: "SUPPORT_NO_TERMINAL" });
    return { hosts: this.relay.listHosts(req.user.id) };
  }
}

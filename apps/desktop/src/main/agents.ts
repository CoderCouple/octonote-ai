/** Which coding agents are installed: claude, codex and gemini on the user's PATH. */
import { AGENT_COMMANDS } from "../shared/contract";
import { realFs, userPath } from "./shell-path";
import { findOnPath } from "./terminal-env";

export async function detectAgents(): Promise<{
  claude: boolean;
  codex: boolean;
  gemini: boolean;
}> {
  const pathValue = await userPath();
  const found = Object.fromEntries(
    AGENT_COMMANDS.map((name) => [
      name,
      findOnPath(
        name,
        pathValue,
        process.platform,
        realFs,
        process.env.PATHEXT,
      ),
    ]),
  );
  return {
    claude: !!found.claude,
    codex: !!found.codex,
    gemini: !!found.gemini,
  };
}

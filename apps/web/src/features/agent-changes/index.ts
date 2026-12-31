/**
 * The agent review card. Mounting is the IDE shell's job (it knows which
 * items are open in tabs): render `<AgentChangesCard followIds={openTabIds} />`
 * once in the workspace shell, and put `useAgentChanges().count` on a badge.
 * Until then open editors still record agent changes in the store; they just
 * aren't shown, and editors keep their own "Updated by … · Undo" toast.
 */
export { AgentChangesCard } from "./components/agent-changes-card";
export { useAgentChanges } from "./lib/use-agent-changes";
export {
  agentChangesStore,
  ChangedSinceError,
  isAgentOrigin,
  type AgentChange,
  type ItemContent,
} from "./lib/agent-changes-store";

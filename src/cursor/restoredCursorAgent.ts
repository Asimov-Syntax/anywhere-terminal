import type { SessionSnapshotMetadata } from "../session/SessionSnapshot";
import { agentKindForExecutable, getAgentDefinition } from "../vault/registry";
import { resolveAgentExecutable } from "./CursorExecutableResolver";

/** A restore that would re-spawn a persisted Cursor agent (exited panes are replayed, not spawned). */
export function isLiveCursorAgentRestore(
  metadata: Pick<SessionSnapshotMetadata, "shell" | "shellExited" | "isAgentLaunch">,
): boolean {
  return (
    metadata.isAgentLaunch === true && !metadata.shellExited && agentKindForExecutable(metadata.shell) === "cursor"
  );
}

export async function resolveCursorExecutable(): Promise<string | null> {
  const definition = getAgentDefinition("cursor");
  return definition ? resolveAgentExecutable(definition) : null;
}

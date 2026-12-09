export const AGENT_IDS = ["cursor", "grok", "opencode", "claude", "codex"] as const;

export type AgentId = (typeof AGENT_IDS)[number];

export interface AgentChoice {
  id: AgentId;
  label: string;
  defaultCommand: string;
}

export const AGENT_CHOICES: readonly AgentChoice[] = [
  { id: "cursor", label: "Cursor", defaultCommand: "agent" },
  { id: "grok", label: "grok build", defaultCommand: "grok" },
  { id: "opencode", label: "OpenCode", defaultCommand: "opencode" },
  { id: "claude", label: "Claude", defaultCommand: "claude-agent-acp" },
  { id: "codex", label: "Codex", defaultCommand: "codex-acp" },
];

export function isAgentId(value: unknown): value is AgentId {
  return typeof value === "string" && (AGENT_IDS as readonly string[]).includes(value);
}

/** Cursor and grok build still take a key from this gateway. The other agents log in themselves. */
export function agentNeedsGatewayAuth(id: AgentId): boolean {
  return id === "cursor" || id === "grok";
}

function commandBasename(command: string): string {
  const token = command.trim().split(/\s+/)[0] ?? "";
  const unquoted = token.replace(/^['"]|['"]$/g, "");
  const name = unquoted.split(/[\\/]/).pop() ?? "";
  return name.replace(/\.exe$/i, "");
}

/**
 * Old configs only stored `cursorBin`.
 * An empty command selects grok build. `grok` stays grok build.
 * `agent` and `cursor-agent` select Cursor. Any other path selects Cursor and keeps that path.
 */
export function migrateAgentId(command: string): AgentId {
  const base = commandBasename(command);
  if (!base || base === "grok") return "grok";
  if (base === "agent" || base === "cursor-agent") return "cursor";
  return "cursor";
}

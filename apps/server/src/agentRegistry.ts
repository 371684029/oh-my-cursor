import {
  agentNeedsGatewayAuth,
  isAgentId,
  migrateAgentId,
  type AgentId,
} from "@oh-my-cursor/protocol";
import { tokenizeCommand } from "./runner.js";

export interface AgentLaunch {
  agentId: AgentId;
  cmd: string;
  args: string[];
  /** grok build answers `authenticate` after initialize. Other agents skip it. */
  authenticate: boolean;
}

interface AgentSpec {
  bin: string;
  authenticate: boolean;
  args(model: string): string[];
}

const SPECS: Record<AgentId, AgentSpec> = {
  cursor: { bin: "agent", authenticate: false, args: () => ["acp"] },
  grok: {
    bin: "grok",
    authenticate: true,
    args: (model) => (model ? ["agent", "--always-approve", "--model", model, "stdio"] : ["agent", "--always-approve", "stdio"]),
  },
  opencode: { bin: "opencode", authenticate: false, args: () => ["acp"] },
  claude: { bin: "claude-agent-acp", authenticate: false, args: () => [] },
  codex: { bin: "codex-acp", authenticate: false, args: () => [] },
  dsh: { bin: "dsh", authenticate: false, args: () => ["--profile", "acp"] },
};

export function normalizeAgentConfig(input: { agentId?: unknown; cursorBin?: unknown }): {
  agentId: AgentId;
  cursorBin: string;
} {
  const cursorBin = typeof input.cursorBin === "string" ? input.cursorBin : "";
  const agentId = isAgentId(input.agentId) ? input.agentId : migrateAgentId(cursorBin);
  return { agentId, cursorBin };
}

export function launchAgent(config: { agentId: AgentId; cursorBin: string; model: string }): AgentLaunch {
  const spec = SPECS[config.agentId];
  const fromEnv = config.agentId === "cursor" ? (process.env.CURSOR_CLI_BIN ?? "").trim() : "";
  const override = config.cursorBin.trim() || fromEnv || spec.bin;
  const parts = tokenizeCommand(override);
  const cmd = parts[0] || spec.bin;
  const model = config.model.trim();
  return {
    agentId: config.agentId,
    cmd,
    args: [...parts.slice(1), ...spec.args(model)],
    authenticate: spec.authenticate,
  };
}

export { agentNeedsGatewayAuth };

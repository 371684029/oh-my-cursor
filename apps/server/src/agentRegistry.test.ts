import { afterEach, describe, expect, it } from "vitest";
import { launchAgent, normalizeAgentConfig } from "./agentRegistry.js";

const secret = "cursor_test_key_super_secret_value";

afterEach(() => {
  delete process.env.CURSOR_CLI_BIN;
});

describe("launchAgent", () => {
  it("builds the five ACP commands and never puts a secret on argv", () => {
    expect(launchAgent({ agentId: "cursor", cursorBin: "", model: "composer-test" })).toMatchObject({
      cmd: "agent",
      args: ["acp"],
      authenticate: false,
    });
    expect(launchAgent({ agentId: "grok", cursorBin: "", model: "grok-build" })).toMatchObject({
      cmd: "grok",
      args: ["agent", "stdio"],
      authenticate: true,
    });
    expect(launchAgent({ agentId: "grok", cursorBin: "grok", model: "" }).args).toEqual(["agent", "stdio"]);
    expect(launchAgent({ agentId: "grok", cursorBin: "", model: "grok-build" }).args.join(" ")).not.toContain("--model");
    expect(launchAgent({ agentId: "grok", cursorBin: "", model: "" }).args.join(" ")).not.toContain("--always-approve");
    expect(launchAgent({ agentId: "opencode", cursorBin: "", model: secret })).toMatchObject({
      cmd: "opencode",
      args: ["acp"],
    });
    expect(launchAgent({ agentId: "claude", cursorBin: "", model: "" })).toMatchObject({
      cmd: "claude-agent-acp",
      args: [],
    });
    expect(launchAgent({ agentId: "codex", cursorBin: "", model: "" })).toMatchObject({
      cmd: "codex-acp",
      args: [],
    });
    expect(launchAgent({ agentId: "dsh", cursorBin: "", model: "" })).toMatchObject({
      cmd: "dsh",
      args: ["--profile", "acp"],
      authenticate: false,
    });
    for (const agentId of ["cursor", "grok", "opencode", "claude", "codex", "dsh"] as const) {
      const launch = launchAgent({ agentId, cursorBin: "", model: "composer-test" });
      expect([...launch.args, launch.cmd].join(" ")).not.toContain(secret);
      expect(launch.args.join(" ")).not.toContain("npx");
    }
  });

  it("keeps a custom executable and still appends the registry arguments", () => {
    expect(launchAgent({ agentId: "cursor", cursorBin: "node /tmp/fixture-acp.mjs", model: "" })).toMatchObject({
      cmd: "node",
      args: ["/tmp/fixture-acp.mjs", "acp"],
    });
  });

  it("applies CURSOR_CLI_BIN only when the selected agent is Cursor and the command is empty", () => {
    process.env.CURSOR_CLI_BIN = "node /tmp/cursor-only.mjs";
    expect(launchAgent({ agentId: "grok", cursorBin: "", model: "" }).cmd).toBe("grok");
    expect(launchAgent({ agentId: "cursor", cursorBin: "", model: "" })).toMatchObject({
      cmd: "node",
      args: ["/tmp/cursor-only.mjs", "acp"],
    });
    expect(launchAgent({ agentId: "cursor", cursorBin: "agent", model: "" }).cmd).toBe("agent");
  });
});

describe("normalizeAgentConfig", () => {
  it("migrates an old command when agentId is missing", () => {
    expect(normalizeAgentConfig({ cursorBin: "" })).toEqual({ agentId: "grok", cursorBin: "" });
    expect(normalizeAgentConfig({ cursorBin: "grok" })).toEqual({ agentId: "grok", cursorBin: "grok" });
    expect(normalizeAgentConfig({ cursorBin: "agent" })).toEqual({ agentId: "cursor", cursorBin: "agent" });
    expect(normalizeAgentConfig({ cursorBin: "/opt/bin/custom-agent" })).toEqual({
      agentId: "cursor",
      cursorBin: "/opt/bin/custom-agent",
    });
  });

  it("keeps an explicit agent id", () => {
    expect(normalizeAgentConfig({ agentId: "opencode", cursorBin: "grok" })).toEqual({
      agentId: "opencode",
      cursorBin: "grok",
    });
  });
});

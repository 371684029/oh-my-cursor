import { describe, expect, it } from "vitest";
import { migrateAgentId } from "./agents.js";

describe("migrateAgentId", () => {
  it("selects grok build when the command is empty or grok", () => {
    expect(migrateAgentId("")).toBe("grok");
    expect(migrateAgentId("   ")).toBe("grok");
    expect(migrateAgentId("grok")).toBe("grok");
    expect(migrateAgentId("/usr/local/bin/grok")).toBe("grok");
  });

  it("selects Cursor for agent, cursor-agent, and any other path", () => {
    expect(migrateAgentId("agent")).toBe("cursor");
    expect(migrateAgentId("cursor-agent")).toBe("cursor");
    expect(migrateAgentId("/opt/cursor/agent")).toBe("cursor");
    expect(migrateAgentId("node /tmp/fixture-acp.mjs")).toBe("cursor");
  });
});

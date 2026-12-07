import { describe, expect, it } from "vitest";
import {
  GROK_MARKER_BEGIN,
  mergeProviderIntoGrok,
  providerTomlBlock,
  PROVIDER_LOGICAL_NAME,
  removeProviderFromGrok,
  setDefaultModelInGrok,
} from "./grokConfig.js";
import type { StoredProvider } from "./provider.js";

const sample: StoredProvider = {
  enabled: true,
  baseUrl: "https://api.example.com/v1",
  modelId: "demo-model",
  apiBackend: "chat_completions",
  name: "第三方",
  secret: "hidden",
  setAsDefault: false,
};

describe("grok config merge", () => {
  it("inserts a managed provider block", () => {
    const merged = mergeProviderIntoGrok("", sample);
    expect(merged).toContain(GROK_MARKER_BEGIN);
    expect(merged).toContain(`[model.${PROVIDER_LOGICAL_NAME}]`);
    expect(merged).toContain('base_url = "https://api.example.com/v1"');
  });

  it("replaces an existing managed block", () => {
    const first = mergeProviderIntoGrok("alpha = 1\n", sample);
    const next = mergeProviderIntoGrok(first, { ...sample, modelId: "next-model" });
    expect(next.match(new RegExp(GROK_MARKER_BEGIN, "g"))?.length).toBe(1);
    expect(next).toContain('model = "next-model"');
    expect(next.startsWith("alpha = 1")).toBe(true);
  });

  it("removes the managed block", () => {
    const merged = mergeProviderIntoGrok("keep = true\n", sample);
    const stripped = removeProviderFromGrok(merged);
    expect(stripped).not.toContain(GROK_MARKER_BEGIN);
    expect(stripped).toContain("keep = true");
  });

  it("writes a managed default models block", () => {
    const merged = setDefaultModelInGrok(mergeProviderIntoGrok("", sample), PROVIDER_LOGICAL_NAME);
    expect(merged).toContain("# >>> oh-my-cursor models begin");
    expect(merged).toContain(`default = "${PROVIDER_LOGICAL_NAME}"`);
  });

  it("escapes quotes in toml strings", () => {
    const block = providerTomlBlock({ ...sample, modelId: 'say "hi"' });
    expect(block).toContain('model = "say \\"hi\\""');
  });
});
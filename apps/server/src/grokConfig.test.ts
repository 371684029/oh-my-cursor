import { describe, expect, it } from "vitest";
import {
  GROK_MARKER_BEGIN,
  grokDefaultIsOurs,
  mergeProviderIntoGrok,
  providerTomlBlock,
  PROVIDER_LOGICAL_NAME,
  removeDefaultModelFromGrok,
  removeProviderFromGrok,
  setDefaultModelInGrok,
  validateTomlStructure,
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

  it("merges default model inside an existing [models] section without duplicating table headers", () => {
    const existing = '[models]\nfast = "gpt-mini"\n';
    const merged = setDefaultModelInGrok(existing, PROVIDER_LOGICAL_NAME);
    expect(merged.match(/^\[models\]$/gm)?.length).toBe(1);
    expect(merged).toContain('fast = "gpt-mini"');
    expect(merged).toContain(`default = "${PROVIDER_LOGICAL_NAME}"`);
    expect(grokDefaultIsOurs(merged, PROVIDER_LOGICAL_NAME)).toBe(true);
    expect(validateTomlStructure(merged).ok).toBe(true);

    const cleaned = removeDefaultModelFromGrok(merged);
    expect(cleaned).toContain("[models]");
    expect(cleaned).toContain('fast = "gpt-mini"');
    expect(cleaned).not.toContain(PROVIDER_LOGICAL_NAME);
    expect(grokDefaultIsOurs(cleaned, PROVIDER_LOGICAL_NAME)).toBe(false);
  });

  it("validates TOML duplicate headers and unclosed quotes", () => {
    expect(validateTomlStructure('[models]\ndefault = "ok"\n').ok).toBe(true);
    expect(validateTomlStructure('[models]\na = 1\n[models]\nb = 2\n').ok).toBe(false);
    expect(validateTomlStructure('[models]\na = "unclosed\n').ok).toBe(false);
  });

  it("escapes quotes in toml strings", () => {
    const block = providerTomlBlock({ ...sample, modelId: 'say "hi"' });
    expect(block).toContain('model = "say \\"hi\\""');
  });
});
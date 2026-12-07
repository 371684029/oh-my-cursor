import fs from "node:fs";
import path from "node:path";
import { hintOf } from "./keys.js";
import {
  grokConfigPath,
  grokDefaultIsOurs,
  mergeProviderIntoGrok,
  PROVIDER_LOGICAL_NAME,
  readGrokConfigFile,
  removeDefaultModelFromGrok,
  removeProviderFromGrok,
  setDefaultModelInGrok,
  writeGrokConfigFile,
} from "./grokConfig.js";

export type ProviderApiBackend = "chat_completions" | "messages" | "responses";

export interface StoredProvider {
  enabled: boolean;
  baseUrl: string;
  modelId: string;
  apiBackend: ProviderApiBackend;
  name: string;
  secret: string;
  setAsDefault: boolean;
}

export interface ProviderPublic {
  enabled: boolean;
  configured: boolean;
  baseUrl: string;
  modelId: string;
  apiBackend: ProviderApiBackend;
  logicalName: string;
  keyHint: string;
  grokConfigPath: string;
  managedInGrok: boolean;
  setAsDefault: boolean;
  grokDefaultApplied: boolean;
}

const empty = (): StoredProvider => ({
  enabled: false,
  baseUrl: "",
  modelId: "",
  apiBackend: "chat_completions",
  name: "第三方",
  secret: "",
  setAsDefault: false,
});

function acceptSecret(secret: string): boolean {
  return secret.length >= 8 && secret.length <= 500 && !/\s/.test(secret);
}

export function providerStore(home: string) {
  const file = path.join(home, "provider.json");

  function read(): StoredProvider {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<StoredProvider>;
      const apiBackend = parsed.apiBackend;
      return {
        enabled: Boolean(parsed.enabled),
        baseUrl: typeof parsed.baseUrl === "string" ? parsed.baseUrl.trim() : "",
        modelId: typeof parsed.modelId === "string" ? parsed.modelId.trim() : "",
        apiBackend:
          apiBackend === "messages" || apiBackend === "responses" || apiBackend === "chat_completions"
            ? apiBackend
            : "chat_completions",
        name: typeof parsed.name === "string" && parsed.name.trim() ? parsed.name.trim() : "第三方",
        secret: typeof parsed.secret === "string" ? parsed.secret : "",
        setAsDefault: Boolean(parsed.setAsDefault),
      };
    } catch {
      return empty();
    }
  }

  function write(provider: StoredProvider): void {
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(provider, null, 2)}\n`, { mode: 0o600 });
    fs.chmodSync(file, 0o600);
  }

  function isRunnable(provider = read()): boolean {
    return (
      provider.enabled &&
      provider.baseUrl.length > 0 &&
      provider.modelId.length > 0 &&
      acceptSecret(provider.secret)
    );
  }

  function publish(provider = read()): ProviderPublic {
    const configured = isRunnable(provider);
    const content = readGrokConfigFile();
    return {
      enabled: provider.enabled,
      configured,
      baseUrl: provider.baseUrl,
      modelId: provider.modelId,
      apiBackend: provider.apiBackend,
      logicalName: PROVIDER_LOGICAL_NAME,
      keyHint: provider.secret ? hintOf(provider.secret) : "",
      grokConfigPath: grokConfigPath(),
      managedInGrok: content.includes("# >>> oh-my-cursor begin"),
      setAsDefault: provider.setAsDefault,
      grokDefaultApplied: grokDefaultIsOurs(content, PROVIDER_LOGICAL_NAME),
    };
  }

  function secrets(provider = read()): string[] {
    return isRunnable(provider) ? [provider.secret] : [];
  }

  function syncGrok(provider = read()): void {
    let content = readGrokConfigFile();
    if (provider.enabled && provider.baseUrl && provider.modelId) {
      content = mergeProviderIntoGrok(content, provider);
      content = provider.setAsDefault
        ? setDefaultModelInGrok(content, PROVIDER_LOGICAL_NAME)
        : removeDefaultModelFromGrok(content);
    } else {
      content = removeProviderFromGrok(content);
      content = removeDefaultModelFromGrok(content);
    }
    writeGrokConfigFile(content);
  }

  function save(partial: {
    enabled: boolean;
    baseUrl: string;
    modelId: string;
    apiBackend: ProviderApiBackend;
    setAsDefault: boolean;
    token?: string;
  }): StoredProvider {
    const current = read();
    const next: StoredProvider = {
      enabled: partial.enabled,
      baseUrl: partial.baseUrl.trim(),
      modelId: partial.modelId.trim(),
      apiBackend: partial.apiBackend,
      name: current.name || "第三方",
      secret: partial.token && partial.token.length > 0 ? partial.token.trim() : current.secret,
      setAsDefault: partial.setAsDefault,
    };
    if (next.enabled && (!next.baseUrl || !next.modelId)) {
      throw new Error("invalid_fields");
    }
    if (next.enabled && !acceptSecret(next.secret)) {
      throw new Error("invalid_secret");
    }
    write(next);
    syncGrok(next);
    return next;
  }

  return { read, write, save, isRunnable, publish, secrets, syncGrok };
}
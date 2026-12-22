import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_SHELL_COLLAB_CONFIG,
  normalizeShellCollabConfig,
  type ShellCollabConfig,
} from "@oh-my-cursor/protocol";
import { writeFileAtomic } from "./store.js";

export function shellCollabStore(home: string) {
  const file = path.join(home, "shell-collab.json");
  return {
    read(): ShellCollabConfig {
      try {
        const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<ShellCollabConfig>;
        return normalizeShellCollabConfig(parsed);
      } catch {
        return { ...DEFAULT_SHELL_COLLAB_CONFIG };
      }
    },
    write(patch: Partial<ShellCollabConfig>): ShellCollabConfig {
      const merged = normalizeShellCollabConfig({ ...this.read(), ...patch });
      writeFileAtomic(file, `${JSON.stringify(merged, null, 2)}\n`, 0o600);
      return merged;
    },
  };
}

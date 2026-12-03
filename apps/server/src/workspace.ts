import fs from "node:fs";
import path from "node:path";

export function resolveWorkspace(input: string): string | null {
  if (!input || input.includes("\0") || !path.isAbsolute(input)) return null;
  try {
    const stat = fs.statSync(input);
    if (!stat.isDirectory()) return null;
    return fs.realpathSync(input);
  } catch {
    return null;
  }
}

import fs from "node:fs";
import path from "node:path";

const SKIP = new Set(["node_modules", ".git", "dist", "coverage", "uploads"]);

export function listWorkspaceFiles(root: string, query: string): string[] {
  const needle = query.trim().toLowerCase();
  const found: string[] = [];
  const walk = (dir: string, depth: number): void => {
    if (found.length >= 40 || depth > 5) return;
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (SKIP.has(entry.name) || entry.name === ".env" || entry.name.startsWith(".env.")) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, depth + 1);
        continue;
      }
      if (!entry.isFile()) continue;
      const rel = path.relative(root, full).split(path.sep).join("/");
      if (!needle || rel.toLowerCase().includes(needle)) found.push(rel);
      if (found.length >= 40) return;
    }
  };
  walk(root, 0);
  return found;
}

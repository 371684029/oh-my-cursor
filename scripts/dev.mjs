import { spawn } from "node:child_process";

const children = ["@oh-my-cursor/web", "@oh-my-cursor/server"].map((workspace) =>
  spawn("npm", ["run", "dev", "--workspace", workspace], { stdio: "inherit" }),
);

let shuttingDown = false;

function shutdown(code = 0): void {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (!child.killed) child.kill("SIGTERM");
  }
  setTimeout(() => process.exit(code), 200);
}

for (const child of children) {
  child.on("exit", (code) => shutdown(code ?? 0));
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

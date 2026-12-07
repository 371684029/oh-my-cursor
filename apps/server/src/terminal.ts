import { spawn } from "node:child_process";

const OUTPUT_LIMIT = 200_000;

export function runWorkspaceCommand(
  cwd: string,
  command: string,
  timeoutMs = 60_000,
): Promise<{ exitCode: number; output: string; timedOut: boolean }> {
  return new Promise((resolve) => {
    const child = spawn(command, {
      cwd,
      shell: true,
      env: {
        ...process.env,
        NO_COLOR: "1",
        CURSOR_API_KEY: "",
        CURSOR_API_KEYS: "",
        OH_MY_CURSOR_PROVIDER_KEY: "",
      },
    });
    let output = "";
    let settled = false;
    const finish = (exitCode: number, timedOut: boolean): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ exitCode, output, timedOut });
    };
    const take = (chunk: Buffer): void => {
      output += chunk.toString("utf8");
      if (output.length > OUTPUT_LIMIT) {
        output = `${output.slice(0, OUTPUT_LIMIT)}\n…输出已截断`;
        child.kill("SIGTERM");
      }
    };
    child.stdout?.on("data", take);
    child.stderr?.on("data", take);
    child.on("error", () => finish(1, false));
    child.on("close", (code) => finish(code ?? 1, false));
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      output += "\n命令超时";
      finish(1, true);
    }, timeoutMs);
  });
}

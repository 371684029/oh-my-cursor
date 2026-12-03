import { spawn } from "node:child_process";

export function probeCli(bin: string): Promise<{ ok: boolean; version: string }> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: { ok: boolean; version: string }) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    let child;
    try {
      child = spawn(bin, ["--version"], { stdio: ["ignore", "pipe", "pipe"] });
    } catch {
      finish({ ok: false, version: "" });
      return;
    }
    let out = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish({ ok: false, version: "" });
    }, 5000);
    child.stdout?.on("data", (chunk: Buffer) => {
      out += chunk.toString("utf8");
    });
    child.on("error", () => {
      clearTimeout(timer);
      finish({ ok: false, version: "" });
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      if (code === 0) finish({ ok: true, version: out.trim().slice(0, 200) });
      else finish({ ok: false, version: "" });
    });
  });
}

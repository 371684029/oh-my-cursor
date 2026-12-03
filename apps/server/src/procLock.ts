import fs from "node:fs";
import path from "node:path";

export type ProcLock = {
  pid: number;
  sessionId: string;
};

export function lockPath(home: string): string {
  return path.join(home, "agent.pid");
}

export function readLock(home: string): ProcLock | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(lockPath(home), "utf8")) as Partial<ProcLock>;
    if (typeof parsed.pid !== "number" || typeof parsed.sessionId !== "string") return null;
    return { pid: parsed.pid, sessionId: parsed.sessionId };
  } catch {
    return null;
  }
}

export function writeLock(home: string, lock: ProcLock): void {
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(lockPath(home), `${JSON.stringify(lock)}\n`);
}

export function clearLock(home: string, pid?: number): void {
  const current = readLock(home);
  if (!current) return;
  if (pid !== undefined && current.pid !== pid) return;
  fs.rmSync(lockPath(home), { force: true });
}

export function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

export function liveLock(home: string): ProcLock | null {
  const lock = readLock(home);
  if (!lock) return null;
  if (!pidAlive(lock.pid)) {
    clearLock(home, lock.pid);
    return null;
  }
  return lock;
}

export function signalPid(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch {
    try {
      process.kill(pid, signal);
    } catch {
      /* 进程已经退出 */
    }
  }
}

import fs from "node:fs";
import path from "node:path";
import { planTitle, type PlanDetail, type PlanStatus, type PlanSummary } from "@oh-my-cursor/protocol";

function readJson(file: string): PlanDetail | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as PlanDetail;
    if (!parsed || parsed.id !== path.basename(file, ".json")) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function planStore(home: string) {
  const dir = path.join(home, "plans");
  const fileOf = (id: string) => path.join(dir, `${id}.json`);
  return {
    create(input: { sessionId: string; prompt: string; body: string }): PlanDetail {
      const now = new Date().toISOString();
      const plan: PlanDetail = {
        id: crypto.randomUUID(),
        sessionId: input.sessionId,
        title: planTitle(input.prompt, input.body),
        prompt: input.prompt,
        body: input.body,
        status: "draft",
        createdAt: now,
        updatedAt: now,
      };
      this.write(plan);
      return plan;
    },
    read(id: string): PlanDetail | null {
      if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
      return readJson(fileOf(id));
    },
    write(plan: PlanDetail): void {
      fs.mkdirSync(dir, { recursive: true });
      const file = fileOf(plan.id);
      fs.writeFileSync(file, `${JSON.stringify(plan, null, 2)}\n`, { mode: 0o600 });
      fs.chmodSync(file, 0o600);
    },
    list(sessionId?: string): PlanSummary[] {
      if (!fs.existsSync(dir)) return [];
      return fs
        .readdirSync(dir)
        .filter((name) => name.endsWith(".json"))
        .map((name) => readJson(path.join(dir, name)))
        .filter((plan): plan is PlanDetail => plan !== null)
        .filter((plan) => !sessionId || plan.sessionId === sessionId)
        .map(({ body: _body, ...summary }) => summary)
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    },
    mark(id: string, status: PlanStatus): PlanDetail | null {
      const plan = this.read(id);
      if (!plan) return null;
      const next = { ...plan, status, updatedAt: new Date().toISOString() };
      this.write(next);
      return next;
    },
  };
}

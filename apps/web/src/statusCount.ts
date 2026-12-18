export interface StatusCounts {
  running: number;
  terminals: number;
  drafts: number;
}

export function statusTotal(counts: StatusCounts): number {
  return counts.running + counts.terminals + counts.drafts;
}

/** Hidden when nothing is in flight. The badge is the sum, capped so the top bar stays one glyph. */
export function statusBadge(counts: StatusCounts): string | null {
  const total = statusTotal(counts);
  if (total <= 0) return null;
  return total > 9 ? "9+" : String(total);
}

export function applyPtyInput(
  buffer: string,
  data: string,
  busy: boolean,
): { buffer: string; busy: boolean; started: boolean } {
  let next = buffer;
  let running = busy;
  let started = false;
  for (const ch of data) {
    if (ch === "\r" || ch === "\n") {
      if (next.trim()) {
        running = true;
        started = true;
      }
      next = "";
    } else if (ch === "\u007f" || ch === "\b") {
      next = next.slice(0, -1);
    } else if (ch === "\u0003") {
      running = false;
      next = "";
    } else if (ch >= " ") {
      next += ch;
    }
  }
  return { buffer: next, busy: running, started };
}

/** The latest output line looks like a shell prompt. The caller decides whether a newline has been seen since the command started. */
export function ptyPromptReturned(chunk: string): boolean {
  return /(?:^|\n)[^\n]*[$%#]\s*$/.test(chunk);
}

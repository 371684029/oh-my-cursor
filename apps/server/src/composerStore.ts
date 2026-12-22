import fs from "node:fs";
import path from "node:path";
import type { AgentId, ChatMode, ComposerResponse, ComposerState, ControlActor } from "@oh-my-cursor/protocol";
import { isSessionId, writeFileAtomic } from "./store.js";

const FLUSH_DELAY_MS = 500;
const HUMAN_TYPING_WINDOW_MS = 2000;

export class ComposerConflictError extends Error {
  code: "human_active" | "revision_conflict";
  composer: ComposerResponse;

  constructor(code: "human_active" | "revision_conflict", message: string, composer: ComposerResponse) {
    super(message);
    this.code = code;
    this.composer = composer;
  }
}

export interface ComposerMutationResult {
  composer: ComposerResponse;
  delta?: string;
  skippedSeq?: boolean;
}

function nowIso(): string {
  return new Date().toISOString();
}

function defaultState(sessionId: string): ComposerState {
  return {
    sessionId,
    draft: "",
    mode: "agent",
    attachmentIds: [],
    revision: 0,
    lastActor: "web",
    updatedAt: nowIso(),
  };
}

export function withHumanActive(state: ComposerState, nowMs = Date.now()): ComposerResponse {
  const until = state.humanTypingUntil ? Date.parse(state.humanTypingUntil) : 0;
  return {
    ...state,
    humanActive: Number.isFinite(until) && until > nowMs,
  };
}

export function composerStore(home: string) {
  const dir = path.join(home, "composers");
  const cache = new Map<string, ComposerState>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();

  function fileOf(sessionId: string): string {
    return path.join(dir, `${sessionId}.json`);
  }

  function load(sessionId: string): ComposerState {
    const cached = cache.get(sessionId);
    if (cached) return cached;
    if (!isSessionId(sessionId)) return defaultState(sessionId);
    try {
      const parsed = JSON.parse(fs.readFileSync(fileOf(sessionId), "utf8")) as Partial<ComposerState>;
      const loaded: ComposerState = {
        ...defaultState(sessionId),
        ...parsed,
        sessionId,
        attachmentIds: Array.isArray(parsed.attachmentIds) ? parsed.attachmentIds : [],
        revision: typeof parsed.revision === "number" ? parsed.revision : 0,
      };
      cache.set(sessionId, loaded);
      return loaded;
    } catch {
      const fresh = defaultState(sessionId);
      cache.set(sessionId, fresh);
      return fresh;
    }
  }

  function persistNow(sessionId: string): void {
    const timer = timers.get(sessionId);
    if (timer) {
      clearTimeout(timer);
      timers.delete(sessionId);
    }
    if (!isSessionId(sessionId)) return;
    const state = cache.get(sessionId);
    if (!state) return;
    writeFileAtomic(fileOf(sessionId), `${JSON.stringify(state, null, 2)}\n`, 0o600);
  }

  function schedulePersist(sessionId: string): void {
    if (!isSessionId(sessionId) || timers.has(sessionId)) return;
    const timer = setTimeout(() => {
      timers.delete(sessionId);
      persistNow(sessionId);
    }, FLUSH_DELAY_MS);
    timer.unref?.();
    timers.set(sessionId, timer);
  }

  function guardConflict(
    current: ComposerState,
    actor: ControlActor,
    options: { expectedRevision?: number; force?: boolean },
  ): void {
    const view = withHumanActive(current);
    if (options.expectedRevision !== undefined && options.expectedRevision !== current.revision) {
      throw new ComposerConflictError("revision_conflict", "输入舱内容已变化，请刷新后重试", view);
    }
    if (actor === "api" && !options.force && view.humanActive) {
      throw new ComposerConflictError("human_active", "用户正在输入中，暂未覆盖草稿", view);
    }
  }

  function commit(next: ComposerState, immediate = false): ComposerResponse {
    cache.set(next.sessionId, next);
    if (immediate) persistNow(next.sessionId);
    else schedulePersist(next.sessionId);
    return withHumanActive(next);
  }

  return {
    get(sessionId: string): ComposerResponse {
      return withHumanActive(load(sessionId));
    },

    patch(
      sessionId: string,
      input: {
        draft?: string;
        mode?: ChatMode;
        agentId?: AgentId | null;
        model?: string | null;
        attachmentIds?: string[];
        expectedRevision?: number;
        clientId?: string;
        actor: ControlActor;
        humanTyping?: boolean;
        force?: boolean;
      },
    ): ComposerMutationResult {
      const current = load(sessionId);
      guardConflict(current, input.actor, input);
      const nowMs = Date.now();
      const next: ComposerState = {
        ...current,
        draft: input.draft !== undefined ? input.draft : current.draft,
        mode: input.mode !== undefined ? input.mode : current.mode,
        agentId: input.agentId === null ? undefined : input.agentId !== undefined ? input.agentId : current.agentId,
        model: input.model === null ? undefined : input.model !== undefined ? input.model : current.model,
        attachmentIds: input.attachmentIds !== undefined ? input.attachmentIds : current.attachmentIds,
        lastActor: input.actor,
        lastClientId: input.clientId,
        revision: current.revision + 1,
        humanTypingUntil:
          input.actor === "web" && input.humanTyping !== false
            ? new Date(nowMs + HUMAN_TYPING_WINDOW_MS).toISOString()
            : input.actor === "web" && input.humanTyping === false
              ? undefined
              : current.humanTypingUntil,
        updatedAt: new Date(nowMs).toISOString(),
      };
      return { composer: commit(next, false) };
    },

    append(
      sessionId: string,
      input: {
        text: string;
        seq?: number;
        expectedRevision?: number;
        clientId?: string;
        actor: ControlActor;
        force?: boolean;
      },
    ): ComposerMutationResult {
      const current = load(sessionId);
      if (input.seq !== undefined && current.lastSeq !== undefined && input.seq <= current.lastSeq) {
        return { composer: withHumanActive(current), skippedSeq: true };
      }
      guardConflict(current, input.actor, input);
      const nowMs = Date.now();
      const next: ComposerState = {
        ...current,
        draft: current.draft + input.text,
        lastSeq: input.seq !== undefined ? input.seq : current.lastSeq,
        lastActor: input.actor,
        lastClientId: input.clientId,
        revision: current.revision + 1,
        humanTypingUntil:
          input.actor === "web" ? new Date(nowMs + HUMAN_TYPING_WINDOW_MS).toISOString() : current.humanTypingUntil,
        updatedAt: new Date(nowMs).toISOString(),
      };
      return { composer: commit(next, false), delta: input.text };
    },

    clear(
      sessionId: string,
      input: {
        expectedRevision?: number;
        clientId?: string;
        actor: ControlActor;
        force?: boolean;
        clearAttachments?: boolean;
        immediate?: boolean;
      },
    ): ComposerMutationResult {
      const current = load(sessionId);
      guardConflict(current, input.actor, input);
      const next: ComposerState = {
        ...current,
        draft: "",
        attachmentIds: input.clearAttachments ? [] : current.attachmentIds,
        lastActor: input.actor,
        lastClientId: input.clientId,
        revision: current.revision + 1,
        lastSeq: undefined,
        humanTypingUntil: input.actor === "web" ? undefined : current.humanTypingUntil,
        updatedAt: nowIso(),
      };
      return { composer: commit(next, Boolean(input.immediate)) };
    },

    remove(sessionId: string): void {
      const timer = timers.get(sessionId);
      if (timer) {
        clearTimeout(timer);
        timers.delete(sessionId);
      }
      cache.delete(sessionId);
      if (!isSessionId(sessionId)) return;
      try {
        fs.rmSync(fileOf(sessionId), { force: true });
      } catch {
        // Ignore missing composer file.
      }
    },

    flushAll(): void {
      for (const sessionId of [...timers.keys()]) {
        persistNow(sessionId);
      }
    },
  };
}

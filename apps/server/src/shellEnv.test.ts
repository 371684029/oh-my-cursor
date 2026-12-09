import { afterEach, describe, expect, it } from "vitest";
import { scrubbedShellEnv } from "./shellEnv.js";

const secretName = "OH_MY_CURSOR_TEST_SECRET";
const previous = process.env[secretName];

afterEach(() => {
  if (previous === undefined) delete process.env[secretName];
  else process.env[secretName] = previous;
});

describe("scrubbedShellEnv", () => {
  it("keeps PATH and drops unlisted variables", () => {
    process.env[secretName] = "sekret-value";
    const env = scrubbedShellEnv({ TERM: "xterm-256color" });
    expect(env.PATH).toBe(process.env.PATH);
    expect(env.TERM).toBe("xterm-256color");
    expect(env[secretName]).toBeUndefined();
    expect(env.CURSOR_API_KEY).toBeUndefined();
    expect(env.CURSOR_API_KEYS).toBeUndefined();
    expect(env.OH_MY_CURSOR_PROVIDER_KEY).toBeUndefined();
  });
});

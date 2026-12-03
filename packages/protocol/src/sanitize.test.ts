import { describe, expect, it } from "vitest";
import { sanitizeHtml } from "./sanitize.js";

describe("sanitizeHtml", () => {
  it("strips javascript links and event handlers", () => {
    const clean = sanitizeHtml('<a href="javascript:alert(1)" onclick="alert(1)">x</a>');
    expect(clean).not.toContain("javascript:");
    expect(clean).not.toContain("onclick=");
    expect(clean).toContain('href="#"');
  });

  it("removes a script element", () => {
    expect(sanitizeHtml("<script>alert(1)</script><p>ok</p>")).not.toContain("<script");
  });
});

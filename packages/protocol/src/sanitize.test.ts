import { describe, expect, it } from "vitest";
import { isSafeUrl, sanitizeHtml } from "./sanitize.js";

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

  it("defeats nested tags, svg/style tags, unquoted handlers, and obfuscated URLs", () => {
    const dirty = [
      "<scr<script>ipt>alert(1)</scr</script>ipt>",
      '<svg onload="alert(1)"><circle /></svg>',
      "<style>body{display:none}</style>",
      "<a href=java&#x09;script:alert(1) onmouseover=alert(2)>click</a>",
      '<a href="data:text/html,<script>alert(1)</script>">data</a>',
      '<a href="https://example.com/docs">safe</a>',
    ].join("");
    const clean = sanitizeHtml(dirty);
    expect(clean).not.toMatch(/<script|<svg|<style/i);
    expect(clean).not.toMatch(/onmouseover=|onload=/i);
    expect(clean).not.toContain("data:text/html");
    expect(clean).toContain('href="https://example.com/docs"');
  });

  it("validates URL schemes strictly", () => {
    expect(isSafeUrl("https://example.com")).toBe(true);
    expect(isSafeUrl("mailto:user@example.com")).toBe(true);
    expect(isSafeUrl("/plans/123")).toBe(true);
    expect(isSafeUrl("#section")).toBe(true);
    expect(isSafeUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeUrl("vbscript:msgbox(1)")).toBe(false);
    expect(isSafeUrl("data:text/html,hi")).toBe(false);
    expect(isSafeUrl("//evil.example/x")).toBe(false);
  });

  it("handles out-of-range and surrogate numeric entities without throwing", () => {
    expect(() => isSafeUrl("&#99999999;")).not.toThrow();
    expect(() => isSafeUrl("&#x110000;")).not.toThrow();
    expect(() => isSafeUrl("&#xD800;")).not.toThrow();
    expect(() => sanitizeHtml('<a href="&#99999999;">x</a>')).not.toThrow();
  });
});

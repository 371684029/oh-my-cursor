import DOMPurify from "dompurify";
import MarkdownIt from "markdown-it";
import { isSafeUrl } from "@oh-my-cursor/protocol";

const markdown = new MarkdownIt({ html: false, linkify: true, breaks: true });
markdown.validateLink = (url: string) => isSafeUrl(url);

markdown.renderer.rules.fence = (tokens, idx) => {
  const token = tokens[idx];
  const rawInfo = (token?.info ?? "").trim();
  const rawLang = rawInfo.split(/\s+/)[0] ?? "";
  const lang = rawLang.replace(/[^a-zA-Z0-9_+#.-]/g, "").slice(0, 24) || "text";
  const escapedCode = markdown.utils.escapeHtml(token?.content ?? "");
  const escapedLang = markdown.utils.escapeHtml(lang);
  return `<div class="code-block"><div class="code-head"><span class="code-lang">${escapedLang}</span><button type="button" class="code-copy" data-copy-code="1">复制</button></div><pre><code class="language-${escapedLang}">${escapedCode}</code></pre></div>\n`;
};

export function renderMarkdown(source: string): string {
  const raw = markdown.render(source);
  const doc = DOMPurify.sanitize(raw, {
    USE_PROFILES: { html: true },
    ALLOW_DATA_ATTR: false,
    ADD_ATTR: ["data-copy-code"],
    FORBID_TAGS: ["script", "style", "iframe", "object", "embed", "form", "input"],
    ALLOWED_URI_REGEXP: /^(?:https?|mailto|tel):/i,
    WHOLE_DOCUMENT: true,
    RETURN_DOM: true,
  });
  return doc?.querySelector("body")?.innerHTML ?? "";
}

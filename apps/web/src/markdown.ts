import MarkdownIt from "markdown-it";
import { isSafeUrl, sanitizeHtml } from "@oh-my-cursor/protocol";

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
  return sanitizeHtml(markdown.render(source));
}

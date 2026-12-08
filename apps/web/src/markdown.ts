import MarkdownIt from "markdown-it";
import { isSafeUrl, sanitizeHtml } from "@oh-my-cursor/protocol";

const markdown = new MarkdownIt({ html: false, linkify: true, breaks: true });
markdown.validateLink = (url: string) => isSafeUrl(url);

export function renderMarkdown(source: string): string {
  return sanitizeHtml(markdown.render(source));
}

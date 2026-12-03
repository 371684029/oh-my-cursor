import MarkdownIt from "markdown-it";
import { sanitizeHtml } from "@oh-my-cursor/protocol";

const markdown = new MarkdownIt({ html: false, linkify: true, breaks: true });

export function renderMarkdown(source: string): string {
  return sanitizeHtml(markdown.render(source));
}

import { reactive } from "vue";

export interface ContextMenuItem {
  id: string;
  label: string;
  href?: string;
  danger?: boolean;
  onSelect: () => void;
}

export const contextMenuState = reactive<{
  open: boolean;
  x: number;
  y: number;
  items: ContextMenuItem[];
}>({
  open: false,
  x: 0,
  y: 0,
  items: [],
});

export function withPinParam(path: string): string {
  const [base, hash] = path.split("#");
  const safeBase = base ?? path;
  const separator = safeBase.includes("?") ? "&" : "?";
  const next = safeBase.includes("pin=1") ? safeBase : `${safeBase}${separator}pin=1`;
  return hash ? `${next}#${hash}` : next;
}

export function openInNewTab(path: string): void {
  const target = withPinParam(path);
  const anchor = document.createElement("a");
  anchor.href = target;
  anchor.target = "_blank";
  anchor.rel = "noopener noreferrer";
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

export async function copyLink(path: string): Promise<void> {
  const url = /^https?:\/\//i.test(path) ? path : `${location.origin}${path}`;
  try {
    await navigator.clipboard.writeText(url);
  } catch {
    const input = document.createElement("textarea");
    input.value = url;
    document.body.appendChild(input);
    input.select();
    document.execCommand("copy");
    input.remove();
  }
}

export function showContextMenu(event: MouseEvent, items: ContextMenuItem[]): void {
  event.preventDefault();
  event.stopPropagation();
  const maxX = Math.max(12, window.innerWidth - 220);
  const maxY = Math.max(12, window.innerHeight - Math.min(300, items.length * 36 + 16));
  contextMenuState.x = Math.min(event.clientX, maxX);
  contextMenuState.y = Math.min(event.clientY, maxY);
  contextMenuState.items = items;
  contextMenuState.open = true;
}

export function closeContextMenu(): void {
  contextMenuState.open = false;
  contextMenuState.items = [];
}

export function buildNavMenuItems(label: string, path: string): ContextMenuItem[] {
  return [
    {
      id: `open-${path}`,
      label: `在新标签页打开「${label}」`,
      href: withPinParam(path),
      onSelect: () => openInNewTab(path),
    },
    {
      id: `copy-${path}`,
      label: "复制页面链接",
      onSelect: () => void copyLink(path),
    },
  ];
}

export function buildSessionMenuItems(sessionId: string): ContextMenuItem[] {
  return [
    {
      id: "open-session",
      label: "在新标签页打开会话",
      href: withPinParam(`/sessions/${sessionId}`),
      onSelect: () => openInNewTab(`/sessions/${sessionId}`),
    },
    {
      id: "open-diff",
      label: "在新标签页打开 Diff",
      href: withPinParam(`/diff/${sessionId}`),
      onSelect: () => openInNewTab(`/diff/${sessionId}`),
    },
    {
      id: "open-logs",
      label: "在新标签页打开日志",
      href: withPinParam(`/logs/${sessionId}`),
      onSelect: () => openInNewTab(`/logs/${sessionId}`),
    },
    {
      id: "open-plans",
      label: "在新标签页打开计划",
      href: withPinParam(`/plans?sessionId=${encodeURIComponent(sessionId)}`),
      onSelect: () => openInNewTab(`/plans?sessionId=${encodeURIComponent(sessionId)}`),
    },
    {
      id: "copy-session",
      label: "复制会话链接",
      onSelect: () => void copyLink(`/sessions/${sessionId}`),
    },
  ];
}

const DANGEROUS_PAIRED_TAGS =
  /<(script|iframe|object|embed|style|svg|math|form|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
const DANGEROUS_OPEN_OR_VOID_TAGS =
  /<\/?(script|iframe|object|embed|style|svg|math|form|base|meta|link|noscript)\b[^>]*\/?>/gi;

const SAFE_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

function safeFromCodePoint(value: number, fallback: string): string {
  if (!Number.isInteger(value) || value < 0 || value > 0x10ffff || (value >= 0xd800 && value <= 0xdfff)) {
    return fallback;
  }
  return String.fromCodePoint(value);
}

function decodeEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);?/gi, (full, hex: string) => safeFromCodePoint(parseInt(hex, 16), full))
    .replace(/&#([0-9]+);?/g, (full, dec: string) => safeFromCodePoint(parseInt(dec, 10), full))
    .replace(/&colon;/gi, ":")
    .replace(/&tab;/gi, "\t")
    .replace(/&newline;/gi, "\n");
}

export function isSafeUrl(raw: string): boolean {
  const cleaned = decodeEntities(raw).replace(/[\u0000-\u0020\u007f]+/g, "").trim();
  if (!cleaned) return true;
  if (cleaned.startsWith("#") || cleaned.startsWith("/") || cleaned.startsWith("./") || cleaned.startsWith("../")) {
    return !cleaned.startsWith("//");
  }
  const schemeMatch = /^([a-z][a-z0-9+.-]*):/i.exec(cleaned);
  if (!schemeMatch) return true;
  return SAFE_PROTOCOLS.has(`${schemeMatch[1]!.toLowerCase()}:`);
}

export function sanitizeHtml(html: string): string {
  let out = html;
  let prev = "";
  // Loop to defeat nested/reconstructed tag patterns such as <scr<script>ipt>
  while (out !== prev) {
    prev = out;
    out = out.replace(DANGEROUS_PAIRED_TAGS, "").replace(DANGEROUS_OPEN_OR_VOID_TAGS, "");
  }

  // Strip inline event handlers (quoted and unquoted)
  out = out
    .replace(/\s+on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, " data-blocked=\"1\"")
    .replace(/\s+on[a-z0-9_-]+\s*=/gi, " data-blocked=");

  // Validate href / src / action / formaction URL attributes
  out = out.replace(
    /\s(href|src|action|formaction)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi,
    (full, attr: string, doubleQ?: string, singleQ?: string, bare?: string) => {
      const value = doubleQ ?? singleQ ?? bare ?? "";
      if (isSafeUrl(value)) return full;
      return ` ${attr}="#"`;
    },
  );

  return out;
}

import fs from "node:fs";

const MAX_IMAGE_BYTES = 1_500_000;
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

export interface PromptImage {
  mimeType: string;
  data: string;
}

export function readPromptImage(file: { kind: string; path: string; mediaType: string; bytes: number }): PromptImage | null {
  if (file.kind !== "image" || !IMAGE_TYPES.has(file.mediaType) || file.bytes > MAX_IMAGE_BYTES) return null;
  try {
    const data = fs.readFileSync(file.path);
    if (data.length === 0 || data.length > MAX_IMAGE_BYTES) return null;
    return { mimeType: file.mediaType, data: data.toString("base64") };
  } catch {
    return null;
  }
}

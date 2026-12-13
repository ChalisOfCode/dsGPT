import type { Model } from "./types";

export function desktopDefault(models: Model[]): string {
  const candidates = models.filter((m) =>
    m.runtime === "ollama" && m.abliterated === true && m.digest_pinned === true &&
    m.runtime_model === "huihui_ai/qwen3.5-abliterated:9b"
  );
  return candidates.find((m) => m.id === "desktop-qwen35-9b-a")?.id
    ?? candidates[0]?.id ?? "";
}

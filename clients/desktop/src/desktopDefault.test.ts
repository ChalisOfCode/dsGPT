import { expect, test } from "vitest";
import { desktopDefault } from "./desktopDefault";
const preferred = {
  id: "existing", runtime: "ollama", label: "Local-A", abliterated: true,
  digest_pinned: true, runtime_model: "huihui_ai/qwen3.5-abliterated:9b",
  context: 8192, output_tokens: 1024
};
test("prefers exact registered variant regardless of order and label", () => {
  expect(desktopDefault([{ ...preferred, id: "standard", abliterated: false }, preferred])).toBe("existing");
  expect(desktopDefault([preferred, { ...preferred, id: "desktop-qwen35-9b-a" }])).toBe("desktop-qwen35-9b-a");
});
test("no silent substitute when unavailable", () => {
  expect(desktopDefault([])).toBe("");
  for (const wrong of [{runtime:"llama.cpp"}, {abliterated:false}, {digest_pinned:false},
    {runtime_model:"qwen3.5:9b"}, {runtime_model:"huihui_ai/qwen3.5-abliterated:27b"}]) {
    expect(desktopDefault([{...preferred, ...wrong}])).toBe("");
  }
});

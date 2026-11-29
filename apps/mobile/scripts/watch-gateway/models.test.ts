import { describe, expect, it } from "vite-plus/test";
import { launchModel } from "./models.ts";

const option = (instanceId: string, model: string) => ({
  id: `mac:${instanceId}:${model}`,
  environmentId: "mac",
  instanceId,
  model,
  label: model,
});

describe("Watch new-chat model", () => {
  const models = [option("claude", "opus"), option("codex-work", "sol")];
  it.each([
    [
      "keeps an available default with its options",
      { instanceId: "claude", model: "opus", options: [1] },
      { instanceId: "claude", model: "opus", options: [1] },
    ],
    [
      "moves a disabled provider's default to the same model elsewhere",
      { instanceId: "codex", model: "sol", options: [1] },
      { instanceId: "codex-work", model: "sol", options: [1] },
    ],
    [
      "falls back to the first model when the default is unavailable",
      { instanceId: "gone", model: "gone" },
      { instanceId: "claude", model: "opus" },
    ],
    ["uses the first model without a default", null, { instanceId: "claude", model: "opus" }],
  ])("%s", (_, selection, expected) => {
    expect(launchModel(models, selection)?.selection).toEqual(expected);
  });
  it("offers nothing when no provider is available", () => {
    expect(launchModel([], { instanceId: "claude", model: "opus" })).toBeUndefined();
  });
});

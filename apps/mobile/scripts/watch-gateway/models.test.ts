import { describe, expect, it } from "vite-plus/test";
import { launchModel, replyModel } from "./models.ts";

const option = (instanceId: string, model: string) => ({
  id: `mac:${instanceId}:${model}`,
  environmentId: "mac",
  instanceId,
  model,
  name: model,
  provider: instanceId,
  label: model,
  favorite: false,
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

describe("Watch reply model", () => {
  const current = { instanceId: "claude", model: "opus", options: [1] };
  it.each([
    ["keeps the thread's model when none is picked", undefined, undefined],
    ["keeps the thread's model when it is picked again", option("claude", "opus"), undefined],
    [
      "keeps provider options for a model on the same provider",
      option("claude", "haiku"),
      { instanceId: "claude", model: "haiku", options: [1] },
    ],
    [
      "drops provider options when the provider changes",
      option("codex-work", "sol"),
      { instanceId: "codex-work", model: "sol" },
    ],
  ])("%s", (_, picked, expected) => {
    expect(replyModel(current, picked)).toEqual(expected);
  });
});

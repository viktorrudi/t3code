import { rankSlashSkillItems } from "./composerSlashSkillSearch";
import { detectMobileComposerTrigger, mobileEnvironmentItems } from "./mobileEnvironmentMentions";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";

vi.mock("react-native", () => ({ Alert: { alert: vi.fn() } }));

vi.mock("../../state/queries", () => ({
  useComposerPathSearch: () => ({ entries: [], isPending: false }),
  useComposerPullRequestSearch: () => ({ entries: [], isPending: false, error: null }),
}));
vi.mock("../../state/use-composer-drafts", () => ({
  getComposerDraftSnapshot: vi.fn(),
  setComposerDraftContext: vi.fn(),
  useComposerDraftSelection: vi.fn(),
}));
vi.mock("../../lib/uuid", () => ({ uuidv4: () => "context-id" }));
vi.mock("../../state/server", () => ({
  serverEnvironment: {
    providersValueAtom: vi.fn(),
    refreshProviders: Symbol("refreshProviders"),
  },
}));

import type { ModelOption } from "../../lib/modelOptions";
import {
  resolveComposerMentionSearch,
  buildComposerModelItems,
  buildComposerSlashCommandItems,
  resolveComposerCommandSelection,
  resolveComposerMenuSelection,
} from "./use-composer-command-menu";

describe("resolveComposerMenuSelection", () => {
  it("prefers the caret an insertion placed in the current draft text", () => {
    expect(
      resolveComposerMenuSelection({
        draftMessage: "hello @chip ",
        ownerKey: "draft-a",
        inserted: { start: 12, end: 12 },
        local: { ownerKey: "draft-a", start: 2, end: 2 },
      }),
    ).toEqual({ start: 12, end: 12 });
  });

  it("clamps the composer's own caret when the draft shrinks", () => {
    expect(
      resolveComposerMenuSelection({
        draftMessage: "hi",
        ownerKey: "draft-a",
        inserted: null,
        local: { ownerKey: "draft-a", start: 5, end: 9 },
      }),
    ).toEqual({ start: 2, end: 2 });
  });

  it("starts at the end of the draft after switching owners", () => {
    expect(
      resolveComposerMenuSelection({
        draftMessage: "other draft",
        ownerKey: "draft-b",
        inserted: null,
        local: { ownerKey: "draft-a", start: 1, end: 1 },
      }),
    ).toEqual({ start: 11, end: 11 });
  });
});

describe("mobile slash commands", () => {
  it("keeps a provider's native /plan", () => {
    const items = buildComposerSlashCommandItems({
      query: "pl",
      atMessageStart: true,
      hasThread: true,
      selectedProviderStatus: {
        driver: ProviderDriverKind.make("antigravity"),
        slashCommands: [{ name: "plan", description: "Plan with Antigravity" }],
      },
    });

    expect(items).toHaveLength(1);
    expect(items[0]?.type).toBe("provider-slash-command");
    const item = items[0];
    if (!item) throw new Error("Expected the native plan command");
    expect(
      resolveComposerCommandSelection({
        draftMessage: "/pl",
        trigger: { rangeStart: 0, rangeEnd: 3 },
        item,
      }),
    ).toEqual({ text: "/plan ", cursor: 6 });
  });

  it("offers T3's /clear in place of the provider's, only at the message start", () => {
    const claude = {
      driver: ProviderDriverKind.make("claudeAgent"),
      slashCommands: [{ name: "clear", description: "Clear conversation history" }],
    };
    const build = (offersFreshSession: boolean, atMessageStart = true) =>
      buildComposerSlashCommandItems({
        query: "cle",
        atMessageStart,
        hasThread: true,
        offersFreshSession,
        selectedProviderStatus: claude,
      }).map((item) => item.id);
    expect(build(true)).toEqual(["cmd:clear"]);
    expect(build(false)).toEqual(["pcmd:clear"]);
    expect(build(true, false)).toEqual([]);
  });
});

describe("mobile model mentions", () => {
  const provider = (
    instanceId: string,
    overrides: Partial<ServerProvider> = {},
  ): ServerProvider => ({
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
    ...overrides,
  });
  const option = (key: string, overrides: Partial<ModelOption> = {}): ModelOption => {
    const [instanceId = "", model = ""] = key.split(":");
    return {
      key,
      label: "GPT-6.1",
      subtitle: "",
      providerKey: instanceId,
      providerLabel: "Traex",
      providerDriver: "codex",
      isDefault: false,
      isLegacy: false,
      capabilities: null,
      selection: { instanceId: ProviderInstanceId.make(instanceId), model },
      ...overrides,
    };
  };

  it("offers current, visible models labelled with their provider", () => {
    const items = buildComposerModelItems(
      [
        option("traex:gpt-6.1"),
        option("opencode:traex/gpt-6.1", {
          subtitle: "Traex",
          providerLabel: "OpenCode",
          providerDriver: "opencode",
        }),
        option("hidden:gpt-6.1", { isHidden: true }),
        option("gone:gpt-6.1", { isUnavailable: true }),
        option("old:gpt-5", { label: "GPT-5", isLegacy: true }),
      ],
      "gpt",
      ["traex", "opencode", "hidden", "gone", "old"].map((id) => provider(id)),
    );
    expect(items.map((item) => [item.id, item.description]).toSorted()).toEqual([
      ["model:opencode:traex/gpt-6.1", "OpenCode · Traex"],
      ["model:traex:gpt-6.1", "Traex"],
    ]);
    expect(
      buildComposerModelItems([option("traex:gpt-6.1")], "", [provider("traex")], true).map(
        (item) => item.id,
      ),
    ).toEqual(["model:traex:gpt-6.1"]);
    expect(
      buildComposerModelItems([option("traex:gpt-6.1")], "t", [provider("traex")], true),
    ).toHaveLength(1);
    expect(
      buildComposerModelItems([option("traex:gpt-6.1")], "missing", [provider("traex")], true),
    ).toEqual([]);
    const rankedOptions = [
      option("traex:gpt-6.1", { label: "GPT 6 Sol" }),
      option("traex:gpt-6.1-astra", { label: "GPT 6 Astra" }),
    ];
    expect(buildComposerModelItems(rankedOptions, "gpt-6", [provider("traex")], true)).toEqual(
      buildComposerModelItems(rankedOptions, "gpt-6", [provider("traex")]),
    );
    expect(
      buildComposerModelItems(
        Array.from({ length: 12 }, (_, index) => option(`traex:gpt-${index}`)),
        "",
        [provider("traex")],
        true,
      ),
    ).toHaveLength(8);
    const item = items.find((candidate) => candidate.id === "model:traex:gpt-6.1");
    if (!item) throw new Error("Expected the Traex reference");
    expect(
      resolveComposerCommandSelection({
        draftMessage: "Review with @gpt",
        trigger: { rangeStart: 12, rangeEnd: 16 },
        item,
        delegateModelMentions: true,
      }).text,
    ).toBe("Review with model:traex/gpt-6.1 as subagent ");
  });

  it.each([
    ["missing", []],
    ["not installed", [provider("traex", { installed: false })]],
    ["disabled", [provider("traex", { enabled: false })]],
    ["signed out", [provider("traex", { auth: { status: "unauthenticated" } })]],
    ["not ready", [provider("traex", { status: "error" })]],
    ["unavailable", [provider("traex", { availability: "unavailable" })]],
  ] as const)("does not suggest a preserved selection whose provider is %s", (_, providers) => {
    expect(buildComposerModelItems([option("traex:gpt-6.1")], "gpt", providers)).toEqual([]);
  });
});

describe("mobile environment hash mentions", () => {
  it("uses hashes for environments only in the personal fork", () => {
    for (const query of ["", "Agents", "mac", "123"]) {
      const text = `Compare #${query}`;
      expect(detectMobileComposerTrigger(text, text.length, true)).toMatchObject({
        kind: "environment",
        query,
        rangeStart: 8,
      });
      expect(detectMobileComposerTrigger(text, text.length, false)?.kind).toBe("pull-request");
    }
    expect(detectMobileComposerTrigger("# Heading", 9, true)).toBeNull();
    expect(detectMobileComposerTrigger("issue#123", 9, true)).toBeNull();
    expect(mobileEnvironmentItems([], "")).toEqual([]);
    expect(
      mobileEnvironmentItems(
        [{ environmentId: EnvironmentId.make("agents"), label: "Agents Mac", machine: "laptop" }],
        "",
      ).map((item) => item.label),
    ).toEqual(["Agents Mac"]);
    expect(
      mobileEnvironmentItems(
        [{ environmentId: EnvironmentId.make("agents"), label: "Agents Mac", machine: "laptop" }],
        "PC",
      ),
    ).toEqual([]);
  });
});

describe("mention searches", () => {
  it.each([false, true])(
    "searches files and linked threads only outside the personal fork (%s)",
    (personalFork) => {
      const environmentId = EnvironmentId.make("local");
      const linked = EnvironmentId.make("linked");
      expect(
        resolveComposerMentionSearch({
          personalFork,
          trigger: { kind: "path", query: "wo" },
          environmentId,
          projectCwd: "/project",
          linkedEnvironments: new Map([[linked, "Linked"]]),
        }),
      ).toEqual(
        personalFork
          ? { cwd: null, query: null, environmentIds: [] }
          : { cwd: "/project", query: "wo", environmentIds: [environmentId, linked] },
      );
    },
  );
});

it("inserts the first ranked skill for both personal skill triggers", () => {
  const ranked = rankSlashSkillItems(
    [
      {
        id: "skill:guide",
        type: "skill" as const,
        label: "Guide",
        description: "Workstation notes",
        skill: { name: "guide", path: "/skills/guide", enabled: true },
      },
      {
        id: "skill:workstation",
        type: "skill" as const,
        label: "Workstation",
        description: "Machine setup",
        skill: { name: "workstation", path: "/skills/workstation", enabled: true },
      },
    ],
    "wo",
  );
  const item = ranked[0];
  if (!item) throw new Error("Expected a default skill");
  for (const draftMessage of ["/wo", "$wo"]) {
    expect(
      resolveComposerCommandSelection({
        draftMessage,
        trigger: { rangeStart: 0, rangeEnd: 3 },
        item,
      }),
    ).toEqual({ text: "$workstation ", cursor: 13 });
  }
});

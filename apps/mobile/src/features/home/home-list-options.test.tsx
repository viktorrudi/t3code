import { type EnvironmentId, ProjectId } from "@t3tools/contracts";
import { act, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const harness = vi.hoisted(() => ({ saved: [] as unknown[] }));

vi.mock("../../state/preferences", () => ({ saveMobilePreferences: {} }));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => async (value: unknown) => {
    harness.saved.push(value);
    return { _tag: "Success", value: undefined };
  },
}));

import {
  HomeListOptionsProvider,
  useHomeListOptions,
  useSensoneoFilter,
} from "./home-list-options";

const ENVIRONMENT = "env-1" as EnvironmentId;
const SECOND = "env-2" as EnvironmentId;
const AVAILABLE = new Set([ENVIRONMENT, SECOND]);

it("saves the scope from every update made in one event", async () => {
  harness.saved = [];
  let controls: ReturnType<typeof useHomeListOptions> | undefined;
  let filter: ReturnType<typeof useSensoneoFilter> | undefined;
  function Probe() {
    const category = useSensoneoFilter();
    const result = useHomeListOptions(AVAILABLE, [
      {
        environmentId: ENVIRONMENT,
        id: ProjectId.make("scratch"),
        title: "No project",
        workspaceRoot: "/w/scratch",
        isScratch: true,
        repositoryIdentity: null,
        defaultModelSelection: null,
        scripts: [],
        createdAt: "2026-06-01T00:00:00.000Z",
        updatedAt: "2026-06-01T00:00:00.000Z",
      },
    ]);
    useLayoutEffect(() => {
      controls = result;
      filter = category;
    });
    return null;
  }

  const root = createRoot(document.createElement("div"));
  await act(async () =>
    root.render(
      <HomeListOptionsProvider
        projectGroupingMode="repository"
        savedFilters={{
          environmentIds: [ENVIRONMENT],
          projectKeys: ["project-1", "env-1:/w/scratch"],
        }}
      >
        <Probe />
      </HomeListOptionsProvider>,
    ),
  );
  act(() => {
    controls!.setSelectedProjectKey(controls!.selectedProjectKeys[0]!);
    filter!.cycle();
    controls!.setSelectedEnvironmentId(SECOND);
    controls!.setSelectedProjectKey("project-2");
  });

  expect(harness.saved.at(-1)).toEqual({
    threadListFilters: {
      sensoneoFilter: "only",
      environmentIds: [ENVIRONMENT, SECOND],
      projectKeys: ["project-1", "project-2"],
    },
  });
  act(() => {
    controls!.setSelectedEnvironmentId(ENVIRONMENT);
    controls!.setSelectedProjectKey("project-2");
    controls!.setSelectedProjectKey("project-3");
  });
  expect(controls!.options.selectedEnvironmentIds).toEqual([SECOND]);
  expect(controls!.options.selectedProjectKeys).toEqual(["project-1", "project-3"]);
  act(() => {
    controls!.setSelectedEnvironmentId(null);
    controls!.setSelectedProjectKey(null);
  });
  expect(harness.saved.at(-1)).toEqual({
    threadListFilters: { sensoneoFilter: "only", environmentIds: [], projectKeys: [] },
  });
  act(() => root.unmount());
});

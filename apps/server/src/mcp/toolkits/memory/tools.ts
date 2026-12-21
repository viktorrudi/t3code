import {
  MemoryEntryId,
  MemoryKind,
  MemoryScope,
  OrchestratorMcpFailure,
  TrimmedNonEmptyString,
  clampedPositiveInt,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";
import * as MemoryStore from "../../../memory/MemoryStore.ts";
import * as ProjectEnrichment from "../../../project/ProjectEnrichmentService.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as ProviderRegistry from "../../../provider/ProviderRegistry.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    MemoryStore.MemoryStore,
    ProjectService.ProjectService,
    ProjectEnrichment.ProjectEnrichmentService,
    ProviderRegistry.ProviderRegistry,
  ],
};
export const MemoryToolkit = Toolkit.make(
  Tool.make("memory_search", {
    ...shared,
    description:
      "Find approved notes and rules for this thread's project and environment by keyword.",
    parameters: Schema.Struct({
      query: TrimmedNonEmptyString,
      limit: Schema.optionalKey(clampedPositiveInt(20)),
    }),
    success: Schema.Array(
      Schema.Struct({
        id: MemoryEntryId,
        kind: MemoryKind,
        scope: Schema.String,
        text: Schema.String,
        why: Schema.optionalKey(Schema.String),
      }),
    ),
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients),
  Tool.make("memory_suggest", {
    ...shared,
    description:
      "Propose a lasting user decision for review. Default note, rule for standing instructions. Set allProjects for domain-wide decisions. Never include secrets. Only the user can activate it.",
    parameters: Schema.Struct({
      text: TrimmedNonEmptyString.check(Schema.isMaxLength(1000)),
      why: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(500))),
      kind: Schema.optionalKey(MemoryKind),
      allProjects: Schema.optionalKey(Schema.Boolean),
    }),
    success: Schema.Struct({ id: MemoryEntryId, target: Schema.optionalKey(MemoryScope) }),
  })
    .annotate(Tool.Destructive, false)
    .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients),
);

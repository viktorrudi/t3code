import type { ProjectId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as ProjectEnrichment from "../project/ProjectEnrichmentService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as MemoryStore from "./MemoryStore.ts";

export const resolve = Effect.fn("MemorySession.resolve")(function* (
  projectId: ProjectId,
  provider: string,
  instance: string,
) {
  const projects = yield* ProjectService.ProjectService;
  const enrichment = yield* ProjectEnrichment.ProjectEnrichmentService;
  const project = yield* projects.getById(projectId);
  if (Option.isNone(project)) return { title: "", repositoryKey: null, provider, instance };
  const identity =
    project.value.repositoryIdentity ??
    (yield* enrichment.readRepositoryIdentity(project.value.workspaceRoot));
  return {
    title: project.value.title,
    repositoryKey: identity?.canonicalKey ?? null,
    provider,
    instance,
  };
});

export class Instructions extends Context.Reference<
  (projectId: ProjectId, driver: string, instance: string) => Effect.Effect<string | null>
>("t3/memory/Instructions", {
  defaultValue: () => () => Effect.succeed(null),
}) {}

export const layer = Layer.effect(
  Instructions,
  Effect.gen(function* () {
    const store = yield* MemoryStore.MemoryStore;
    const projects = yield* ProjectService.ProjectService;
    const enrichment = yield* ProjectEnrichment.ProjectEnrichmentService;
    return Effect.fn("MemorySession.instructions")(
      function* (projectId: ProjectId, driver: string, instance: string) {
        const query = yield* resolve(projectId, driver, instance).pipe(
          Effect.provideService(ProjectService.ProjectService, projects),
          Effect.provideService(ProjectEnrichment.ProjectEnrichmentService, enrichment),
        );
        return yield* store.instructionsFor(query);
      },
      Effect.catchCause((cause) =>
        Effect.logWarning("Shared memory unavailable", { cause }).pipe(Effect.as(null)),
      ),
    );
  }),
);

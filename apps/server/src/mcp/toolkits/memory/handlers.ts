import * as Effect from "effect/Effect";
import * as MemorySession from "../../../memory/MemorySession.ts";
import * as MemoryStore from "../../../memory/MemoryStore.ts";
import * as ProviderRegistry from "../../../provider/ProviderRegistry.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { readCaller, unavailable } from "../../threadAccess.ts";
import { MemoryToolkit } from "./tools.ts";

const session = Effect.gen(function* () {
  const { caller, scope } = yield* readCaller();
  if (!caller || !scope.thread) return yield* unavailable();
  const instance = scope.thread.providerInstanceId;
  const providers = yield* (yield* ProviderRegistry.ProviderRegistry).getProviders;
  const driver = providers.find((p) => p.instanceId === instance)?.driver ?? instance;
  const query = yield* MemorySession.resolve(caller.projectId, driver, instance).pipe(
    Effect.mapError(unavailable),
  );
  return {
    query,
    sourceThread: { environmentId: scope.environmentId, threadId: scope.thread.threadId },
  };
});

export const layer = McpToolAccess.toLayer(MemoryToolkit, {
  memory_search: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const store = yield* MemoryStore.MemoryStore;
      return yield* store
        .search({ session: (yield* session).query, query: input.query, limit: input.limit ?? 8 })
        .pipe(Effect.mapError(unavailable));
    }),
  ),
  memory_suggest: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const store = yield* MemoryStore.MemoryStore;
      const { query, sourceThread } = yield* session;
      return yield* store
        .suggest({
          session: query,
          sourceThread,
          text: input.text,
          kind: input.kind ?? "note",
          projectWide: input.allProjects ?? false,
          ...(input.why === undefined ? {} : { why: input.why }),
        })
        .pipe(Effect.mapError(unavailable));
    }),
  ),
});

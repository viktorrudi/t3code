import { assert, it } from "@effect/vitest";
import { vi } from "vite-plus/test";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  EnvironmentId,
  type AuthSessionState,
  type SharedThreadGroupsSnapshot,
} from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { Atom, AtomRegistry, AsyncResult } from "effect/reactivity";
import { EnvironmentRegistry } from "../connection/registry.ts";
import type { EnvironmentPresentation } from "../connection/presentation.ts";
import type { RpcSession } from "../rpc/session.ts";
import type { createEnvironmentSessionAtoms } from "./session.ts";
import { createSharedThreadGroupsState } from "./sharedThreadGroups.ts";

const fixture = vi.hoisted(() => ({
  atoms: null as unknown as ReturnType<typeof createEnvironmentSessionAtoms>,
  stream: null as unknown as Stream.Stream<readonly [RpcSession, SharedThreadGroupsSnapshot]>,
}));
vi.mock("./session.ts", async (original) => ({
  ...(await original<typeof import("./session.ts")>()),
  createEnvironmentSessionAtoms: () => fixture.atoms,
}));
vi.mock("../rpc/client.ts", async (original) => ({
  ...(await original<typeof import("../rpc/client.ts")>()),
  subscribeDynamicWithSession: () => fixture.stream,
}));

it.effect(
  "enables edits after an open stream emits, and requires a fresh snapshot after reconnect",
  () =>
    Effect.gen(function* () {
      const id = EnvironmentId.make("authority");
      const session = {} as RpcSession;
      const replacement = {} as RpcSession;
      const grant: AuthSessionState = {
        authenticated: true,
        auth: {
          policy: "remote-reachable",
          bootstrapMethods: [],
          sessionMethods: [],
          sessionCookieName: "test",
        },
        scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
        permissions: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
      };
      const permissions = Atom.make(AsyncResult.success(grant));
      const transport = Atom.make(AsyncResult.success(Option.some(session)));
      fixture.atoms = {
        sessionStateAtom: () => permissions,
        transportSessionAtom: () => transport,
      } as unknown as ReturnType<typeof createEnvironmentSessionAtoms>;
      const snapshot = { revision: 1, groups: [] };
      fixture.stream = Stream.concat(Stream.make([session, snapshot] as const), Stream.never);
      const runtime = Atom.runtime(
        Layer.succeed(EnvironmentRegistry, {
          followStream: (_id: EnvironmentId, stream: Stream.Stream<unknown>) => stream,
        } as unknown as EnvironmentRegistry["Service"]),
      );
      const presentation = {
        connection: { phase: "connected", error: null, traceId: null },
        serverConfig: {
          environment: { capabilities: { sharedThreadGroups: true } },
          settings: { threadGroupsAuthorityEnvironmentId: id },
        },
      } as EnvironmentPresentation;
      const presentations = Atom.make<ReadonlyMap<EnvironmentId, EnvironmentPresentation>>(
        new Map([[id, presentation]]),
      );
      const shared = createSharedThreadGroupsState(runtime, presentations);
      const registry = AtomRegistry.make();
      yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
      const ready = yield* Deferred.make<void>();
      registry.subscribe(
        shared.stateAtom,
        (state) => {
          if (state.editable) Deferred.doneUnsafe(ready, Effect.void);
        },
        { immediate: true },
      );
      yield* Deferred.await(ready);
      assert.deepStrictEqual(registry.get(shared.stateAtom).snapshot, snapshot);
      registry.set(transport, AsyncResult.success(Option.some(replacement)));
      assert.strictEqual(registry.get(shared.stateAtom).editable, false);
      assert.deepStrictEqual(registry.get(shared.stateAtom).snapshot, snapshot);
      registry.set(
        presentations,
        new Map([
          [id, { ...presentation, connection: { ...presentation.connection, phase: "offline" } }],
        ]),
      );
      assert.strictEqual(registry.get(shared.stateAtom).editable, false);
      assert.deepStrictEqual(registry.get(shared.stateAtom).snapshot, snapshot);
      registry.set(permissions, AsyncResult.success({ ...grant, scopes: [], permissions: [] }));
      assert.strictEqual(registry.get(shared.stateAtom).snapshot, null);
    }),
);

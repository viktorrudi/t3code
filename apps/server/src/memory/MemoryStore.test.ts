import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as Layer from "effect/Layer";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as MemoryStore from "./MemoryStore.ts";

const environment = Layer.mock(ServerEnvironment.ServerEnvironment)({
  getDescriptor: Effect.succeed({
    environmentId: EnvironmentId.make("memory-test"),
    label: "Test",
    platform: { os: "linux", arch: "x64" },
    serverVersion: "0.0.0",
    capabilities: { repositoryIdentity: false },
  }),
});

it.live(
  "keeps suggestions out of sessions until approved, checks revisions, keeps every rule past the budget, and moves files on reclassification",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const root = yield* fs.makeTempDirectoryScoped();
      yield* fs.writeFileString(root + "/projects.json", '{"version":1,"projects":[]}');
      const git = yield* ProcessRunner.ProcessRunner;
      yield* git.run({ command: "git", args: ["init", root] });
      yield* git.run({
        command: "git",
        args: [
          "-C",
          root,
          "-c",
          "user.name=Test",
          "-c",
          "user.email=test@example.invalid",
          "commit",
          "--allow-empty",
          "-m",
          "Init",
        ],
      });
      yield* Effect.gen(function* () {
        const store = yield* MemoryStore.MemoryStore;
        yield* fs.makeDirectory(root + "/.git/store-sync");
        yield* fs.writeFileString(root + "/.git/store-sync/stalled-since", "1700000000\n");
        const initial = yield* store.snapshot;
        expect(initial.sync?.stalledSince).toBe("2023-11-14T22:13:20.000Z");
        expect(initial.sync?.pendingChanges).toBe(1);
        const settings = yield* ServerSettings.ServerSettingsService;
        const copy = yield* fs.makeTempDirectoryScoped();
        yield* fs.copyFile(root + "/projects.json", copy + "/projects.json");
        yield* settings.updateSettings({ memoryStorePath: copy });
        const peer = yield* store.snapshot;
        expect(peer.contentRevision).toEqual(initial.contentRevision);
        expect(peer.revision).not.toEqual(initial.revision);
        yield* settings.updateSettings({ memoryStorePath: root });
        const project = yield* store.edit({
          expectedRevision: initial.revision,
          edit: {
            type: "bindProject",
            domain: "work",
            slug: "app",
            title: "App",
            repository: "host/app",
          },
        });
        const session = {
          provider: "codex",
          title: "A different title",
          repositoryKey: "host/app",
        };
        const sourceThread = {
          environmentId: EnvironmentId.make("memory-test"),
          threadId: ThreadId.make("thread:example"),
        };
        const { id, target } = yield* store.suggest({
          session,
          text: "Use the staging database.",
          kind: "rule",
          projectWide: false,
          sourceThread,
        });
        expect(target).toBe("work/app");
        expect(yield* store.instructionsFor(session)).toBeNull();
        const search = store.search({ session, query: "staging", limit: 5 });
        expect(yield* search).toEqual([]);
        const accept = { type: "accept", id, scope: "work/app", kind: "rule" } as const;
        expect(
          (yield* store
            .edit({ expectedRevision: project.revision, edit: accept })
            .pipe(Effect.flip)).reason,
        ).toBe("conflict");
        const pending = yield* store.snapshot;
        expect(pending.entries[0]).toMatchObject({ status: "pending", source: "agent" });
        const active = yield* store.edit({ expectedRevision: pending.revision, edit: accept });
        expect(active.entries[0]?.sourceThread).toEqual(sourceThread);
        const summary = yield* Stream.runHead(store.changes(true)).pipe(
          Effect.map(Option.getOrThrow),
        );
        expect(summary.entries).toEqual([]);
        expect(summary.projects).toEqual([]);
        expect(summary.contentRevision).toEqual(active.contentRevision);
        expect(summary.contentRevision).not.toEqual(pending.contentRevision);
        expect(yield* fs.exists(root + "/inbox/" + id + ".md")).toBe(false);
        const approved = yield* store.instructionsFor(session);
        expect(approved).toContain("Use the staging database.");
        for (const provider of ["claudeAgent", "cursor", "acp"]) {
          expect(yield* store.instructionsFor({ ...session, provider })).toBe(approved);
        }
        expect(yield* store.instructionsFor({ ...session, repositoryKey: null })).toBeNull();
        let crowded = active;
        for (let index = 0; index < 6; index++) {
          crowded = yield* store.edit({
            expectedRevision: crowded.revision,
            edit: {
              type: "create",
              kind: "rule",
              scope: "work/app",
              text: index + "界".repeat(999),
            },
          });
        }
        const full = yield* store.instructionsFor(session);
        expect(new TextEncoder().encode(full ?? "").length).toBeGreaterThan(
          crowded.ruleBudgetBytes,
        );
        const note = yield* store.edit({
          expectedRevision: crowded.revision,
          edit: { type: "update", id, scope: "work/_all", kind: "note" },
        });
        expect(yield* fs.exists(root + "/work/app/" + id + ".md")).toBe(false);
        expect(yield* store.instructionsFor(session)).not.toContain("staging database");
        expect(yield* search).toMatchObject([{ id, kind: "note" }]);
        yield* store.edit({
          expectedRevision: note.revision,
          edit: { type: "update", id, status: "retired" },
        });
        expect(yield* search).toEqual([]);
        const unbound = { ...session, repositoryKey: null };
        for (const projectWide of [true, false]) {
          const suggestion = yield* store.suggest({
            session: unbound,
            projectWide,
            sourceThread,
            kind: "rule",
            text: "Private decision " + projectWide,
          });
          expect(suggestion.target).toBeUndefined();
          expect(
            (yield* store.snapshot).entries.find((item) => item.id === suggestion.id)?.target,
          ).toBeUndefined();
        }
        const current = yield* store.snapshot;
        const clean = yield* store.edit({
          expectedRevision: current.revision,
          edit: {
            type: "create",
            kind: "rule",
            scope: "personal/_all",
            text: "Keep responses short.",
          },
        });
        const duplicatePath = root + "/personal/_all/" + id + ".md";
        const originalPath = root + "/work/_all/" + id + ".md";
        const contents = yield* fs.readFileString(originalPath);
        yield* fs.writeFileString(
          duplicatePath,
          contents.replace("status: retired", "status: active"),
        );
        const merged = yield* store.snapshot;
        expect(merged.available).toBe(true);
        expect(merged.invalid.map((item) => item.path).sort()).toEqual([
          "personal/_all/" + id + ".md",
          "work/_all/" + id + ".md",
        ]);
        expect(merged.entries.some((item) => item.id === id)).toBe(false);
        expect(yield* store.instructionsFor(session)).toContain("Keep responses short.");
        expect(yield* store.search({ session: unbound, query: "staging", limit: 5 })).toEqual([]);
        yield* fs.remove(duplicatePath);
        yield* fs.writeFileString(root + "/.sync-blocked", "Conflict");
        expect(
          (yield* store
            .edit({
              expectedRevision: clean.revision,
              edit: { type: "update", id, status: "active" },
            })
            .pipe(Effect.flip)).reason,
        ).toBe("unavailable");
        expect(
          (yield* store
            .suggest({ session, projectWide: false, sourceThread, kind: "note", text: "Blocked" })
            .pipe(Effect.flip)).reason,
        ).toBe("unavailable");
        expect((yield* store.snapshot).revision).toEqual(clean.revision);
        yield* fs.remove(root + "/.sync-blocked");
        const linked = yield* fs.makeTempDirectoryScoped();
        yield* git.run({
          command: "git",
          args: ["-C", root, "worktree", "add", "--detach", linked, "HEAD"],
        });
        yield* fs.copyFile(root + "/projects.json", linked + "/projects.json");
        const gitDir = (yield* git.run({
          command: "git",
          args: ["-C", linked, "rev-parse", "--absolute-git-dir"],
        })).stdout.trim();
        yield* fs.writeFileString(gitDir + "/FETCH_HEAD", "test");
        yield* settings.updateSettings({ memoryStorePath: linked });
        expect((yield* store.snapshot).sync?.hubExchangedAt).toBeTruthy();
      }).pipe(
        Effect.provide(
          MemoryStore.layer.pipe(
            Layer.provide(environment),
            Layer.provideMerge(ServerSettings.layerTest({ memoryStorePath: root })),
          ),
        ),
      );
    }).pipe(
      Effect.scoped,
      Effect.provide(
        ProcessRunner.layer.pipe(
          Layer.provideMerge(Layer.merge(NodeServices.layer, NodeCrypto.layer)),
        ),
      ),
    ),
);

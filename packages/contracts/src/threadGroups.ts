import * as Schema from "effect/Schema";

import { ProjectId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ScopedThreadRef } from "./environment.ts";
import { TextGenerationError } from "./git.ts";

/** Title generation uses the selected project’s provider and instructions. */
export const ThreadGroupTitleInput = Schema.Struct({
  /** Picks the cwd, title instructions, and text generation model. */
  projectId: ProjectId,
  threadTitles: Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(500))).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(50),
  ),
});
export type ThreadGroupTitleInput = typeof ThreadGroupTitleInput.Type;

export const ThreadGroupTitleResult = Schema.Struct({ title: Schema.String });
export type ThreadGroupTitleResult = typeof ThreadGroupTitleResult.Type;

export class ThreadGroupTitleError extends Schema.TaggedError<ThreadGroupTitleError>()(
  "ThreadGroupTitleError",
  {
    detail: Schema.String,
    cause: Schema.optional(Schema.Union([TextGenerationError, Schema.Defect()])),
  },
) {
  override get message(): string {
    return this.detail;
  }
}

export const SharedThreadGroup = Schema.Struct({
  id: TrimmedNonEmptyString,
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(500)),
  titleEdited: Schema.Boolean,
  members: Schema.Array(ScopedThreadRef).check(Schema.isMaxLength(500)),
});
export type SharedThreadGroup = typeof SharedThreadGroup.Type;
export const SharedThreadGroupsSnapshot = Schema.Struct({
  revision: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  groups: Schema.Array(SharedThreadGroup).check(Schema.isMaxLength(500)),
});
export type SharedThreadGroupsSnapshot = typeof SharedThreadGroupsSnapshot.Type;

export const SharedThreadGroupEdit = Schema.Union([
  Schema.Struct({ type: Schema.Literal("put"), group: SharedThreadGroup }),
  Schema.Struct({ type: Schema.Literal("delete"), id: TrimmedNonEmptyString }),
  Schema.Struct({ type: Schema.Literal("order"), ids: Schema.Array(TrimmedNonEmptyString) }),
]);
export type SharedThreadGroupEdit = typeof SharedThreadGroupEdit.Type;
export const SharedThreadGroupsEditInput = Schema.Struct({
  expectedRevision: Schema.Int,
  edits: Schema.Array(SharedThreadGroupEdit).check(Schema.isMaxLength(1000)),
});
export type SharedThreadGroupsEditInput = typeof SharedThreadGroupsEditInput.Type;
export const SharedThreadGroupsImportInput = Schema.Struct({
  sourceId: TrimmedNonEmptyString,
  groups: Schema.Array(SharedThreadGroup).check(Schema.isMaxLength(500)),
});
export type SharedThreadGroupsImportInput = typeof SharedThreadGroupsImportInput.Type;
export const SharedThreadGroupsImportResult = Schema.Struct({
  snapshot: SharedThreadGroupsSnapshot,
  conflicts: Schema.Array(TrimmedNonEmptyString),
  groupIds: Schema.Record(Schema.String, Schema.String),
});
export type SharedThreadGroupsImportResult = typeof SharedThreadGroupsImportResult.Type;
export class SharedThreadGroupsError extends Schema.TaggedError<SharedThreadGroupsError>()(
  "SharedThreadGroupsError",
  {
    reason: Schema.Literals(["unavailable", "conflict", "invalid", "storage"]),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "unavailable":
        return "Connect to the configured shared groups environment.";
      case "conflict":
        return "Shared groups changed on another device. Refresh and try again.";
      case "invalid":
        return "The group change contains duplicate groups or members.";
      case "storage":
        return "Shared groups could not be saved.";
    }
  }
}

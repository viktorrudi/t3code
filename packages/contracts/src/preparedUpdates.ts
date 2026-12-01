import * as Schema from "effect/Schema";
import { EnvironmentId } from "./baseSchemas.ts";

const Digest = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/));
const Commit = Schema.String.check(Schema.isPattern(/^[a-f0-9]{40}$/));
export const PreparedUpdateOffer = Schema.Struct({
  offerId: Schema.NonEmptyString,
  environmentId: EnvironmentId,
  sourceCommit: Commit,
  upstreamCommit: Commit,
  upstreamTag: Schema.NonEmptyString,
  adapterId: Schema.Literals(["source-macos", "packaged-macos", "container"]),
  platform: Schema.NonEmptyString,
  arch: Schema.NonEmptyString,
  artifactPath: Schema.NonEmptyString,
  artifactSha256: Digest,
  previousFingerprint: Schema.NonEmptyString,
  targetFingerprint: Schema.NonEmptyString,
  verification: Schema.NonEmptyString,
});
export type PreparedUpdateOffer = typeof PreparedUpdateOffer.Type;
export const PreparedUpdatePhase = Schema.Literals([
  "waiting-for-idle",
  "installing",
  "verifying",
  "installed",
  "cancelled",
  "failed",
  "rolled-back",
]);
export const PreparedUpdateOperation = Schema.Struct({
  operationId: Schema.NonEmptyString,
  offerId: Schema.NonEmptyString,
  manifestSha256: Digest,
  environmentId: EnvironmentId,
  sourceCommit: Commit,
  phase: PreparedUpdatePhase,
  requestedAt: Schema.String,
  handoffExpiresAt: Schema.NullOr(Schema.Number),
  message: Schema.NullOr(Schema.String),
});
export type PreparedUpdateOperation = typeof PreparedUpdateOperation.Type;
export const PreparedMobileRelease = Schema.Struct({
  hostSourceCommit: Commit,
  sourceCommit: Commit,
  stage: Schema.Literals([
    "source-prepared",
    "archive-verified",
    "upload-accepted",
    "testflight-available",
    "device-installed",
  ]),
  version: Schema.NonEmptyString,
  buildNumber: Schema.NonEmptyString,
  receiptPath: Schema.NonEmptyString,
  expiresAt: Schema.optionalKey(Schema.String),
});
export const PreparedUpdateStatus = Schema.Struct({
  offer: Schema.NullOr(PreparedUpdateOffer),
  manifestSha256: Schema.NullOr(Digest),
  operation: Schema.NullOr(PreparedUpdateOperation),
  adapterReady: Schema.Boolean,
  canCancel: Schema.Boolean,
  mobileRelease: Schema.NullOr(PreparedMobileRelease),
  blockers: Schema.Int,
});
export type PreparedUpdateStatus = typeof PreparedUpdateStatus.Type;
export const PreparedUpdateRequest = Schema.Struct({
  offerId: Schema.String,
  manifestSha256: Digest,
});
export const PreparedUpdateCancel = Schema.Struct({ operationId: Schema.String });
export const PreparedUpdateReceipt = Schema.Struct({
  ...PreparedUpdateOperation.fields,
  previousFingerprint: Schema.NonEmptyString,
  targetFingerprint: Schema.NonEmptyString,
  observedFingerprint: Schema.NonEmptyString,
});
export class PreparedUpdateError extends Schema.TaggedError<PreparedUpdateError>()(
  "PreparedUpdateError",
  {
    message: Schema.String,
  },
) {}

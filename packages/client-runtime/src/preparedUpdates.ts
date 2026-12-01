import type { EnvironmentId, PreparedUpdateStatus } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";

export function preparedUpdateView<E>(
  status: AsyncResult.AsyncResult<PreparedUpdateStatus, E>,
  environmentId: EnvironmentId,
  connected: boolean,
) {
  const value = AsyncResult.getOrElse(status, () => null);
  const offer = value?.offer?.environmentId === environmentId ? value.offer : null;
  const operation = value?.operation;
  const currentOperation =
    operation?.environmentId === environmentId &&
    (offer
      ? operation.offerId === offer.offerId &&
        operation.sourceCommit === offer.sourceCommit &&
        operation.manifestSha256 === value?.manifestSha256
      : value?.offer === null && value.manifestSha256 === null)
      ? operation
      : null;
  const phase = currentOperation?.phase;
  const busy = phase === "waiting-for-idle" || phase === "installing" || phase === "verifying";
  const requestInput =
    offer && value?.manifestSha256
      ? { offerId: offer.offerId, manifestSha256: value.manifestSha256 }
      : null;
  const cancelInput =
    value?.canCancel && currentOperation ? { operationId: currentOperation.operationId } : null;
  const action = cancelInput
    ? "cancel"
    : requestInput && !busy && phase !== "installed"
      ? "request"
      : null;
  const recoveryNeeded =
    (phase === "installing" || phase === "verifying") && !!currentOperation?.message;
  const available = connected && AsyncResult.isSuccess(status) && !status.waiting;
  return {
    value,
    offer,
    operation: currentOperation,
    phase,
    action,
    requestInput,
    cancelInput,
    state: !connected
      ? "offline"
      : AsyncResult.isFailure(status)
        ? "unavailable"
        : AsyncResult.isInitial(status)
          ? "checking"
          : recoveryNeeded
            ? "unavailable"
            : phase && phase !== "cancelled"
              ? phase
              : offer
                ? value?.adapterReady
                  ? "ready"
                  : "unsupported"
                : "empty",
    canRequest:
      available &&
      offer !== null &&
      value?.manifestSha256 != null &&
      value.adapterReady &&
      !busy &&
      phase !== "installed",
    canCancel: available && cancelInput !== null,
  };
}

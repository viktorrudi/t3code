import { useAtomValue } from "@effect/atom-react";
import { preparedUpdateView } from "@t3tools/client-runtime/prepared-updates";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useState } from "react";
import { m } from "../../i18n/messages";
import { type EnvironmentId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { View } from "react-native";
import { AppText } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSection } from "./components/SettingsSection";

export function PreparedUpdateSection({
  environmentId,
  connected,
}: {
  readonly environmentId: EnvironmentId;
  readonly connected: boolean;
}) {
  const gt = useGT();
  const status = useAtomValue(serverEnvironment.preparedUpdateStatus({ environmentId, input: {} }));
  const canInstall = useAtomValue(
    serverEnvironment.requestPreparedUpdate.permissionAtom(environmentId),
  );
  const request = useAtomCommand(serverEnvironment.requestPreparedUpdate);
  const cancel = useAtomCommand(serverEnvironment.cancelPreparedUpdate);
  const [actionPending, setActionPending] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const view = preparedUpdateView(status, environmentId, connected);
  const { value, offer, operation } = view;
  const runAction = async (action: "request" | "cancel") => {
    if (actionPending) return;
    if (action === "request" && !view.canRequest) return;
    if (action === "cancel" && !view.canCancel) return;
    const requestInput = view.requestInput;
    const cancelInput = view.cancelInput;
    const invoke =
      action === "cancel"
        ? cancelInput && (() => cancel({ environmentId: environmentId, input: cancelInput }))
        : requestInput && (() => request({ environmentId: environmentId, input: requestInput }));
    if (!invoke) return;
    setActionPending(true);
    setActionError(null);
    const result = await invoke();
    setActionPending(false);
    if (AsyncResult.isFailure(result)) {
      setActionError(
        thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt("Update failed"),
      );
    }
  };
  return (
    <SettingsSection title={gt("Prepared T3 update")}>
      <View className="gap-1 p-4">
        {offer ? (
          <AppText>
            {offer.upstreamTag} · {offer.sourceCommit.slice(0, 10)}
          </AppText>
        ) : operation ? (
          <AppText>{operation.sourceCommit.slice(0, 10)}</AppText>
        ) : null}
        <AppText className="text-sm text-foreground-muted">
          {view.state === "offline"
            ? gt("Offline")
            : view.state === "unavailable"
              ? gt("Update status unavailable")
              : view.state === "checking"
                ? gt("Checking…")
                : view.state === "waiting-for-idle"
                  ? gt("Waiting for idle: {count} blockers", { count: value?.blockers ?? 0 })
                  : view.state === "installing"
                    ? gt("Installing update…")
                    : view.state === "verifying"
                      ? gt("Verifying update…")
                      : view.state === "installed"
                        ? gt("Installed")
                        : view.state === "failed"
                          ? gt("Update failed")
                          : view.state === "rolled-back"
                            ? gt("Rolled back")
                            : view.state === "ready"
                              ? gt("Ready to install")
                              : view.state === "unsupported"
                                ? gt("Platform installer unavailable")
                                : gt("No prepared update")}
        </AppText>
        {value?.mobileRelease ? (
          <AppText className="text-sm text-foreground-muted">
            {gt("Personal iOS {version} ({build}): {stage}", {
              version: value.mobileRelease.version,
              build: value.mobileRelease.buildNumber,
              stage:
                value.mobileRelease.stage === "testflight-available"
                  ? gt("Available in TestFlight")
                  : value.mobileRelease.stage === "device-installed"
                    ? gt("Device installation verified")
                    : value.mobileRelease.stage === "upload-accepted"
                      ? gt("Upload accepted")
                      : value.mobileRelease.stage === "archive-verified"
                        ? gt("Archive verified")
                        : gt("Source prepared"),
            })}
          </AppText>
        ) : null}
        {operation?.message ? <AppText>{operation.message}</AppText> : null}
        {actionError ? <AppText accessibilityRole="alert">{actionError}</AppText> : null}
      </View>
      {view.action === "cancel" ? (
        <ListActionRow
          icon="xmark.circle.fill"
          label={gt("Cancel update")}
          disabled={!canInstall || !view.canCancel || actionPending}
          onPress={() => void runAction("cancel")}
        />
      ) : view.action === "request" ? (
        <ListActionRow
          icon="arrow.down.circle"
          label={gt("Install when idle")}
          disabled={!canInstall || !view.canRequest || actionPending}
          onPress={() => void runAction("request")}
        />
      ) : null}
    </SettingsSection>
  );
}

import { useAtomValue } from "@effect/atom-react";
import { type EnvironmentId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { T, useGT } from "gt-react-native";
import { View } from "react-native";
import { AppText } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSection } from "./components/SettingsSection";

export function PreparedUpdateSection({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const status = useAtomValue(serverEnvironment.preparedUpdateStatus({ environmentId, input: {} }));
  const canInstall = useAtomValue(
    serverEnvironment.requestPreparedUpdate.permissionAtom(environmentId),
  );
  const request = useAtomCommand(serverEnvironment.requestPreparedUpdate);
  const cancel = useAtomCommand(serverEnvironment.cancelPreparedUpdate);
  const value = AsyncResult.getOrElse(status, () => null);
  const offer = value?.offer;
  const digest = value?.manifestSha256;
  let operation = value?.operation;
  if (value && operation && operation.manifestSha256 !== value.manifestSha256)
    operation = undefined;
  const phase = operation?.phase;
  const busy = phase === "waiting-for-idle" || phase === "installing" || phase === "verifying";
  return (
    <SettingsSection title={gt("Prepared T3 update")}>
      <View className="gap-1 p-4">
        <AppText>
          {offer
            ? `${offer.upstreamTag} · ${offer.sourceCommit.slice(0, 10)}`
            : gt("No prepared update")}
        </AppText>
        <AppText className="text-sm text-foreground-muted">
          {phase === "waiting-for-idle"
            ? gt("Waiting for idle: {count} blockers", { count: value?.blockers ?? 0 })
            : phase === "installing"
              ? gt("Installing update…")
              : phase === "verifying"
                ? gt("Verifying update…")
                : phase === "installed"
                  ? gt("Installed")
                  : phase === "failed"
                    ? gt("Update failed")
                    : phase === "rolled-back"
                      ? gt("Rolled back")
                      : value?.adapterReady
                        ? gt("Ready to install")
                        : gt("Platform installer unavailable")}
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
        {AsyncResult.isFailure(status) ? (
          <AppText>
            <T>Update status unavailable</T>
          </AppText>
        ) : null}
      </View>
      {(phase === "waiting-for-idle" || value?.canCancel) && operation ? (
        <ListActionRow
          icon="xmark.circle.fill"
          label={gt("Cancel update")}
          disabled={!canInstall}
          onPress={() =>
            void cancel({ environmentId, input: { operationId: operation.operationId } })
          }
        />
      ) : offer && digest && !busy && phase !== "installed" ? (
        <ListActionRow
          icon="arrow.down.circle"
          label={gt("Install when idle")}
          disabled={!canInstall || !value?.adapterReady}
          onPress={() =>
            void request({
              environmentId,
              input: { offerId: offer.offerId, manifestSha256: digest },
            })
          }
        />
      ) : null}
    </SettingsSection>
  );
}

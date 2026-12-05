import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { requireOptionalNativeModule } from "expo";
import { useState, useSyncExternalStore } from "react";
import { Linking } from "react-native";
import { useGT } from "gt-react-native";
import * as Dialog from "../../components/ui/Dialog";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { AppText } from "../../components/ui/AppText";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { SettingsSection } from "../settings/components/SettingsSection";
import { SettingsRow } from "../settings/components/SettingsRow";
import { SettingsSwitchRow } from "../settings/components/SettingsSwitchRow";
import { ENVIRONMENT_MACHINE_SYMBOLS } from "../../components/EnvironmentMachineSymbol";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import {
  setPersonalLiveActivity,
  connectPersonalPush,
  disconnectPersonalPush,
  forgetPersonalPush,
  getPersonalPushState,
  refreshPersonalPush,
  setPersonalPushAlerts,
  setPersonalPushPreview,
  subscribePersonalPush,
} from "./registration";

export function PersonalPushSettings() {
  const gt = useGT();
  const [watchError, setWatchError] = useState<string | null>(null);
  const state = useSyncExternalStore(subscribePersonalPush, getPersonalPushState);
  const machines = useAtomValue(threadListEnvironmentsAtom).machineByEnvironmentId;
  return (
    <SettingsScreen title={gt("Notifications")}>
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-6 px-5 pt-4 pb-12"
      >
        <AppText className="text-base text-foreground-muted">
          {gt(
            "Get an alert when a thread finishes or needs your attention. Tap it to open the conversation.",
          )}
        </AppText>
        <SettingsSection title={gt("Agent activity")}>
          {state.configured ? (
            <>
              <SettingsSwitchRow
                icon="bell.badge"
                label={gt("Live Activity")}
                value={state.liveActivity}
                disabled={state.busy}
                onValueChange={(enabled) => {
                  void setPersonalLiveActivity(enabled);
                }}
              />
              {state.liveActivity && state.liveActivityError ? (
                <AppText className="text-base text-foreground-muted">
                  {state.liveActivityError === "unavailable"
                    ? gt("Live Activities are turned off in iOS Settings or unavailable.")
                    : gt("Live Activity could not connect to the notification hub.")}
                </AppText>
              ) : null}
              <SettingsRow
                icon="arrow.clockwise"
                label={gt("Refresh connection")}
                disabled={state.busy}
                onPress={() => {
                  void refreshPersonalPush();
                }}
              />
              <SettingsSwitchRow
                icon="bell.badge"
                label={gt("Chat alerts")}
                subtitle={gt(
                  "Alert when a chat finishes or needs you. The Live Activity works without them.",
                )}
                value={state.alerts}
                disabled={state.busy}
                onValueChange={(value) => {
                  void setPersonalPushAlerts(value);
                }}
              />
              {state.alerts ? (
                <SettingsSwitchRow
                  icon="text.bubble"
                  label={gt("Response previews")}
                  subtitle={gt(
                    "Include the beginning of the response in notifications sent through Apple.",
                  )}
                  value={state.preview}
                  disabled={state.busy}
                  onValueChange={(value) => {
                    void setPersonalPushPreview(value);
                  }}
                />
              ) : null}
              <SettingsRow
                icon="bell.badge"
                label={gt("Disconnect notifications")}
                disabled={state.busy}
                onPress={() =>
                  Dialog.confirm({
                    title: gt("Disconnect notifications"),
                    message: gt("Stop sending alerts to this iPhone?"),
                    confirmText: gt("Disconnect"),
                    onConfirm: () => {
                      void disconnectPersonalPush();
                    },
                  })
                }
              />
            </>
          ) : (
            <SettingsRow
              icon="bell.badge"
              label={gt("Connect notifications")}
              disabled={state.busy}
              onPress={() =>
                Dialog.prompt({
                  title: gt("Connect notifications"),
                  message: gt("Paste the invitation from your notification hub."),
                  initialValue: "",
                  confirmText: gt("Connect"),
                  onConfirm: (value) => {
                    void connectPersonalPush(value);
                  },
                })
              }
            />
          )}
          {state.configured && state.error === "connection" ? (
            <SettingsRow
              icon="xmark.circle.fill"
              label={gt("Forget notification connection")}
              disabled={state.busy}
              onPress={() =>
                Dialog.confirm({
                  title: gt("Forget notification connection"),
                  message: gt(
                    "The hub is unreachable. Forget this connection on your iPhone? Alerts may continue until this device is removed from the old hub.",
                  ),
                  confirmText: gt("Forget"),
                  destructive: true,
                  onConfirm: () => {
                    void forgetPersonalPush();
                  },
                })
              }
            />
          ) : null}
          <SettingsRow
            icon="gearshape"
            label={gt("Open Settings")}
            onPress={() => {
              void Linking.openSettings();
            }}
          />
        </SettingsSection>
        <SettingsSection title={gt("Apple Watch")}>
          <SettingsRow
            icon="bell.badge"
            label={gt("Connect")}
            onPress={() =>
              Dialog.prompt({
                title: gt("Apple Watch"),
                message: gt("Paste the invitation from your notification hub."),
                initialValue: "",
                confirmText: gt("Connect"),
                onConfirm: (value) => {
                  const native = requireOptionalNativeModule<{
                    configure: (json: string) => Promise<void>;
                  }>("T3PersonalWatch");
                  if (!native) {
                    setWatchError(gt("This feature is not available in this app version."));
                    return;
                  }
                  void native.configure(value).then(
                    () => setWatchError(null),
                    (error: unknown) =>
                      setWatchError(
                        error instanceof Error ? error.message : gt("Connection failed"),
                      ),
                  );
                },
              })
            }
          />
          {watchError ? (
            <AppText className="text-base text-foreground-muted">{watchError}</AppText>
          ) : null}
        </SettingsSection>
        {state.error ? (
          <AppText className="text-base text-foreground-muted">
            {state.error === "permission"
              ? gt("Enable notifications for this app in iPhone Settings.")
              : state.error === "registration"
                ? gt("This notification registration is invalid. Reconnect using a new invitation.")
                : gt("The notification hub could not be reached. Check Tailscale and try again.")}
          </AppText>
        ) : null}
        {state.status ? (
          <SettingsSection title={gt("Environments")}>
            {state.status.environments.map((environment) => (
              <SettingsRow
                key={environment.environmentId}
                icon={
                  ENVIRONMENT_MACHINE_SYMBOLS[
                    machines.get(environment.environmentId as EnvironmentId) ?? "desktop"
                  ]
                }
                label={environment.name}
                value={environment.connected ? gt("Connected") : gt("Offline")}
              />
            ))}
          </SettingsSection>
        ) : null}
        {state.status?.deliveryError ? (
          <AppText className="text-base text-foreground-muted">
            {gt("Notification delivery needs attention on the hub.")}
          </AppText>
        ) : null}
      </ScreenScrollView>
    </SettingsScreen>
  );
}

import { useAtomValue } from "@effect/atom-react";
import { preparedUpdateView } from "@t3tools/client-runtime/prepared-updates";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { type ReactNode, useState } from "react";
import { m } from "~/i18n/messages";
import { ProviderUpdatesAction } from "../ProviderUpdatesAction";
import { type EnvironmentId } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { DownloadIcon } from "lucide-react";
import { T, useGT } from "gt-react";
import { useEnvironments } from "~/state/environments";
import { serverEnvironment } from "~/state/server";
import { environmentAtomList, environmentIdsKey } from "~/state/environmentAtomList";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { SidebarMenuButton, SidebarMenuItem } from "../ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

const statusAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => get(serverEnvironment.preparedUpdateStatus({ environmentId, input: {} }))),
);
const statusesAtom = environmentAtomList("web-prepared-updates", statusAtom);

function PreparedEnvironment({
  environment,
}: {
  readonly environment: ReturnType<typeof useEnvironments>["environments"][number];
}) {
  const gt = useGT();
  const status = useAtomValue(statusAtom(environment.environmentId));
  const canInstall = useAtomValue(
    serverEnvironment.requestPreparedUpdate.permissionAtom(environment.environmentId),
  );
  const request = useAtomCommand(serverEnvironment.requestPreparedUpdate);
  const cancel = useAtomCommand(serverEnvironment.cancelPreparedUpdate);
  const [actionPending, setActionPending] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const connected = environment.connection.phase === "connected";
  const view = preparedUpdateView(status, environment.environmentId, connected);
  const { value, offer, operation } = view;
  const label =
    view.state === "offline"
      ? gt("Offline")
      : view.state === "unavailable"
        ? gt("Update status unavailable")
        : view.state === "checking"
          ? gt("Checking for updates…")
          : view.state === "waiting-for-idle"
            ? gt("Waiting for idle: {count} blockers", { count: value?.blockers ?? 0 })
            : view.state === "installing"
              ? gt("Installing update…")
              : view.state === "verifying"
                ? gt("Verifying update…")
                : view.state === "installed"
                  ? gt("Installed")
                  : view.state === "rolled-back"
                    ? gt("Rolled back")
                    : view.state === "failed"
                      ? gt("Update failed")
                      : view.state === "ready"
                        ? gt("Ready to install")
                        : view.state === "unsupported"
                          ? gt("Platform installer unavailable")
                          : gt("No prepared update");
  const runAction = async (action: "request" | "cancel") => {
    if (actionPending) return;
    if (action === "request" && !view.canRequest) return;
    if (action === "cancel" && !view.canCancel) return;
    const requestInput = view.requestInput;
    const cancelInput = view.cancelInput;
    const invoke =
      action === "cancel"
        ? cancelInput &&
          (() => cancel({ environmentId: environment.environmentId, input: cancelInput }))
        : requestInput &&
          (() => request({ environmentId: environment.environmentId, input: requestInput }));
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
    <div className="flex min-w-0 flex-col gap-1 border-b border-border py-2 last:border-0">
      <div className="flex items-center justify-between gap-3">
        <span className="truncate font-medium">{environment.label}</span>
        <span className="text-muted-foreground">{label}</span>
      </div>
      {offer ? (
        <span className="text-muted-foreground">
          {offer.upstreamTag} · {offer.sourceCommit.slice(0, 10)}
        </span>
      ) : operation ? (
        <span className="text-muted-foreground">{operation.sourceCommit.slice(0, 10)}</span>
      ) : null}
      {value?.mobileRelease ? (
        <span className="text-muted-foreground">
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
        </span>
      ) : null}
      {operation?.message ? (
        <span className="break-words text-muted-foreground">{operation.message}</span>
      ) : null}
      {actionError ? (
        <span role="alert" className="break-words text-destructive">
          {actionError}
        </span>
      ) : null}
      {view.action === "cancel" ? (
        <Button
          size="xs"
          variant="outline"
          disabled={!canInstall || !view.canCancel || actionPending}
          onClick={() => void runAction("cancel")}
        >
          <T>Cancel update</T>
        </Button>
      ) : view.action === "request" ? (
        <Button
          size="xs"
          variant="outline"
          disabled={!canInstall || !view.canRequest || actionPending}
          onClick={() => void runAction("request")}
        >
          <T>Install when idle</T>
        </Button>
      ) : null}
    </div>
  );
}

export function PreparedUpdateAction({ fallback }: { readonly fallback: ReactNode }) {
  const gt = useGT();
  const { environments } = useEnvironments();
  const supported = environments.filter(
    (environment) =>
      environment.serverConfig?.environment.capabilities.preparedBuildUpdates === true,
  );
  const statuses = useAtomValue(
    statusesAtom(environmentIdsKey(supported.map((environment) => environment.environmentId))),
  );
  const hasOffer = statuses.some(
    (status) =>
      AsyncResult.getOrElse(status, () => null)?.offer != null ||
      AsyncResult.getOrElse(status, () => null)?.operation != null,
  );
  if (!hasOffer) return fallback;
  return (
    <SidebarMenuItem className="shrink-0">
      <Popover>
        <Tooltip>
          <TooltipTrigger
            render={
              <PopoverTrigger
                render={
                  <SidebarMenuButton size="icon" aria-label={gt("Prepared T3 updates")}>
                    <DownloadIcon />
                  </SidebarMenuButton>
                }
              />
            }
          />
          <TooltipPopup side="top">
            <T>Prepared T3 updates</T>
          </TooltipPopup>
        </Tooltip>
        <PopoverPopup side="top" align="end" width="sm">
          <div className="flex flex-col gap-2 text-xs">
            <span className="font-medium">
              <T>Prepared T3 updates</T>
            </span>
            <p className="text-muted-foreground">
              <T>
                Installs the verified custom build after all work finishes. New work waits during
                restart.
              </T>
            </p>
            <ProviderUpdatesAction />
            {environments.map((environment) =>
              environment.serverConfig?.environment.capabilities.preparedBuildUpdates === true ? (
                <PreparedEnvironment key={environment.environmentId} environment={environment} />
              ) : (
                <div key={environment.environmentId} className="flex justify-between gap-3">
                  <span>{environment.label}</span>
                  <span className="text-muted-foreground">
                    {environment.connection.phase === "connected"
                      ? gt("Prepared updates unsupported")
                      : gt("Offline")}
                  </span>
                </div>
              ),
            )}
          </div>
        </PopoverPopup>
      </Popover>
    </SidebarMenuItem>
  );
}

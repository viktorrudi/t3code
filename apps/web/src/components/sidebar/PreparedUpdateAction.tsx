import { useAtomValue } from "@effect/atom-react";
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
  const value = AsyncResult.getOrElse(status, () => null);
  const operation =
    value?.operation?.manifestSha256 === value?.manifestSha256 ? value?.operation : null;
  const pending = operation?.phase === "waiting-for-idle";
  const busy = pending || operation?.phase === "installing" || operation?.phase === "verifying";
  const connected = environment.connection.phase === "connected";
  const offer = value?.offer;
  const digest = value?.manifestSha256;
  const phase = operation?.phase;
  const label = !connected
    ? gt("Offline")
    : AsyncResult.isFailure(status)
      ? gt("Update status unavailable")
      : phase === "waiting-for-idle"
        ? gt("Waiting for idle: {count} blockers", { count: value?.blockers ?? 0 })
        : phase === "installing"
          ? gt("Installing update…")
          : phase === "verifying"
            ? gt("Verifying update…")
            : phase === "installed"
              ? gt("Installed")
              : phase === "rolled-back"
                ? gt("Rolled back")
                : phase === "failed"
                  ? gt("Update failed")
                  : offer
                    ? value?.adapterReady
                      ? gt("Ready to install")
                      : gt("Platform installer unavailable")
                    : gt("No prepared update");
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
      {(pending || value?.canCancel) && operation ? (
        <Button
          size="xs"
          variant="outline"
          disabled={!canInstall || !connected}
          onClick={() =>
            void cancel({
              environmentId: environment.environmentId,
              input: { operationId: operation.operationId },
            })
          }
        >
          <T>Cancel update</T>
        </Button>
      ) : offer && digest && !busy && phase !== "installed" ? (
        <Button
          size="xs"
          variant="outline"
          disabled={!canInstall || !connected || !value?.adapterReady}
          onClick={() =>
            void request({
              environmentId: environment.environmentId,
              input: { offerId: offer.offerId, manifestSha256: digest },
            })
          }
        >
          <T>Install when idle</T>
        </Button>
      ) : null}
    </div>
  );
}

export function PreparedUpdateAction() {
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
    (status) => AsyncResult.getOrElse(status, () => null)?.offer != null,
  );
  if (!hasOffer) return null;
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

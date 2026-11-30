import * as NodePath from "node:path";
import { EnvironmentId, type OrchestrationV2ThreadShell } from "@t3tools/contracts";
import { makeApnsSender, makeApnsWidgetSender, type ApnsConfig } from "../push-hub/apns.ts";
import { notificationCandidates } from "../push-hub/notifications.ts";
import * as NodeFSP from "node:fs/promises";
import { observeCandidates, readHubState, writePrivateJson } from "../push-hub/store.ts";
import { prepareDelivery, finishDelivery } from "../push-hub/delivery.ts";
import { matchesCredential } from "../push-hub/api.ts";
import { allowsProject, credentialHash, WatchError, type WatchGrant } from "./policy.ts";

export async function watchPush(
  directory: string,
  apns: ApnsConfig | undefined,
  readGrants: () => Promise<WatchGrant[]>,
  projectOf: (environmentId: string, threadId: string) => string | undefined,
) {
  const file = NodePath.join(directory, "watch-notifications.json");
  const state = await readHubState(file);
  const send = apns && makeApnsSender(apns);
  const sendWidget = apns && makeApnsWidgetSender(apns);
  // Complication push tokens by Watch grant, and what each complication last showed.
  const widgetFile = NodePath.join(directory, "watch-widgets.json");
  const widgets: Record<string, string> = await NodeFSP.readFile(widgetFile, "utf8")
    .then((raw) => JSON.parse(raw) as Record<string, string>)
    .catch(() => ({}));
  const shown = new Map<string, { revision: string; at: number }>();
  let serial = Promise.resolve();
  const transact = <T>(operation: () => Promise<T>) => {
    const next = serial.then(operation);
    serial = next.then(
      () => {},
      () => {},
    );
    return next;
  };
  const save = () => writePrivateJson(file, state);
  const allowed = (grant: WatchGrant | undefined, environmentId: string, threadId: string) =>
    grant !== undefined &&
    grant.expiresAt > Date.now() &&
    allowsProject(grant, environmentId, projectOf(environmentId, threadId) ?? "");
  const requirePushGrant = async (token: string) => {
    const grant = (await readGrants()).find(
      (g) => g.pushCredentialHash && matchesCredential(token, g.pushCredentialHash),
    );
    if (!grant || grant.expiresAt <= Date.now())
      throw new WatchError(401, "Notification registration expired. Pair this Watch again.");
    return grant;
  };
  return {
    register: (token: string, deviceToken: string, preview: boolean) =>
      transact(async () => {
        if (!send)
          throw new WatchError(
            503,
            "Direct Watch notifications are not configured on your Mac yet.",
          );
        const grant = await requirePushGrant(token);
        state.devices = state.devices.filter((d) => d.id !== grant.id && d.token !== deviceToken);
        state.devices.push({
          id: grant.id,
          token: deviceToken,
          preview,
          credentialHash: credentialHash(token),
        });
        await save();
        return { registered: true };
      }),
    unregister: (token: string) =>
      transact(async () => {
        const grant = await requirePushGrant(token);
        state.devices = state.devices.filter((device) => device.id !== grant.id);
        state.pending = state.pending.filter((job) => job.deviceId !== grant.id);
        await save();
        return { registered: false };
      }),
    observe: (
      environmentId: string,
      threads: Map<string, OrchestrationV2ThreadShell>,
      initial: boolean,
    ) =>
      transact(async () => {
        if (
          observeCandidates(
            state,
            environmentId,
            notificationCandidates(EnvironmentId.make(environmentId), threads, Date.now()),
            [...threads.keys()],
            Date.now(),
            initial,
          )
        )
          await save();
      }),
    deliver: () =>
      transact(async () => {
        if (!send) return;
        const grants = await readGrants();
        state.devices = state.devices.filter((d) =>
          grants.some((g) => g.id === d.id && g.expiresAt > Date.now()),
        );
        state.pending = state.pending.filter((job) =>
          allowed(
            grants.find((g) => g.id === job.deviceId),
            job.candidate.environmentId,
            job.candidate.threadId,
          ),
        );
        const delivery = prepareDelivery(state, Date.now());
        if (!delivery) return;
        const result = await send(
          delivery.device.token,
          delivery.job.candidate,
          delivery.device.preview,
        ).catch(() => ({ status: 503, reason: "TransportUnavailable" }));
        finishDelivery(state, delivery, Date.now(), result);
        await save();
      }),
    registerWidget: (grant: WatchGrant, deviceToken: string) =>
      transact(async () => {
        if (!sendWidget) return { registered: false };
        if (widgets[grant.id] !== deviceToken) {
          widgets[grant.id] = deviceToken;
          shown.delete(grant.id);
          await writePrivateJson(widgetFile, widgets);
          console.log(`${new Date().toISOString()} Complication pushes registered for a Watch.`);
        }
        return { registered: true };
      }),
    /** Pushes a complication reload when what it shows changed, at most once a minute per Watch. */
    refreshWidgets: (revisionOf: (grant: WatchGrant) => string) =>
      transact(async () => {
        if (!sendWidget) return;
        const grants = await readGrants();
        for (const [id, deviceToken] of Object.entries(widgets)) {
          const grant = grants.find((g) => g.id === id && g.expiresAt > Date.now());
          if (!grant) {
            delete widgets[id];
            await writePrivateJson(widgetFile, widgets);
            continue;
          }
          const revision = revisionOf(grant);
          const last = shown.get(id);
          if (last?.revision === revision || (last && Date.now() - last.at < 60_000)) continue;
          const result = await sendWidget(deviceToken).catch(() => ({
            status: 503,
            reason: "TransportUnavailable",
          }));
          if (result.status === 200) shown.set(id, { revision, at: Date.now() });
          else {
            console.error(
              `${new Date().toISOString()} Complication push refused: ${result.status} ${result.reason ?? ""}`,
            );
            // Retry on the next change instead of every tick.
            shown.set(id, { revision, at: Date.now() });
          }
          if (result.status === 400 || result.status === 410) {
            delete widgets[id];
            await writePrivateJson(widgetFile, widgets);
          }
        }
      }),
    drain: () => serial,
  };
}

import type { JiraDeliverySection } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import * as Option from "effect/Option";

const record = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Unknown));
function entries(value: unknown): Readonly<Record<string, unknown>> {
  return Option.getOrElse(record(value), () => ({}));
}
function parsed<S extends Schema.Decoder<unknown>>(schema: S, value: unknown) {
  return Option.getOrUndefined(Schema.decodeUnknownOption(schema)(value));
}
const Occupant = Schema.Struct({
  release: Schema.String,
  releaseSha: Schema.optional(Schema.NullOr(Schema.String)),
  link: Schema.optional(Schema.String),
});
const Proof = Schema.Struct({
  at: Schema.Number,
  tickets: Schema.Record(Schema.String, Schema.Unknown),
});
const Ticket = Schema.Struct({
  verdict: Schema.String,
  covered: Schema.Number,
  onMain: Schema.Number,
});
const url = (value: unknown) =>
  typeof value === "string" && value.startsWith("https://dev.azure.com/") ? value : undefined;
export function compareReleases(a: string, b: string) {
  const left = a.split(".").map(Number),
    right = b.split(".").map(Number);
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const delta = (left[i] ?? 0) - (right[i] ?? 0);
    if (delta) return delta;
  }
  return 0;
}

export function deliveryEvidence(
  key: string,
  first: string | null,
  status: unknown,
  cache: unknown,
  targets: unknown,
  tips: Readonly<Record<string, string>> = {},
  now = 0,
  sourceAlive = true,
  assignedReleases: readonly string[] = [],
  targetOverride?: string,
): JiraDeliverySection[] {
  if (!first) return [];
  const projectKey = key.split("-")[0]!;
  const project = entries(entries(entries(status).projects)[projectKey]);
  const stale =
    !sourceAlive ||
    Option.isNone(record(project.envs)) ||
    (project.stale !== undefined && project.stale !== false);
  const targetMap = entries(entries(targets)[projectKey]);
  const proofs = entries(entries(cache).verify);
  // Keys are `PROJECT:release:sha`, optionally suffixed `:<records stamp>` by the daemon.
  const proofAt = (sha: string | undefined) => {
    if (!sha) return undefined;
    const id = `${projectKey}:${first}:${sha}`;
    return Object.entries(proofs)
      .filter(([key]) => key === id || key.startsWith(`${id}:`))
      .flatMap(([, raw]) => {
        const proof = parsed(Proof, raw);
        return proof ? [proof] : [];
      })
      .reduce<typeof Proof.Type | undefined>(
        (newest, proof) => (newest && newest.at >= proof.at ? newest : proof),
        undefined,
      );
  };
  const coverage = (sha: string | undefined): JiraDeliverySection["main"] => {
    const proof = proofAt(sha),
      ticket = parsed(Ticket, proof?.tickets[key]);
    if (!sha || !proof || !ticket) return { state: "unknown" };
    const state: JiraDeliverySection["main"]["state"] = stale
      ? "stale"
      : ticket.verdict === "release-only"
        ? "release-only"
        : ticket.onMain === 0
          ? "pending"
          : ticket.verdict === "ok" && ticket.covered >= ticket.onMain
            ? "verified"
            : ticket.verdict === "missing"
              ? ticket.covered > 0
                ? "partial"
                : "missing"
              : "unknown";
    return {
      state,
      revision: sha,
      covered: ticket.covered,
      expected: ticket.onMain,
      observedAt: DateTime.formatIso(DateTime.makeUnsafe(proof.at)),
    };
  };
  const latest = Object.entries(proofs)
    .filter(([id]) => id.startsWith(`${projectKey}:${first}:`))
    .flatMap(([, raw]) => {
      const proof = parsed(Proof, raw);
      return proof ? [proof] : [];
    })
    .sort((a, b) => b.at - a.at)[0];
  const mainFound = parsed(Ticket, latest?.tickets[key])?.onMain ?? 0;
  const occupants = entries(project.envs);
  const releaseIds = [
    first,
    ...Object.keys(targetMap),
    ...Object.keys(entries(project.releases)),
    ...assignedReleases,
    ...Object.values(occupants).flatMap((raw) => {
      const occupant = parsed(Occupant, raw);
      return occupant ? [occupant.release] : [];
    }),
  ];
  return [...new Set(releaseIds)]
    .filter((r) => /^\d+(?:\.\d+)*$/u.test(r) && compareReleases(r, first) >= 0)
    .sort((a, b) => compareReleases(b, a))
    .map((release): JiraDeliverySection => {
      const environments: Record<string, JiraDeliverySection["main"]> = Object.fromEntries(
        ["DEV", "QA", "UAT", "PROD"].map((env) => {
          const occupant = parsed(Occupant, occupants[env]);
          if (!occupant) return [env, { state: "unknown" as const }];
          const observed = coverage(occupant.releaseSha ?? undefined);
          const state: JiraDeliverySection["main"]["state"] =
            occupant.release === release
              ? observed.state
              : compareReleases(occupant.release, release) > 0 && observed.state === "verified"
                ? "verified-later"
                : "other";
          return [
            env,
            {
              ...observed,
              state,
              occupantRelease: occupant.release,
              ...(url(occupant.link) ? { url: url(occupant.link) } : {}),
            },
          ];
        }),
      );
      const activity: Array<JiraDeliverySection["activity"][number]> = [];
      if (projectKey === "DRSI") {
        for (const raw of Object.values(entries(entries(cache).drsiRuns))) {
          const run = entries(raw);
          if (
            run.release !== release ||
            typeof run.readAt !== "number" ||
            now - run.readAt > 180_000 ||
            stale
          )
            continue;
          const runUrl =
            typeof run.id === "number"
              ? `https://dev.azure.com/Re-Turn/DRSi/_build/results?buildId=${run.id}`
              : undefined;
          for (const [env, rawStage] of Object.entries(entries(run.stages))) {
            const stage = entries(rawStage);
            if (stage.state !== "inProgress") continue;
            const incoming = coverage(typeof run.sha === "string" ? run.sha : undefined);
            activity.push({
              env,
              state: "deploying",
              ...(runUrl ? { url: runUrl } : {}),
              covered: incoming.state === "verified",
            });
          }
          if (run.approvalWaiting === true)
            activity.push({
              env: "",
              state: "approval",
              covered: false,
              ...(runUrl ? { url: runUrl } : {}),
            });
        }
      } else
        for (const [env, raw] of Object.entries(entries(project.inFlight))) {
          const flight = entries(raw);
          if (flight.release !== release || stale) continue;
          activity.push({
            env,
            state: flight.state === "approval" ? "approval" : "deploying",
            covered: false,
            ...(url(flight.link) ? { url: url(flight.link) } : {}),
          });
        }
      const mirrorSha =
        tips[`refs/remotes/returo-frontend/returo-deploy/release-returo-uat-${release}`];
      const mapped = mirrorSha ? entries(entries(cache).retReleaseSha)[mirrorSha] : undefined;
      return {
        release,
        sourceStale: stale,
        target:
          targetOverride && ["DEV", "QA", "UAT", "PROD", "none"].includes(targetOverride)
            ? targetOverride
            : typeof targetMap[release] === "string"
              ? targetMap[release]
              : "unset",
        main: {
          state: stale ? "stale" : mainFound > 0 ? "found" : "unknown",
          ...(latest ? { observedAt: DateTime.formatIso(DateTime.makeUnsafe(latest.at)) } : {}),
        },
        source: coverage(tips[`refs/remotes/origin/release/returo-uat-${release}`]),
        mirror: coverage(
          projectKey === "DRSI"
            ? tips[`refs/remotes/drsi-frontend/drsi-release-${release}`]
            : typeof mapped === "string"
              ? mapped
              : undefined,
        ),
        environments,
        activity,
      };
    });
}

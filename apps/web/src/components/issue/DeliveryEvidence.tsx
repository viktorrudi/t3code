import type { JiraDeliverySection } from "@t3tools/contracts";
import {
  ArrowUpIcon,
  CheckIcon,
  CircleCheckIcon,
  CircleHelpIcon,
  GitBranchIcon,
  GitCommitHorizontalIcon,
  HistoryIcon,
  HourglassIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react";
import { msg, useMessages } from "gt-react";

import { cn } from "~/lib/utils";
import { formatRelativeTimeLabel } from "~/timestampFormat";

import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

export type DeliveryMark = JiraDeliverySection["main"];

const MUTED = "text-muted-foreground";

/** Only coverage proven for the release running there gets the filled green mark. */
const MARK_PRESENTATION: Record<
  DeliveryMark["state"],
  { readonly label: string; readonly Icon: LucideIcon | null; readonly className: string }
> = {
  verified: {
    label: msg("Verified"),
    Icon: CircleCheckIcon,
    className: "bg-success/15 text-success-foreground",
  },
  "verified-later": {
    label: msg("Verified through a later release"),
    Icon: CheckIcon,
    className: MUTED,
  },
  found: {
    label: msg("Commits found on main"),
    Icon: GitCommitHorizontalIcon,
    className: MUTED,
  },
  "release-only": {
    label: msg("Changes found only on the release"),
    Icon: GitBranchIcon,
    className: MUTED,
  },
  missing: { label: msg("Missing commits"), Icon: XIcon, className: "text-destructive" },
  partial: { label: msg("Partial coverage"), Icon: null, className: "text-warning-foreground" },
  deploying: { label: msg("Deploying"), Icon: ArrowUpIcon, className: "text-info-foreground" },
  approval: { label: msg("Awaiting approval"), Icon: HourglassIcon, className: MUTED },
  pending: { label: msg("No commits matched to this ticket"), Icon: null, className: MUTED },
  other: { label: msg("Another release is running here"), Icon: null, className: MUTED },
  stale: {
    label: msg("Last observed evidence; current coverage is not verified"),
    Icon: HistoryIcon,
    className: MUTED,
  },
  unknown: {
    label: msg("Coverage unknown"),
    Icon: CircleHelpIcon,
    className: "text-muted-foreground/60",
  },
};

export const deliveryMarkLabel = (mark: DeliveryMark) => MARK_PRESENTATION[mark.state].label;

export const DELIVERY_ENVIRONMENTS = ["DEV", "QA", "UAT", "PROD"] as const;
const DRSI_ENVIRONMENT_NAMES: Readonly<Record<string, string>> = {
  DEV: "DEVL",
  QA: "TEST",
  UAT: "STAG",
};
export const deliveryEnvironmentName = (project: string, environment: string) =>
  (project === "DRSI" ? DRSI_ENVIRONMENT_NAMES[environment] : undefined) ?? environment;

/** DRSI and GRE release straight from the mirror, so only RET has a release branch of its own. */
export const deliveryBranches = (project: string) =>
  [
    { key: "main", label: msg("Main") },
    ...(project === "RET" ? [{ key: "source", label: msg("Release") } as const] : []),
    { key: "mirror", label: msg("Mirror") },
  ] as const;

export function DeliveryMarkGlyph({
  mark,
  target = false,
}: {
  mark: DeliveryMark;
  /** Outlines the environment this release is meant to reach. */
  target?: boolean;
}) {
  const { Icon, className } = MARK_PRESENTATION[mark.state];
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex h-5 min-w-5 items-center justify-center rounded text-2xs tabular-nums",
        target && "ring-1 ring-border",
        className,
      )}
    >
      {Icon ? (
        <Icon className="size-3.5" />
      ) : mark.state === "partial" ? (
        `${mark.covered ?? "?"}/${mark.expected ?? "?"}`
      ) : (
        "·"
      )}
    </span>
  );
}

/** What a mark rests on: its meaning, then the release, commit, coverage and age behind it. */
export function DeliveryMarkDetail({ mark }: { mark: DeliveryMark }) {
  const messages = useMessages();
  const facts = [
    mark.occupantRelease,
    mark.revision?.slice(0, 8),
    mark.covered === undefined || mark.expected === undefined
      ? undefined
      : `${mark.covered}/${mark.expected}`,
    mark.observedAt ? formatRelativeTimeLabel(mark.observedAt, undefined, messages) : undefined,
  ].filter(Boolean);
  return (
    <span className="flex flex-col gap-0.5 text-xs">
      <span>{messages(deliveryMarkLabel(mark))}</span>
      {facts.length > 0 ? (
        <span className="text-muted-foreground tabular-nums">{facts.join(" · ")}</span>
      ) : null}
      {mark.observedAt ? (
        <span className="text-2xs text-muted-foreground">
          {messages(msg("Matches the last fetched main; branch tips may be out of date"))}
        </span>
      ) : null}
    </span>
  );
}

export function DeliveryMarkTooltip({ mark, target }: { mark: DeliveryMark; target?: boolean }) {
  const messages = useMessages();
  return (
    <Tooltip>
      <TooltipTrigger
        render={<span role="img" aria-label={messages(deliveryMarkLabel(mark))} className="flex" />}
      >
        <DeliveryMarkGlyph mark={mark} {...(target === undefined ? {} : { target })} />
      </TooltipTrigger>
      <TooltipPopup>
        <DeliveryMarkDetail mark={mark} />
      </TooltipPopup>
    </Tooltip>
  );
}

import type { OrchestrationV2ThreadProjection, ProviderApprovalDecision } from "@t3tools/contracts";
import { WatchError } from "./policy.ts";

const requestLabels: Record<string, string> = {
  command: "Run a command",
  "file-read": "Read a file",
  "file-change": "Change files",
  "mcp-elicitation": "Tool request",
  permission: "Permission",
};

// As in the iPhone approval card: providers may offer their own choices, otherwise the usual three.
const defaultOptions = [
  { decision: "accept", label: "Allow once" },
  { decision: "acceptForSession", label: "Allow session" },
  { decision: "decline", label: "Decline" },
] as const;

interface WatchRequest {
  kind: "input" | "approval";
  requestId: string;
  title: string;
  detail: string | null;
  canAnswer: boolean;
  dismissible: boolean;
  options: { decision: string; label: string; warning: string | null }[];
  questions: {
    id: string;
    header: string;
    question: string;
    multiSelect: boolean;
    allowCustomAnswer: boolean;
    required: boolean;
    initialAnswer: string | null;
    options: { label: string; description: string; value: string }[];
  }[];
}

/** Pending approvals and questions in the shape the Watch renders, oldest first. */
export function pendingRequests(
  projection: Pick<OrchestrationV2ThreadProjection, "runtimeRequests" | "turnItems">,
): WatchRequest[] {
  return projection.runtimeRequests.flatMap((request): WatchRequest[] => {
    if (request.status !== "pending") return [];
    const live = request.responseCapability.type === "live";
    if (request.kind === "user_input") {
      const item = projection.turnItems.findLast(
        (candidate) =>
          candidate.type === "user_input_request" && candidate.requestId === request.id,
      );
      if (item?.type !== "user_input_request") return [];
      const message =
        item.responseMode === "message" || request.responseCapability.type === "message";
      return [
        {
          kind: "input",
          requestId: String(request.id),
          title: item.questions[0]?.header ?? "Question",
          detail: null,
          canAnswer: live || message,
          dismissible: message,
          options: [],
          questions: item.questions.map((q) => ({
            id: q.id,
            header: q.header,
            question: q.question,
            multiSelect: q.multiSelect ?? false,
            allowCustomAnswer: q.allowCustomAnswer !== false,
            required: q.required !== false,
            initialAnswer: q.initialAnswer ?? null,
            options: q.options.map((o) => ({
              label: o.label,
              description: o.description,
              value: o.value ?? o.label,
            })),
          })),
        },
      ];
    }
    if (request.kind === "auth_refresh" || request.kind === "dynamic_tool_call") return [];
    const item = projection.turnItems.findLast(
      (candidate) => candidate.type === "approval_request" && candidate.requestId === request.id,
    );
    const approval = item?.type === "approval_request" ? item : undefined;
    return [
      {
        kind: "approval",
        requestId: String(request.id),
        title: approval?.appName ?? requestLabels[request.kind] ?? "Approval",
        detail: [approval?.prompt, approval?.reason].filter(Boolean).join("\n\n") || null,
        canAnswer: live,
        dismissible: false,
        options: (approval?.options ?? defaultOptions).map((o) => ({
          decision: o.decision,
          label: o.label,
          warning: "warning" in o ? (o.warning ?? null) : null,
        })),
        questions: [],
      },
    ];
  });
}
type PendingRequest = WatchRequest;

/** Validates a Watch answer against the request it answers and builds the command payload. */
export function responseCommand(
  request: PendingRequest | undefined,
  body: {
    readonly decision?: string | undefined;
    readonly answers?: Readonly<Record<string, string | readonly string[]>> | undefined;
    readonly dismiss?: boolean | undefined;
  },
) {
  if (!request) throw new WatchError(409, "This request was already answered.");
  if (body.dismiss) {
    if (!request.dismissible) throw new WatchError(400, "This question needs an answer.");
    return { type: "thread.user-input.dismiss" as const };
  }
  if (!request.canAnswer)
    throw new WatchError(409, "The agent can no longer take an answer to this request.");
  if (request.kind === "approval") {
    const option = request.options.find((o) => o.decision === body.decision);
    if (!option) throw new WatchError(400, "Choose one of the offered options.");
    return {
      type: "runtime-request.respond" as const,
      decision: option.decision as ProviderApprovalDecision,
    };
  }
  const answers: Record<string, string | string[]> = {};
  for (const q of request.questions) {
    const raw = body.answers?.[q.id];
    const values = (Array.isArray(raw) ? raw : raw === undefined ? [] : [raw]).map(String);
    const offered = values.filter((v) => q.options.some((o) => o.value === v));
    const custom = values.find((v) => !q.options.some((o) => o.value === v))?.trim();
    if (custom && !q.allowCustomAnswer)
      throw new WatchError(400, "Choose one of the offered answers.");
    if (custom) answers[q.id] = custom;
    else if (q.multiSelect && offered.length) answers[q.id] = [...new Set(offered)];
    else if (offered[0]) answers[q.id] = offered[0];
    else if (!q.required) answers[q.id] = "";
    else throw new WatchError(400, `Answer “${q.header}” first.`);
  }
  return { type: "runtime-request.respond" as const, answers };
}

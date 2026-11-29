import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts";

type Item = Pick<OrchestrationV2ProjectedTurnItem, "item" | "position">;

function imageIds(attachments: readonly { type: string; id: string }[] | undefined) {
  return (attachments ?? []).flatMap((a) => (a.type === "image" ? [{ id: a.id }] : []));
}

/**
 * The agent's answer in each run, so the Watch can land on it and skip the commentary between
 * tool calls. Codex labels its phases; other providers end a run with the answer, so a finished
 * run's last message is it.
 */
function answers(items: readonly Item[], runningRunId: string | null) {
  const runs = new Map<string, Item["item"][]>();
  for (const { item } of items)
    if (item.type === "assistant_message") {
      const key = item.runId ?? item.id;
      runs.set(key, [...(runs.get(key) ?? []), item]);
    }
  const ids = new Set<string>();
  for (const [runId, run] of runs) {
    const phased = run.filter(
      (m) => m.type === "assistant_message" && m.phase && m.phase !== "commentary",
    );
    if (phased.length) for (const m of phased) ids.add(m.id);
    else if (run.some((m) => m.type === "assistant_message" && m.phase === "commentary")) continue;
    else if (runId !== runningRunId) ids.add(run.at(-1)!.id);
  }
  return ids;
}

/** The chat as the Watch reads it: what you and the agent wrote, and what waits on you. */
export function messages(items: readonly Item[], runningRunId: string | null = null) {
  const answer = answers(items, runningRunId);
  return items.flatMap(({ item, position }) => {
    if (item.type === "user_message")
      return [
        { id: item.id, position, role: "You", text: item.text, images: imageIds(item.attachments) },
      ];
    if (item.type === "assistant_message")
      return [
        {
          id: item.id,
          position,
          role: "Agent",
          kind: answer.has(item.id) ? "answer" : "commentary",
          text: item.text,
          images: imageIds(item.attachments),
        },
      ];
    if (item.type === "user_input_request")
      return [
        {
          id: item.id,
          position,
          role: "Needs input",
          text: item.questions.map((q) => q.question).join("\n\n"),
        },
      ];
    if (item.type === "approval_request")
      return [
        {
          id: item.id,
          position,
          role: "Needs approval",
          text: [item.prompt, item.reason].filter(Boolean).join("\n") || item.requestKind,
        },
      ];
    return [];
  });
}

/** Whether a message in these items carries the image, so a grant never reaches another chat. */
export function carriesImage(items: readonly Item["item"][], attachmentId: string) {
  return items.some(
    (item) =>
      (item.type === "user_message" || item.type === "assistant_message") &&
      (item.attachments ?? []).some((a) => a.id === attachmentId),
  );
}

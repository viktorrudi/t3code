import { ThreadSnoozeCondition, type ThreadSnoozeChoice } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { msg } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import type { MessageResolver } from "../../i18n/messages";

const isSnoozeCondition = Schema.is(ThreadSnoozeCondition);

/** Asks which ticket's next comment wakes the thread. */
export function promptJiraSnooze(
  input: {
    readonly configured: boolean;
    readonly initialKey: string;
    readonly onSnooze: (choice: ThreadSnoozeChoice) => void;
  },
  resolve: MessageResolver,
) {
  const example = resolve(msg("Enter a ticket key, such as RET-1234."));
  if (!input.configured) {
    Dialog.alert(
      resolve(msg("Jira connection needed")),
      resolve(msg("Set up the Jira connection in Settings → Threads.")),
    );
    return;
  }
  Dialog.prompt({
    title: resolve(msg("Until a Jira comment")),
    message: example,
    initialValue: input.initialKey,
    confirmText: resolve(msg("Snooze")),
    onConfirm: (value) => {
      const condition = { kind: "jira" as const, issueKey: value.trim().toUpperCase() };
      if (isSnoozeCondition(condition)) input.onSnooze({ snoozeCondition: condition });
      else Dialog.alert(resolve(msg("Invalid ticket")), example);
    },
  });
}

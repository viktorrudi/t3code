import { StackActions, useNavigation } from "@react-navigation/native";
import {
  jiraTicketDeploySummary,
  jiraTicketIssueTarget,
  type ThreadJiraTicket,
} from "@t3tools/client-runtime/thread-jira-tickets";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { Linking, Pressable } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { useEnvironmentServerConfig } from "../../state/entities";
import { cn } from "../../lib/cn";

/** A thread row's Jira tickets as plain text; the deploy colour says whether it reached its target. */
export function PersonalThreadTicketChips({
  thread,
  tickets,
  selectedClassName,
  mutedClassName,
}: {
  readonly thread: { readonly environmentId: EnvironmentId; readonly projectId: ProjectId };
  readonly tickets: ReadonlyArray<ThreadJiraTicket>;
  /** Set on a selected row, whose fill leaves no contrast for the deploy colours. */
  readonly selectedClassName: string | undefined;
  readonly mutedClassName: string;
}) {
  const navigation = useNavigation();
  const config = useEnvironmentServerConfig(thread.environmentId);
  return tickets.map((ticket) => (
    <Pressable
      key={`${ticket.host}:${ticket.key}`}
      accessibilityRole="button"
      accessibilityLabel={[ticket.key, ticket.deploy?.title ?? ticket.deploy?.label]
        .filter(Boolean)
        .join(" · ")}
      className="shrink"
      hitSlop={8}
      onLongPress={() => undefined}
      onPress={() => {
        const target = jiraTicketIssueTarget(ticket, thread.projectId);
        if (config?.environment.capabilities.issues === true) {
          navigation.dispatch(
            StackActions.push("Issue", {
              ...target,
              environmentId: thread.environmentId,
              issueKey: ticket.key,
            }),
          );
        } else {
          void Linking.openURL(ticket.url);
        }
      }}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <Text
        className={cn("text-xs tabular-nums", selectedClassName ?? mutedClassName)}
        numberOfLines={1}
      >
        {[ticket.flag, ticket.key].filter(Boolean).join(" ")}
        {ticket.deploy ? (
          <>
            {" · "}
            <Text
              className={cn(
                "text-xs tabular-nums",
                selectedClassName ??
                  (ticket.deploy.tone === "success"
                    ? "text-adaptive-emerald-700-300"
                    : ticket.deploy.tone === "warning"
                      ? "text-warning-foreground"
                      : mutedClassName),
              )}
            >
              {jiraTicketDeploySummary(ticket.deploy)}
            </Text>
          </>
        ) : null}
      </Text>
    </Pressable>
  ));
}

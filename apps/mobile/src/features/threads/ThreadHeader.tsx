import Constants from "expo-constants";
import { useGT, useMessages } from "gt-react-native";

import type { ReactNode } from "react";
import { AppBar } from "../../components/ui/AppBar";
import type { AppBarMenu } from "../../components/ui/AppBar.types";
import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  useAdaptiveWorkspaceLayout,
  useWorkspacePaneState,
} from "../layout/AdaptiveWorkspaceLayout";
import type { ThreadInspectorMode } from "./thread-inspector-navigation";
import { useWorkspaceBackNavigation } from "../layout/workspace/useAndroidWorkspaceNavigation";
import {
  threadTerminalMenu,
  useThreadGitMenuDefinition,
  type ThreadGitControlsProps,
} from "./ThreadGitControls";
import { threadHeaderMenuItems } from "./threadHeaderMenu";
import { useThreadJiraMenu } from "./useThreadJiraMenu";
import { useThreadLifecycleMenu } from "./useThreadLifecycleMenu";

export function ThreadHeader(props: {
  readonly title: string;
  readonly thread?: EnvironmentThreadShell;
  /** The thread's lifecycle can change; false while it is still being created. */
  readonly lifecycleAvailable?: boolean;
  readonly contextWindow?: ContextWindowSnapshot | null;
  /** Project and machine; a linked ticket takes their place. */
  readonly subtitle: string;
  readonly environmentMark?: ReactNode;
  /** The thread this one was delegated or sent from. */
  readonly origin?: string | null;
  readonly statusSubtitle?: string | null;
  readonly gitControls: ThreadGitControlsProps;
  readonly onReturnToThread?: () => void;
  readonly draft?: boolean;
  readonly hasThreadCwd: boolean;
  readonly inspectorMode: ThreadInspectorMode | null;
  readonly onOpenFilesInspector: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const goBack = useWorkspaceBackNavigation();
  const { toggleAuxiliaryPane, startNewTask } = useAdaptiveWorkspaceLayout();
  const { panes } = useWorkspacePaneState();
  const gitMenu = useThreadGitMenuDefinition(props.gitControls);
  const terminalMenu = threadTerminalMenu(props.gitControls, m);
  const jira = useThreadJiraMenu(props.thread ?? null);
  const lifecycle = useThreadLifecycleMenu(
    props.lifecycleAvailable && props.thread ? props.thread : null,
    props.contextWindow ?? null,
  );
  const filesVisible = props.inspectorMode === "files" && panes.auxiliaryPaneVisible;
  const menus = [jira.menu, gitMenu, terminalMenu].filter(
    (menu): menu is AppBarMenu => menu !== null,
  );
  const overflow: AppBarMenu = {
    title: gt("More actions"),
    icon: "ellipsis",
    hideTitle: true,
    items: [
      ...lifecycle.items,
      ...threadHeaderMenuItems(menus),
      ...(props.hasThreadCwd
        ? [
            {
              id: "files",
              title: filesVisible ? gt("Close files") : gt("Open files"),
              icon: "folder",
              disabled: !props.gitControls.canOpenFiles,
              selected: filesVisible,
              onPress: filesVisible ? toggleAuxiliaryPane : props.onOpenFilesInspector,
            },
          ]
        : []),
      ...(props.draft
        ? []
        : [
            {
              id: "compose",
              title: gt("New task"),
              icon: "square.and.pencil",
              onPress: startNewTask,
            },
          ]),
    ],
  };

  return (
    <>
      <AppBar
        title={props.title}
        subtitleMark={props.environmentMark}
        subtitle={(Constants.expoConfig?.extra?.iosFork === true
          ? [props.statusSubtitle, jira.summary ?? props.subtitle, props.origin]
          : [props.statusSubtitle, jira.menu?.status, props.subtitle, props.origin]
        )
          .filter(Boolean)
          .join(" · ")}
        onBackToList={goBack}
        backInSplitView={
          props.onReturnToThread
            ? {
                accessibilityLabel: gt("Return to chat"),
                icon: "chevron.left",
                onPress: props.onReturnToThread,
              }
            : undefined
        }
        menus={[overflow]}
        hideBottomBorder
      />
      {lifecycle.sheet}
    </>
  );
}

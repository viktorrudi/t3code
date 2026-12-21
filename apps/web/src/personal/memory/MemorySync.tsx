import type { MemorySnapshot } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CopyIcon, TriangleAlertIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "~/components/ui/button";
import { toastManager } from "~/components/ui/toast";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useNowMinute } from "~/hooks/useNowMinute";
import type { EnvironmentPresentation } from "~/state/environments";
import { memorySnapshot } from "~/state/memory";
import { useEnvironmentQuery } from "~/state/query";
import { repairPrompt, syncProblem, type SyncProblem } from "./memorySync.logic";

type WarningProps = {
  label: string;
  problem: Exclude<SyncProblem, "propagating">;
  snapshot?: MemorySnapshot | undefined;
  primary?: MemorySnapshot | undefined;
};

export function MemoryWarning({ label, problem, snapshot, primary }: WarningProps) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    onError: () => toastManager.add({ type: "error", title: gt("Failed to copy") }),
  });
  const messages = {
    blocked: gt("Sync blocked"),
    unavailable: gt("Memory store unavailable"),
    invalid: gt("Some memory files could not be read."),
    stalled: gt("Memory sync has stalled."),
    different: gt("Memory still differs between environments."),
    unverified: gt("Couldn’t verify memory sync."),
  };
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-2 rounded-lg border border-warning-foreground/30 px-3 py-2 text-sm"
    >
      <TriangleAlertIcon className="size-4 shrink-0 text-warning-foreground" />
      <div className="min-w-0 flex-1 basis-48 wrap-anywhere">
        <strong className="font-medium">{label}</strong> · {messages[problem]}
        {snapshot?.invalid.map((item) => (
          <p key={item.path} className="text-xs">
            {item.path} · {item.problem}
          </p>
        ))}
      </div>
      <Button
        size="sm"
        variant="outline"
        onClick={() => copyToClipboard(repairPrompt(label, problem, snapshot, primary))}
      >
        <CopyIcon />
        {isCopied ? gt("Copied") : gt("Copy debug prompt")}
      </Button>
    </div>
  );
}

function AfterSyncCycles(props: WarningProps) {
  const [delayed, setDelayed] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Allow several two-minute hub exchanges before warning about a persistent difference.
  useEffect(() => {
    const timer = window.setTimeout(() => setDelayed(true), 10 * 60_000);
    return () => window.clearTimeout(timer);
  }, []);
  return delayed ? <MemoryWarning {...props} /> : null;
}

export function SyncHealth({
  snapshot,
  primary,
}: {
  snapshot: MemorySnapshot;
  primary?: MemorySnapshot;
}) {
  const minute = useNowMinute();
  const problem = syncProblem(snapshot, Date.parse(minute + "Z"), primary);
  if (!problem) return null;
  const props = { label: snapshot.machine, snapshot, primary };
  return problem === "propagating" ? (
    <AfterSyncCycles {...props} problem="different" />
  ) : (
    <MemoryWarning {...props} problem={problem} />
  );
}

export function PeerHealth({
  environment,
  primary,
  canRead,
}: {
  environment: EnvironmentPresentation;
  primary: MemorySnapshot;
  canRead: boolean;
}) {
  const { connection, environmentId, label } = environment;
  const connected = connection.phase === "connected";
  const query = useEnvironmentQuery(
    connected && canRead ? memorySnapshot({ environmentId, input: { statusOnly: true } }) : null,
  );
  if (connection.phase === "available" || connection.phase === "connecting") return null;
  if (connection.phase === "reconnecting" || connection.phase === "offline")
    return <AfterSyncCycles label={label} problem="unverified" primary={primary} />;
  if (!connected || !canRead || query.error)
    return <MemoryWarning label={label} problem="unverified" primary={primary} />;
  return query.data ? <SyncHealth snapshot={query.data} primary={primary} /> : null;
}

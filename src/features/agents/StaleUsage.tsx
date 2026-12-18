import { shortAge } from "../../../shared/chat-activity";

/** Says the limits beside it are old: their computer didn't answer since. */
export function StaleUsage({
  since,
  now,
  compact = false,
}: {
  /** When they were read; left out while they're current. */
  since: number | undefined;
  now: number;
  /** Beside the readings on one line: only their age. */
  compact?: boolean;
}) {
  if (since === undefined) return null;
  const age = now - since < 60_000 ? undefined : `${shortAge(since, now)} old`;
  return (
    <span
      className="usage-stale"
      title="Couldn’t read the limits again, so these may be out of date"
    >
      {compact
        ? (age ?? "Out of date")
        : ["Couldn’t refresh", age].filter(Boolean).join(", ")}
    </span>
  );
}

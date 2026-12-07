export type GeometryInputState = "unrequested" | "cache" | "archive" | "ready" | "unavailable";

export type GeometryQueueHead =
  | GeometryInputState
  | "catalog"
  | "foreground"
  | "depth"
  | "admission"
  | "idle";

export type GeometryOrderBlock = "foreground" | "protected" | "bypass-limit" | "strict-order";

export type GeometryLookahead<T> = {
  job: T;
  input: GeometryInputState;
  sameTier: boolean;
  independent: boolean;
};

export function planReadyGeometry<T>(
  head: GeometryInputState,
  lookahead: readonly GeometryLookahead<T>[],
  bypassesRemaining: number,
) {
  let ready = 0;
  let eligible = 0;
  let next: T | undefined;
  const blocked = head === "cache" || head === "archive";
  for (const item of lookahead) {
    if (item.input !== "ready") continue;
    ready++;
    if (!item.sameTier || !item.independent) continue;
    eligible++;
    if (blocked && bypassesRemaining > 0) next ??= item.job;
  }
  return { ready, eligible, next };
}

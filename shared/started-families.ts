// Threads another thread's agent started through Relay's tools, grouped under
// that lead the same way in the desktop's Activity and the phone's.
import type { ChatPending, StartedBy } from "./projects";
import { inputBlocksThread, type ThreadInputState } from "./thread-state";
import { waitedOn } from "./waiting";

/** What grouping reads; the phone's thread summaries carry just these. */
export interface FamilyMember extends ThreadInputState {
  id: string;
  created: number;
  startedBy?: StartedBy;
  pending?: readonly ChatPending[];
}

/** Needs the user first, then working, then done; each oldest first. */
const startedRank = (c: FamilyMember) => (c.waiting ? 0 : c.running ? 1 : 2);

export const byStanding = <C extends FamilyMember>(a: C, b: C) =>
  startedRank(a) - startedRank(b) || a.created - b.created;

/**
 * The lead whose family each thread is shown in, when that lead shows. A
 * second opinion on a started thread stands beside it, under the same lead:
 * only a lead's own card lists a family.
 */
function familyLeads<C extends FamilyMember>(
  active: readonly C[],
  resting: ReadonlyMap<string, C>,
) {
  const listed = new Map(active.map((c) => [c.id, c]));
  const leadOf = (c: C | undefined) => {
    const id = c?.startedBy?.chatId;
    return id && (listed.has(id) || resting.has(id)) ? id : undefined;
  };
  const leads = new Map<string, string>();
  for (const c of active) {
    const passed = new Set([c.id]);
    let lead = leadOf(c);
    let next = lead;
    while (next && !passed.has(next)) {
      lead = next;
      passed.add(next);
      next = leadOf(listed.get(next));
    }
    if (lead) leads.set(c.id, lead);
  }
  return leads;
}

/**
 * Activity's cards: threads another thread's agent started sit under their
 * lead, asking first, then working, then done. A settled lead whose threads
 * still show comes back as a header above them, where the first of them would
 * be; `cards` is `top` without those headers.
 */
export function startedFamilies<C extends FamilyMember>(
  active: C[],
  settled: C[] = [],
) {
  const resting = new Map(settled.map((c) => [c.id, c]));
  const leads = familyLeads(active, resting);
  const started = new Map<string, C[]>();
  for (const c of active) {
    const lead = leads.get(c.id);
    if (lead) started.set(lead, [...(started.get(lead) ?? []), c]);
  }
  for (const children of started.values()) children.sort(byStanding);
  const top: C[] = [];
  const headers = new Set<string>();
  for (const c of active) {
    const lead = leads.get(c.id);
    if (!lead) top.push(c);
    else if (resting.has(lead) && !headers.has(lead)) {
      headers.add(lead);
      top.push(resting.get(lead)!);
    }
  }
  return {
    top,
    cards: top.filter((c) => !headers.has(c.id)),
    started,
    /** Settled leads shown as headers, which the Settled shelf leaves out. */
    headers,
  };
}

export type StartedFamilies<C extends FamilyMember = FamilyMember> = ReturnType<
  typeof startedFamilies<C>
>;

/** "4 threads · 1 working · 1 needs you", on the lead's card. */
export function familyLine(started: readonly FamilyMember[]) {
  const asking = started.filter((c) => c.waiting).length;
  const working = started.filter(
    (c) => c.running && !inputBlocksThread(c),
  ).length;
  return [
    `${started.length} thread${started.length === 1 ? "" : "s"}`,
    working && `${working} working`,
    asking && `${asking} need${asking === 1 ? "s" : ""} you`,
    !working && !asking && "all done",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Every thread in the family is done and read: it folds until something happens. */
export const familySettled = <C extends FamilyMember>(
  started: readonly C[],
  unread: (c: C) => boolean,
) =>
  started.every(
    (c) => !c.running && !c.waiting && !waitedOn(c.pending) && !unread(c),
  );

import { ChevronDown, ChevronRight } from "lucide-react";
import {
  familyLine,
  type FamilyMember,
} from "../../../shared/started-families";

/** The threads a card's agent started, listed under it unless folded. */
export interface CardFamily<C extends FamilyMember = FamilyMember> {
  started: C[];
  open: boolean;
  onFold: () => void;
}

/** "2 threads · 1 working" on the lead's card; a click folds or shows them. */
export function FamilyLine({ family }: { family: CardFamily }) {
  return (
    <button
      className="sb-card-family"
      aria-expanded={family.open}
      title={
        family.open
          ? "Fold the threads it started"
          : "Show the threads it started"
      }
      onClick={(e) => {
        e.stopPropagation();
        family.onFold();
      }}
    >
      {family.open ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
      <span>{familyLine(family.started)}</span>
    </button>
  );
}

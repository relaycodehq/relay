import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useAppearance } from "../../lib/appearance";
import { splitDraftKey } from "../../lib/thread-draft";
import { setDecorationsOn, useDecoration } from "./decorations";
import { Frost } from "./frost/frost";
import { useBreath } from "./frost/useBreath";
import { Fuse } from "./fuse";
import { ScenePlayer, wasJustSent } from "./scene-player";
import type { Decoration } from "./season";
import { Snow } from "./snow";
import "./seasonal.css";

const scenes = { snow: Snow, fuse: Fuse, frost: Frost };

const isNewPrompt = (draftKey: string) =>
  !!splitDraftKey(draftKey)?.thread.startsWith("new:");

interface DecorProps {
  draft: { key: string; text: string };
  /** Owns the composer's dictation. */
  dictation: object;
}

/** What the composer it's in wears at this time of year. */
export function SeasonalDecor(props: DecorProps) {
  const decoration = useDecoration();
  if (!decoration) return null;
  return <Decor key={decoration} decoration={decoration} {...props} />;
}

function Decor({
  decoration,
  draft,
  dictation,
}: DecorProps & { decoration: Decoration }) {
  const { key: draftKey, text } = draft;
  const under = useRef<HTMLCanvasElement>(null);
  const over = useRef<HTMLCanvasElement>(null);
  const player = useRef<ScenePlayer>(null);
  const [form, setForm] = useState<HTMLFormElement | null>(null);
  const isDark = useAppearance().palette.kind === "dark";
  useLayoutEffect(() => setForm(under.current!.closest("form")), []);

  // A thread opens in a composer of its own once its first message went.
  const [isBeginning] = useState(() => isNewPrompt(draftKey) || wasJustSent());
  useEffect(() => {
    if (!form) return;
    const playing = new ScenePlayer(
      new scenes[decoration](),
      isDark,
      form,
      under.current!,
      over.current!,
    );
    player.current = playing;
    if (isBeginning) playing.begin();
    return () => {
      playing.stop();
      player.current = null;
    };
  }, [form, decoration, isDark, isBeginning]);

  useBreath(player, dictation, decoration === "frost");

  const seen = useRef({ draftKey, text });
  useEffect(() => {
    const before = seen.current;
    seen.current = { draftKey, text };
    // Another thread's draft, or one synced from the phone, wasn't typed here.
    const isTyped =
      before.draftKey === draftKey &&
      before.text !== text &&
      !!text &&
      !!form?.contains(document.activeElement);
    if (isTyped) player.current?.typed();
  }, [form, draftKey, text]);

  return (
    <>
      <canvas
        ref={under}
        className="seasonal-under"
        data-decoration={decoration}
        aria-hidden
      />
      <button
        type="button"
        className="seasonal-dismiss"
        aria-label="Turn off seasonal decorations"
        title="Turn off seasonal decorations · Settings → Appearance turns them back on"
        onClick={() => setDecorationsOn(false)}
      >
        <X size={14} />
      </button>
      {/* The composer clips what's in it, so this part goes beside it. */}
      {form?.parentElement &&
        createPortal(
          <canvas ref={over} className="seasonal-over" aria-hidden />,
          form.parentElement,
        )}
    </>
  );
}

import { useEffect, type RefObject } from "react";
import { dictationMicrophone } from "../../dictation/audio/microphones";
import { useDictation } from "../../dictation/audio/session";
import type { ScenePlayer } from "../scene-player";
import { openBreathMic, type BreathMic } from "./breath";

/**
 * Lets the frost hear breath while the composer `dictation` belongs to is
 * dictating. It listens for itself: dictation cleans up its own sound, and
 * would take breath for noise.
 */
export function useBreath(
  player: RefObject<ScenePlayer | null>,
  dictation: object,
  isWanted: boolean,
) {
  const { phase, owner } = useDictation();
  const isListening = isWanted && phase === "listening" && owner === dictation;
  useEffect(() => {
    if (!isListening) return;
    let isOver = false;
    let mic: BreathMic | undefined;
    openBreathMic(dictationMicrophone() || undefined)
      .then((opened) => {
        if (isOver) return opened.close();
        mic = opened;
        player.current?.listen(opened);
      })
      .catch((error) => console.warn("The frost can't hear breath:", error));
    return () => {
      isOver = true;
      player.current?.listen(undefined);
      mic?.close();
    };
  }, [player, isListening]);
}

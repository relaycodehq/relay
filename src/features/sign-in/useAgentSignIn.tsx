import { useState, type ReactNode } from "react";
import type { AgentProvider } from "../../../shared/agents";
import { errorMessage } from "../../../shared/error-message";
import { useAgentAccounts } from "../accounts/agent-accounts";
import { SignInCode } from "../accounts/SignInCode";
import { prefillSignIn } from "../terminal/thread-terminals";
import { signInAgent } from "../updates/agent-updates";
import { OpenCodeSignIn } from "./OpenCodeSignIn";
import { signInOffer, type SignInOffer } from "./sign-in-offer";

/** Where the agent runs that signs in. */
export interface SignInPlace {
  /** The thread whose terminal a login is typed into; none in Settings. */
  projectId?: string;
  chatId?: string | null;
  /** The paired computer the project lives on: its terminal, its login. */
  computer?: { id: string; name: string };
  /** The folder OpenCode's providers are connected for. */
  directory?: string;
}

type SignInState = "idle" | "waiting" | "busy" | "manual" | "failed";

/**
 * Signing a signed-out agent in, the same way wherever it's offered: its own
 * login typed into the thread's terminal, Relay's browser sign-in, or
 * OpenCode's dialog. `start` resolves true once it's under way or done;
 * render `dialog` and show `hint` beside the button, or `codeForm` in the
 * hint's place while there is one.
 */
export function useAgentSignIn(provider: AgentProvider, place: SignInPlace) {
  const offer = signInOffer(provider, { away: !!place.computer });
  const [state, setState] = useState<SignInState>("idle");
  const [error, setError] = useState<string>();
  const [dialog, setDialog] = useState(false);
  // Read from the sign-in itself: it goes on when what started it is closed.
  const signingIn = useAgentAccounts()?.signingIn;
  const codePage =
    offer?.via === "relay" && signingIn?.provider === provider
      ? signingIn.codePage
      : undefined;

  async function start() {
    if (!offer) return false;
    if (offer.via === "opencode") {
      setDialog(true);
      return true;
    }
    // No thread, as in Settings: no terminal to type it into.
    if (offer.via === "terminal" && !place.projectId) {
      setState("manual");
      return false;
    }
    setState("waiting");
    setError(undefined);
    try {
      if (offer.via === "relay") await signInAgent(provider);
      else if (
        !(await prefillSignIn(place.projectId!, place.chatId ?? null, provider))
      ) {
        setState("busy");
        return false;
      }
      setState("idle");
      return true;
    } catch (e) {
      if (errorMessage(e).includes("Sign-in cancelled.")) {
        setState("idle");
        return false;
      }
      setError(errorMessage(e));
      setState(offer.via === "relay" ? "failed" : "busy");
      return false;
    }
  }

  const hint = hintFor(offer, state, error);

  return {
    offer,
    /** "waiting" while the terminal opens or the browser sign-in runs. */
    state: codePage ? "waiting" : state,
    start,
    hint,
    /** Where the user pastes the code their browser shows, while one is needed. */
    codeForm: codePage && (
      <>
        <SignInCode
          page={codePage}
          onError={(e) => {
            setError(errorMessage(e));
            setState("failed");
          }}
        />
        {state === "failed" && hint && (
          <p className="agent-setup-hint" role="alert">
            {hint}
          </p>
        )}
      </>
    ),
    dialog: dialog && (
      <OpenCodeSignIn
        directory={place.directory}
        onClose={() => setDialog(false)}
      />
    ),
  };
}

/** What to tell the user beside the button, once there is something. */
function hintFor(
  offer: SignInOffer | undefined,
  state: SignInState,
  error: string | undefined,
): ReactNode {
  if (state === "waiting" && offer?.via === "relay")
    return "Finish signing in in your browser.";
  if (state === "busy" && offer?.via === "terminal")
    return (
      <>
        Couldn't type the sign-in into the terminal; a command may still be
        running there. Run <code>{offer.command}</code> there once it's free.
      </>
    );
  if (state === "manual" && offer?.via === "terminal")
    return (
      <>
        Run <code>{offer.command}</code> in a terminal to sign in.
      </>
    );
  if (state !== "failed") return undefined;
  return error
    ? `Signing in didn't finish: ${error}`
    : "Signing in didn't finish. Try again.";
}

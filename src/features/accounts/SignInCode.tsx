import { useState } from "react";
import { api } from "../../lib/api";
import { Spinner } from "../../ui/ui";
import "./sign-in-code.css";

/**
 * Takes the code Google's page shows once the user has signed in there, for
 * a sign-in the browser can't hand back to the CLI by itself.
 */
export function SignInCode({
  page,
  onError,
}: {
  /** Where the code is, to open again if the browser didn't. */
  page: string;
  onError: (error: unknown) => void;
}) {
  const [code, setCode] = useState("");
  const [checking, setChecking] = useState(false);

  async function enter() {
    setChecking(true);
    try {
      await api.enterAgentAccountSignInCode(code.trim());
    } catch (error) {
      setChecking(false);
      onError(error);
    }
  }

  return (
    <form
      className="sign-in-code"
      onSubmit={(e) => {
        e.preventDefault();
        if (code.trim()) void enter();
      }}
    >
      <label>
        Sign in with Google in your browser, then paste the code here.
        <input
          autoFocus
          autoComplete="off"
          spellCheck={false}
          aria-label="Sign-in code"
          placeholder="Code from Google"
          value={code}
          disabled={checking}
          onChange={(e) => setCode(e.target.value)}
        />
      </label>
      <div className="sign-in-code-actions">
        <button
          type="submit"
          className="primary"
          disabled={checking || !code.trim()}
        >
          {checking && <Spinner size={12} steady />}
          {checking ? "Signing in…" : "Sign in"}
        </button>
        <button
          type="button"
          onClick={() => api.cancelAgentAccountSignIn().catch(onError)}
        >
          Cancel
        </button>
        <button
          type="button"
          className="text-button"
          onClick={() => api.openExternal(page).catch(onError)}
        >
          Open Google again
        </button>
      </div>
    </form>
  );
}

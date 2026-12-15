import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, type User } from "../api";
import { useApp } from "../app-state";
import { MailIcon, XIcon } from "./Icons";

declare global {
  interface Window {
    google?: any;
  }
}

let gisLoading: Promise<void> | null = null;
function loadGis(): Promise<void> {
  if (window.google?.accounts?.id) return Promise.resolve();
  if (!gisLoading) {
    gisLoading = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "https://accounts.google.com/gsi/client";
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => {
        gisLoading = null;
        reject(new Error("Couldn't load Google sign-in."));
      };
      document.head.appendChild(s);
    });
  }
  return gisLoading;
}

export function SignInSheet() {
  const { signInOpen, closeSignIn, signInReason, config, setUser, toast } = useApp();
  const [step, setStep] = useState<"choose" | "code">("choose");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const googleBtn = useRef<HTMLDivElement>(null);

  const done = (user: User) => {
    setUser(user);
    closeSignIn();
    toast(`Signed in as ${user.email}`);
    setStep("choose");
    setCode("");
  };

  useEffect(() => {
    if (!signInOpen) {
      setError("");
      return;
    }
    if (!config?.googleClientId || step !== "choose") return;
    let cancelled = false;
    loadGis()
      .then(() => {
        if (cancelled || !googleBtn.current) return;
        window.google.accounts.id.initialize({
          client_id: config.googleClientId,
          callback: async (resp: { credential: string }) => {
            setBusy(true);
            setError("");
            try {
              const r = await api<{ user: User }>("/api/auth/google", { method: "POST", body: { credential: resp.credential } });
              done(r.user);
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          },
          ux_mode: "popup",
          use_fedcm_for_prompt: true,
        });
        googleBtn.current.innerHTML = "";
        window.google.accounts.id.renderButton(googleBtn.current, {
          theme: "filled_black",
          size: "large",
          shape: "pill",
          text: "continue_with",
          width: Math.min(320, googleBtn.current.clientWidth || 320),
        });
      })
      .catch((e) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signInOpen, config?.googleClientId, step]);

  if (!signInOpen) return null;

  const sendCode = async (e?: FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("/api/auth/email/start", { method: "POST", body: { email } });
      setStep("code");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const verify = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const r = await api<{ user: User }>("/api/auth/email/verify", { method: "POST", body: { email, code } });
      done(r.user);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="sheet-backdrop" onClick={closeSignIn} role="presentation">
      <div className="sheet glass" role="dialog" aria-modal="true" aria-labelledby="signin-title" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <h2 id="signin-title">Sign in</h2>
          <button className="icon-btn" onClick={closeSignIn} aria-label="Close">
            <XIcon />
          </button>
        </div>
        {signInReason && <p className="muted">{signInReason}</p>}

        {step === "choose" && (
          <>
            {config?.googleClientId ? <div ref={googleBtn} className="google-btn" /> : null}
            {config?.googleClientId && <div className="divider"><span>or</span></div>}
            <form onSubmit={sendCode} className="stack">
              <label className="field">
                <span>Email</span>
                <input type="email" required autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
              </label>
              <button className="btn primary block" disabled={busy || !email}>
                <MailIcon size={18} /> {busy ? "Sending…" : "Email me a sign-in code"}
              </button>
            </form>
          </>
        )}

        {step === "code" && (
          <form onSubmit={verify} className="stack">
            <p>
              We sent a 6-digit code to <b>{email}</b>. It expires in 10 minutes.
            </p>
            <label className="field">
              <span>Code</span>
              <input
                className="code-input"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="\d{6}"
                maxLength={6}
                required
                autoFocus
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
              />
            </label>
            <button className="btn primary block" disabled={busy || code.length !== 6}>
              {busy ? "Checking…" : "Sign in"}
            </button>
            <div className="row-between">
              <button type="button" className="link-btn" onClick={() => setStep("choose")}>
                Use a different email
              </button>
              <button type="button" className="link-btn" onClick={() => sendCode()} disabled={busy}>
                Send a new code
              </button>
            </div>
          </form>
        )}

        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <p className="fine">Signing in lets you submit venues and request songs. We only use your email to sign you in.</p>
      </div>
    </div>
  );
}

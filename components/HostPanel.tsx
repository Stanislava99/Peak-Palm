"use client";

import { useEffect, useRef, useState } from "react";

export function HostLogin({ needsCode, emailLogin, passwordLogin }: { needsCode: boolean; emailLogin: boolean; passwordLogin: boolean }) {
  const [mode, setMode] = useState<"email" | "password">(emailLogin ? "email" : "password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event?: React.FormEvent, codeNow = code) {
    event?.preventDefault();
    if (busy) return;
    if (mode === "password" && needsCode && codeNow.length !== CODE_LENGTH) return setError("Enter all 6 digits of the code.");
    setBusy(true);
    setError(null);
    const response = await fetch("/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(mode === "email" ? { email } : { password, code: codeNow }),
    });
    const data = (await response.json().catch(() => ({}))) as { ok?: boolean; message?: string; error?: string };
    setBusy(false);
    if (!response.ok) {
      setCode("");
      return setError(data.error ?? "Sorry, that didn’t go through. Please try again.");
    }
    if (mode === "email") setNotice(data.message ?? "Check your inbox.");
    else window.location.reload();
  }

  if (notice) {
    return (
      <div className="host-login">
        <p className="host-ok">{notice}</p>
        <p className="checkout-fine">Open the link on this device. You can close this tab.</p>
      </div>
    );
  }

  return (
    <form className="host-login" onSubmit={submit}>
      {mode === "email" ? (
        <label>
          <span>Your admin email</span>
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
        </label>
      ) : (
        <>
          <label>
            <span>Admin password</span>
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
          </label>
          {needsCode ? (
            <CodeField value={code} onChange={setCode} disabled={busy} onComplete={(c) => (password ? submit(undefined, c) : undefined)} />
          ) : null}
        </>
      )}
      {error ? <p className="reserve-error">{error}</p> : null}
      <button className="button primary" type="submit" disabled={busy}>
        {busy ? "Working…" : mode === "email" ? "Email me a sign-in link" : "Sign in"}
      </button>
      {emailLogin && passwordLogin ? (
        <button className="link-button" type="button" onClick={() => setMode(mode === "email" ? "password" : "email")}>
          {mode === "email" ? "Use the password instead" : "Use an email link instead"}
        </button>
      ) : null}
    </form>
  );
}

const CODE_LENGTH = 6;

/**
 * The authenticator code as six separate boxes. Typing moves to the next box, Backspace goes back, and pasting
 * or phone autofill spreads the digits across all six. Calls onComplete as soon as the sixth digit is in.
 */
function CodeField({
  value,
  onChange,
  onComplete,
  disabled,
  autoFocus,
}: {
  value: string;
  onChange: (v: string) => void;
  onComplete?: (code: string) => void;
  disabled?: boolean;
  autoFocus?: boolean;
}) {
  const boxes = useRef<Array<HTMLInputElement | null>>([]);
  // The code as typed so far, updated at once so fast typing doesn't read a value React hasn't shown yet.
  const current = useRef(value);
  current.current = value;
  const digits = Array.from({ length: CODE_LENGTH }, (_, i) => value[i] ?? "");

  useEffect(() => {
    if (autoFocus) boxes.current[0]?.focus();
  }, [autoFocus]);

  // After a wrong code (the check finishes and the parent clears the value), put the cursor back in the first box.
  const wasDisabled = useRef(false);
  useEffect(() => {
    if (wasDisabled.current && !disabled && value === "") boxes.current[0]?.focus();
    wasDisabled.current = Boolean(disabled);
  }, [value, disabled]);

  function update(next: string, focusIndex: number) {
    const clean = next.replace(/\D/g, "").slice(0, CODE_LENGTH);
    current.current = clean;
    onChange(clean);
    boxes.current[Math.min(focusIndex, CODE_LENGTH - 1)]?.focus();
    if (clean.length === CODE_LENGTH) onComplete?.(clean);
  }

  function typed(index: number, raw: string) {
    const added = raw.replace(/\D/g, "");
    if (!added) return;
    // One digit fills this box; several (paste, phone autofill) fill from here onwards.
    const code = current.current;
    update(code.slice(0, index) + added + code.slice(index + added.length), Math.min(code.slice(0, index).length + added.length, CODE_LENGTH - 1));
  }

  function key(index: number, event: React.KeyboardEvent<HTMLInputElement>) {
    const code = current.current;
    if (event.key === "Backspace") {
      event.preventDefault();
      if (code[index]) update(code.slice(0, index) + code.slice(index + 1), index);
      else if (index > 0) update(code.slice(0, index - 1) + code.slice(index), index - 1);
    } else if (event.key === "ArrowLeft" && index > 0) {
      event.preventDefault();
      boxes.current[index - 1]?.focus();
    } else if (event.key === "ArrowRight" && index < CODE_LENGTH - 1) {
      event.preventDefault();
      boxes.current[index + 1]?.focus();
    }
  }

  return (
    <fieldset className="code-field" disabled={disabled}>
      <legend>6-digit code from your authenticator app</legend>
      <div className="code-boxes">
        {digits.map((digit, index) => (
          <input
            key={index}
            ref={(el) => {
              boxes.current[index] = el;
            }}
            value={digit}
            onChange={(e) => typed(index, e.target.value.replace(digit, "") || e.target.value)}
            onBeforeInput={(e) => {
              // Handle it ourselves when the box's 1-character limit would get in the way: a box that already
              // has a digit, or several digits arriving at once (autofill, some keyboards and password managers).
              const data = (e.nativeEvent as InputEvent).data ?? "";
              if (/\d/.test(data) && (data.length > 1 || current.current[index])) {
                e.preventDefault();
                typed(index, data);
              }
            }}
            onKeyDown={(e) => key(index, e)}
            onFocus={(e) => e.target.select()}
            onPaste={(e) => {
              e.preventDefault();
              update(e.clipboardData.getData("text"), CODE_LENGTH);
            }}
            inputMode="numeric"
            autoComplete={index === 0 ? "one-time-code" : "off"}
            maxLength={index === 0 ? CODE_LENGTH : 1}
            aria-label={`Digit ${index + 1} of ${CODE_LENGTH}`}
          />
        ))}
      </div>
    </fieldset>
  );
}

/** Opened from the emailed link. The token stays in the URL fragment, so it never reaches server logs. */
export function VerifyLogin({ needsCode }: { needsCode: boolean }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const token = typeof window === "undefined" ? "" : new URLSearchParams(window.location.hash.slice(1)).get("t") ?? "";
  let who = "";
  try {
    who = token ? atob(token.split(".")[3].replace(/-/g, "+").replace(/_/g, "/")) : "";
  } catch {
    who = "";
  }

  async function submit(event?: React.FormEvent, codeNow = code) {
    event?.preventDefault();
    if (busy) return;
    if (needsCode && codeNow.length !== CODE_LENGTH) return setError("Enter all 6 digits of the code.");
    setBusy(true);
    setError(null);
    const response = await fetch("/api/admin/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, code: codeNow }),
    });
    const data = (await response.json().catch(() => ({}))) as { error?: string };
    if (response.ok) {
      history.replaceState(null, "", "/admin/verify");
      window.location.assign("/admin");
      return;
    }
    setBusy(false);
    setCode("");
    setError(data.error ?? "Sorry, that didn’t go through. Please try again.");
  }

  if (!token) {
    return (
      <div className="host-login">
        <p className="reserve-error">This sign-in link is incomplete. Request a new one.</p>
        <a className="button primary" href="/admin">Back to sign in</a>
      </div>
    );
  }

  return (
    <form className="host-login" onSubmit={submit}>
      {who ? <p className="checkout-fine" style={{ textAlign: "left", margin: 0 }}>Signing in as <b>{who}</b></p> : null}
      {needsCode ? <CodeField value={code} onChange={setCode} disabled={busy} autoFocus onComplete={(c) => submit(undefined, c)} /> : null}
      {error ? <p className="reserve-error" role="alert">{error}</p> : null}
      <button className="button primary" type="submit" disabled={busy}>
        {busy ? "Checking…" : "Sign in to the admin page"}
      </button>
    </form>
  );
}

export function HostLogout() {
  return (
    <button
      className="button ghost"
      type="button"
      onClick={async () => {
        await fetch("/api/admin/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ logout: true }) });
        window.location.reload();
      }}
    >
      Log out
    </button>
  );
}

type Action = "accept" | "decline" | "cash-received" | "cash-undo" | "review-request" | "review-publish" | "review-hide" | "resend-emails";

export function HostActions({ id, status, balancePaid }: { id: string; status: string; balancePaid: boolean }) {
  const [busy, setBusy] = useState<Action | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);

  async function run(action: Action, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(action);
    setError(null);
    setMessage(null);
    const response = await fetch("/api/admin/action", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, action }),
    });
    const data = (await response.json()) as { ok?: boolean; message?: string; error?: string; url?: string };
    setBusy(null);
    if (!response.ok || !data.ok) {
      setError(data.error ?? "Sorry, that didn’t go through. Please try again.");
      return;
    }
    setMessage(data.message ?? "Done.");
    if (data.url) setLink(data.url);
    else window.setTimeout(() => window.location.reload(), 1200);
  }

  return (
    <div className="host-actions">
      {status === "pending" ? (
        <>
          <button className="button primary" type="button" disabled={Boolean(busy)} onClick={() => run("accept")}
            title="Confirms the stay and emails the guest their confirmation with the PDF">
            {busy === "accept" ? "Confirming…" : "Confirm booking"}
          </button>
          <button
            className="button ghost"
            type="button"
            disabled={Boolean(busy)}
            onClick={() => run("decline", "Decline this booking?\n\nThe guest gets their full deposit back and a polite email letting them know.")}
          >
            {busy === "decline" ? "Declining…" : "Decline & refund"}
          </button>
        </>
      ) : null}
      {status === "confirmed" && !balancePaid ? (
        <button
          className="button primary"
          type="button"
          disabled={Boolean(busy)}
          onClick={() => run("cash-received", "Mark the balance as received?")}
        >
          {busy === "cash-received" ? "Saving…" : "Balance received"}
        </button>
      ) : null}
      {status === "confirmed" && balancePaid ? (
        <button className="button ghost" type="button" disabled={Boolean(busy)} onClick={() => run("cash-undo", "Undo: mark the balance as not received?")}>
          {busy === "cash-undo" ? "Saving…" : "Undo balance received"}
        </button>
      ) : null}
      {status === "pending" || status === "confirmed" ? (
        <button className="host-link-btn" type="button" disabled={Boolean(busy)} onClick={() => run("resend-emails", status === "pending" ? "Send the “New booking” and “Deposit received” emails again?" : "Send the confirmation email with the PDF to the guest again?")}>
          {busy === "resend-emails" ? "Sending…" : status === "pending" ? "Resend booking emails" : "Resend confirmation to guest"}
        </button>
      ) : null}
      {message ? <p className="host-ok">{message}</p> : null}
      {link ? (
        <p className="host-link">
          <input readOnly value={link} onFocus={(e) => e.target.select()} />
          <button className="button ghost" type="button" onClick={() => navigator.clipboard?.writeText(link)}>
            Copy
          </button>
        </p>
      ) : null}
      {error ? <p className="reserve-error">{error}</p> : null}
    </div>
  );
}

/** Publish / hide a guest review, or (re)send the review request. */
export function ReviewActions({ id, mode }: { id: string; mode: "request" | "pending" | "published" | "hidden" }) {
  const [busy, setBusy] = useState<Action | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(action: Action, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(action);
    setError(null);
    setMessage(null);
    const response = await fetch("/api/admin/action", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, action }),
    });
    const data = (await response.json().catch(() => ({}))) as { ok?: boolean; message?: string; error?: string };
    setBusy(null);
    if (!response.ok || !data.ok) return setError(data.error ?? "Sorry, that didn’t go through. Please try again.");
    setMessage(data.message ?? "Done.");
    window.setTimeout(() => window.location.reload(), 1200);
  }

  return (
    <div className="host-actions">
      {mode === "request" ? (
        <button className="button ghost" type="button" disabled={Boolean(busy)} onClick={() => run("review-request", "Email the guest a link to review their stay?")}>
          {busy === "review-request" ? "Sending…" : "Send review request"}
        </button>
      ) : null}
      {mode === "pending" || mode === "hidden" ? (
        <button className="button primary" type="button" disabled={Boolean(busy)} onClick={() => run("review-publish")}>
          {busy === "review-publish" ? "Publishing…" : "Publish on the website"}
        </button>
      ) : null}
      {mode === "pending" || mode === "published" ? (
        <button className="button ghost" type="button" disabled={Boolean(busy)} onClick={() => run("review-hide", "Keep this review off the website?")}>
          {busy === "review-hide" ? "Saving…" : mode === "published" ? "Remove from website" : "Don’t publish"}
        </button>
      ) : null}
      {message ? <p className="host-ok">{message}</p> : null}
      {error ? <p className="reserve-error">{error}</p> : null}
    </div>
  );
}

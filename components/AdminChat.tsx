"use client";

import { useState, type FormEvent } from "react";

/** Reply box under a website chat in the admin inbox. */
export function ChatReply({ id }: { id: string }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    setError(null);
    const response = await fetch("/api/admin/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "reply", id, text }),
    }).catch(() => null);
    const data = (await response?.json().catch(() => ({}))) as { ok?: boolean; message?: string; error?: string } | undefined;
    setBusy(false);
    if (!response?.ok || !data?.ok) {
      setError(data?.error ?? "Sorry, that didn’t go through. Please try again.");
      return;
    }
    setText("");
    setNote(data.message ?? "Sent.");
    window.setTimeout(() => window.location.reload(), 900);
  }

  return (
    <form className="adm-chat-reply" onSubmit={submit}>
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} placeholder="Write a reply…" aria-label="Reply to the guest" maxLength={2000} />
      <button className="adm-btn is-primary" type="submit" disabled={busy || !text.trim()}>
        {busy ? "Sending…" : "Send"}
      </button>
      {error ? <p className="reserve-error">{error}</p> : null}
      {note ? <p className="adm-sub">{note}</p> : null}
    </form>
  );
}

/** Setup: registers this site's webhook with the Telegram bot. */
export function ConnectTelegram({ connected }: { connected: boolean }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setBusy(true);
    setError(null);
    setNote(null);
    const response = await fetch("/api/admin/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "connect-telegram" }),
    }).catch(() => null);
    const data = (await response?.json().catch(() => ({}))) as { ok?: boolean; message?: string; error?: string } | undefined;
    setBusy(false);
    if (!response?.ok || !data?.ok) setError(data?.error ?? "Sorry, that didn’t go through.");
    else setNote(data.message ?? "Connected.");
  }

  return (
    <div className="adm-actions">
      <button className="adm-btn" type="button" onClick={run} disabled={busy}>
        {busy ? "Connecting…" : connected ? "Reconnect Telegram" : "Connect Telegram"}
      </button>
      {error ? <span className="reserve-error">{error}</span> : null}
      {note ? <span className="adm-sub">{note}</span> : null}
    </div>
  );
}

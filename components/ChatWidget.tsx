"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { track } from "@/lib/track";

type Message = { id: number; sender: "guest" | "host"; author: string; body: string; at: string };
type Saved = { id: string; token: string; seen?: number };

const STORE = "seaski-chat";
const HIDDEN = /^\/(admin|host|checkout|cancel|review|unsubscribe)(\/|$)/;
const MAX = 1000;

function propertyFor(path: string) {
  if (path.startsWith("/villa-kaja")) return "kaja";
  if (path.startsWith("/janis")) return "janis";
  return null;
}

function load(): Saved | null {
  try {
    const raw = window.localStorage.getItem(STORE);
    const saved = raw ? (JSON.parse(raw) as Saved) : null;
    return saved?.id && saved.token ? saved : null;
  } catch {
    return null;
  }
}

function save(value: Saved) {
  try {
    window.localStorage.setItem(STORE, JSON.stringify(value));
  } catch {
    /* private mode: the chat still works until the page is closed */
  }
}

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/**
 * The chat bubble on the public pages. Messages go to the hosts' Telegram group (or email);
 * their replies appear here. Nothing is stored in the browser until the guest sends a first message.
 */
export function ChatWidget({ hosts }: { hosts: string }) {
  const pathname = usePathname() ?? "/";
  const [open, setOpen] = useState(false);
  const [chat, setChat] = useState<Saved | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [hasEmail, setHasEmail] = useState(false);
  const [text, setText] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unread, setUnread] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const lastId = messages.length ? messages[messages.length - 1].id : 0;
  const lastIdRef = useRef(0);
  const openRef = useRef(false);
  lastIdRef.current = lastId;
  openRef.current = open;

  useEffect(() => {
    setChat(load());
    const fromHash = () => {
      if (window.location.hash === "#chat") setOpen(true);
    };
    fromHash();
    window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
  }, []);

  const poll = useCallback(
    async (current: Saved, after: number) => {
      const response = await fetch(`/api/chat?id=${encodeURIComponent(current.id)}&after=${after}`, {
        headers: { "x-chat-token": current.token },
        cache: "no-store",
      }).catch(() => null);
      if (!response) return;
      if (response.status === 404) {
        // The chat was deleted (or the browser holds an old one): start fresh next time.
        try {
          window.localStorage.removeItem(STORE);
        } catch {
          /* ignore */
        }
        setChat(null);
        setMessages([]);
        return;
      }
      if (!response.ok) return;
      const data = (await response.json()) as { messages: Message[]; hasEmail: boolean };
      setHasEmail(data.hasEmail);
      if (!data.messages.length) return;
      setMessages((old) => {
        const known = new Set(old.map((m) => m.id));
        const fresh = data.messages.filter((m) => !known.has(m.id));
        return fresh.length ? [...old, ...fresh] : old;
      });
    },
    [],
  );

  // First load, then keep checking: often while the chat is open, now and then while it's closed.
  const chatId = chat?.id;
  const chatToken = chat?.token;
  useEffect(() => {
    if (!chatId || !chatToken) return;
    const current = { id: chatId, token: chatToken };
    let stopped = false;
    let timer = 0;
    const tick = async () => {
      if (stopped) return;
      if (document.visibilityState === "visible") await poll(current, lastIdRef.current);
      if (!stopped) timer = window.setTimeout(tick, openRef.current ? 4000 : 30000);
    };
    tick();
    const wake = () => {
      if (document.visibilityState === "visible") {
        window.clearTimeout(timer);
        tick();
      }
    };
    document.addEventListener("visibilitychange", wake);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [chatId, chatToken, poll]);

  // Unread host replies while the chat is closed.
  useEffect(() => {
    if (!chat) return;
    const seen = chat.seen ?? 0;
    if (open) {
      if (lastId > seen) {
        const next = { ...chat, seen: lastId };
        save(next);
        setChat(next);
      }
      setUnread(0);
    } else {
      setUnread(messages.filter((m) => m.sender === "host" && m.id > seen).length);
    }
  }, [open, lastId, messages, chat]);

  useEffect(() => {
    if (open) listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [open, messages.length]);

  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => inputRef.current?.focus(), 60);
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (HIDDEN.test(pathname)) return null;

  const property = propertyFor(pathname);
  const house = property === "kaja" ? "Villa Kaja" : property === "janis" ? "Jani’s Beach House" : "our two houses";

  async function send(event?: FormEvent) {
    event?.preventDefault();
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    setError(null);
    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "send",
          id: chat?.id,
          token: chat?.token,
          property,
          page: pathname,
          name: chat ? undefined : name,
          email: chat ? undefined : email,
          text: body,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { ok?: boolean; error?: string; message?: Message; id?: string; token?: string };
      if (!response.ok || !data.ok || !data.message) {
        setError(data.error ?? "The message didn’t go through. Please try again.");
        return;
      }
      if (data.id && data.token) {
        const next = { id: data.id, token: data.token, seen: data.message.id };
        save(next);
        setChat(next);
        setHasEmail(Boolean(email.trim()));
        track("Chat started", { house: property ?? "home" });
      }
      setMessages((old) => (old.some((m) => m.id === data.message!.id) ? old : [...old, data.message!]));
      setText("");
    } catch {
      setError("The message didn’t go through. Check your connection and try again.");
    } finally {
      setSending(false);
    }
  }

  async function saveEmail(event: FormEvent) {
    event.preventDefault();
    if (!chat || !contactEmail.trim()) return;
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "contact", id: chat.id, token: chat.token, email: contactEmail }),
    }).catch(() => null);
    const data = (await response?.json().catch(() => ({}))) as { ok?: boolean; error?: string } | undefined;
    if (response?.ok && data?.ok) setHasEmail(true);
    else setError(data?.error ?? "That email couldn’t be saved.");
  }

  function onKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      send();
    }
  }

  const waiting = messages.length > 0 && messages[messages.length - 1].sender === "guest";

  return (
    <>
      {open ? (
        <section className="chat-panel" role="dialog" aria-label={`Chat with ${hosts}`}>
          <header className="chat-head">
            <span className="chat-avatar" aria-hidden="true">
              {hosts.charAt(0)}
            </span>
            <div>
              <b>{hosts}</b>
              <small>Your hosts · usually reply quickly during the day</small>
            </div>
            <button type="button" className="chat-close" onClick={() => setOpen(false)} aria-label="Close the chat">
              ×
            </button>
          </header>

          <div className="chat-list" ref={listRef} aria-live="polite">
            <p className="chat-msg is-host">
              <span>
                Hi! 👋 Ask us anything about {house}: dates, prices, arrival, extra beds, the area. We answer here ourselves, not a robot.
              </span>
            </p>
            {messages.map((m) => (
              <p key={m.id} className={`chat-msg is-${m.sender}`}>
                {m.sender === "host" ? <b className="chat-author">{m.author}</b> : null}
                <span>{m.body}</span>
                <small>{time(m.at)}</small>
              </p>
            ))}
            {waiting ? (
              <p className="chat-note">
                Sent to {hosts}. You can close this window: the reply will appear here{hasEmail ? " and we’ll email it to you" : ""}.
              </p>
            ) : null}
            {chat && !hasEmail ? (
              <form className="chat-email" onSubmit={saveEmail}>
                <label htmlFor="chat-contact">In case you leave the page, where can we email the reply?</label>
                <div>
                  <input
                    id="chat-contact"
                    type="email"
                    autoComplete="email"
                    placeholder="you@example.com"
                    value={contactEmail}
                    onChange={(e) => setContactEmail(e.target.value)}
                  />
                  <button type="submit">Save</button>
                </div>
              </form>
            ) : null}
          </div>

          <form className="chat-compose" onSubmit={send}>
            {!chat ? (
              <div className="chat-who">
                <input aria-label="Your name (optional)" placeholder="Name (optional)" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
                <input
                  aria-label="Your email (optional)"
                  placeholder="Email (optional)"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  maxLength={160}
                />
              </div>
            ) : null}
            {error ? <p className="chat-error">{error}</p> : null}
            <div className="chat-row">
              <textarea
                ref={inputRef}
                rows={1}
                placeholder="Write a message…"
                aria-label="Your message"
                value={text}
                maxLength={MAX}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={onKey}
              />
              <button type="submit" disabled={sending || !text.trim()} aria-label="Send">
                <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
                  <path d="M4 12 20 4l-6 16-2.5-6.5z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
                </svg>
              </button>
            </div>
            <small className="chat-fine">
              By chatting you agree we keep these messages to answer you. <a href="/privacy">Privacy</a>
            </small>
          </form>
        </section>
      ) : null}

      <button
        type="button"
        className={`chat-fab${open ? " is-open" : ""}`}
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={open ? "Close the chat" : `Chat with ${hosts}${unread ? ` (${unread} new)` : ""}`}
      >
        {open ? (
          <span aria-hidden="true" className="chat-fab-x">×</span>
        ) : (
          <>
            <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
              <path
                d="M4 5.5h16v10H9l-4.5 4v-4H4z"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinejoin="round"
              />
            </svg>
            <span className="chat-fab-label">Chat with us</span>
          </>
        )}
        {unread && !open ? <em>{unread}</em> : null}
      </button>
    </>
  );
}

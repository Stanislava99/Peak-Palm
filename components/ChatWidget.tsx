"use client";

import { usePathname } from "next/navigation";
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode, type TouchEvent } from "react";
import { track } from "@/lib/track";

type Message = { id: number; sender: "guest" | "host"; author: string; body: string; at: string };
/** A message on screen: saved ones have a numeric id; ones still on their way have a local key. */
type Shown = Message & { key: string; state?: "sending" | "failed" };
type Saved = { id: string; token: string; seen?: number; noContact?: boolean };

const STORE = "seaski-chat";
const HIDDEN = /^\/(admin|host|checkout|cancel|review|unsubscribe)(\/|$)/;
const MAX = 1000;
const MOBILE = "(max-width: 900px)";

const SUGGESTIONS: Record<"kaja" | "janis" | "home", string[]> = {
  kaja: ["Is it free on my dates?", "Price for my group?", "How far is the gondola?", "Check-in time?"],
  janis: ["Is it free on my dates?", "Price for my group?", "How far is the beach?", "Is there parking?"],
  home: ["Which house suits my group?", "Is it free on my dates?", "Price for my group?", "How do I book direct?"],
};

function propertyFor(path: string) {
  if (path.startsWith("/villa-kaja")) return "kaja" as const;
  if (path.startsWith("/janis")) return "janis" as const;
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

function save(value: Saved | null) {
  try {
    if (value) window.localStorage.setItem(STORE, JSON.stringify(value));
    else window.localStorage.removeItem(STORE);
  } catch {
    /* private mode: the chat still works until the page is closed */
  }
}

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

function dayLabel(iso: string) {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86_400_000);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });
}

/** Links, emails and phone numbers in a host's message become tappable. Everything else stays plain text. */
function linkify(text: string): ReactNode[] {
  const pattern = /(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])|([\w.+-]+@[\w-]+\.[\w.-]+)|(\+\d[\d\s-]{7,}\d)/g;
  const out: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const at = match.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    const [whole, url, email, phone] = match;
    const href = url ? url : email ? `mailto:${email}` : `tel:${phone.replace(/[\s-]/g, "")}`;
    out.push(
      <a key={at} href={href} target={url ? "_blank" : undefined} rel={url ? "noopener noreferrer" : undefined}>
        {whole}
      </a>,
    );
    last = at + whole.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const initials = (hosts: string) =>
  hosts
    .split(/\s*(?:&|and|,)\s*/)
    .map((n) => n.trim().charAt(0))
    .filter(Boolean)
    .slice(0, 2);

/**
 * The chat bubble on the public pages. Messages go to the hosts' Telegram group (or email);
 * their replies appear here. Nothing is stored in the browser until the guest sends a first message.
 */
export function ChatWidget({ hosts }: { hosts: string }) {
  const pathname = usePathname() ?? "/";
  const [open, setOpen] = useState(false);
  const [chat, setChat] = useState<Saved | null>(null);
  const [messages, setMessages] = useState<Shown[]>([]);
  const [hasEmail, setHasEmail] = useState(true);
  const [text, setText] = useState("");
  const [contact, setContact] = useState({ name: "", email: "" });
  const [contactState, setContactState] = useState<"idle" | "saving" | "error">("idle");
  const [skipContact, setSkipContact] = useState(false);
  const pushedRef = useRef(false);
  const [unread, setUnread] = useState(0);
  const [mobile, setMobile] = useState(false);
  const [ios, setIos] = useState(false);
  /** Re-fits the panel to the visible screen right now (set while the chat is open on a phone). */
  const refitRef = useRef<() => void>(() => {});
  /** The keyboard's height, learnt the first time it opens (iPhone), so the next time we can make room in advance. */
  const keyboardRef = useRef(0);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const fabRef = useRef<HTMLButtonElement>(null);
  const saved = messages.filter((m) => !m.state);
  const lastId = saved.length ? saved[saved.length - 1].id : 0;
  const lastIdRef = useRef(0);
  const openRef = useRef(false);
  const chatRef = useRef<Saved | null>(null);
  lastIdRef.current = lastId;
  openRef.current = open;
  chatRef.current = chat;

  useEffect(() => {
    setChat(load());
    setIos(/iP(hone|od|ad)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));
    keyboardRef.current = Number(window.sessionStorage.getItem("seaski-kb")) || 0;
    const media = window.matchMedia(MOBILE);
    const onMedia = () => setMobile(media.matches);
    onMedia();
    media.addEventListener("change", onMedia);
    const fromHash = () => {
      if (window.location.hash === "#chat") setOpen(true);
    };
    fromHash();
    window.addEventListener("hashchange", fromHash);
    return () => {
      media.removeEventListener("change", onMedia);
      window.removeEventListener("hashchange", fromHash);
    };
  }, []);

  const merge = useCallback((incoming: Message[]) => {
    if (!incoming.length) return;
    setMessages((old) => {
      const known = new Set(old.filter((m) => !m.state).map((m) => m.id));
      const fresh = incoming.filter((m) => !known.has(m.id)).map((m) => ({ ...m, key: `m${m.id}` }));
      if (!fresh.length) return old;
      const confirmed = [...old.filter((m) => !m.state), ...fresh].sort((a, b) => a.id - b.id);
      return [...confirmed, ...old.filter((m) => m.state)];
    });
  }, []);

  const poll = useCallback(
    async (current: Saved, after: number) => {
      // While the chat is open and on screen, tell the server what the guest can see (for the 👀 in Telegram).
      const seen = openRef.current && document.visibilityState === "visible" ? `&seen=${lastIdRef.current}` : "";
      const response = await fetch(`/api/chat?id=${encodeURIComponent(current.id)}&after=${after}${seen}`, {
        headers: { "x-chat-token": current.token },
        cache: "no-store",
      }).catch(() => null);
      if (!response) return;
      if (response.status === 404) {
        // The chat was deleted (or the browser holds an old one): start fresh next time.
        save(null);
        setChat(null);
        setMessages([]);
        return;
      }
      if (!response.ok) return;
      const data = (await response.json()) as { messages: Message[]; hasEmail: boolean };
      setHasEmail(data.hasEmail);
      merge(data.messages);
    },
    [merge],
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
      if (!stopped) timer = window.setTimeout(tick, openRef.current ? 3500 : 30000);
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

  // Opening the chat checks for replies straight away.
  useEffect(() => {
    if (open && chatRef.current) poll(chatRef.current, lastIdRef.current);
  }, [open, poll]);

  // Unread replies: badge on the bubble, and "(1) New message" in the tab title while the page is hidden.
  useEffect(() => {
    if (!chat) return;
    const seen = chat.seen ?? 0;
    const visible = typeof document !== "undefined" && document.visibilityState === "visible";
    if (open && visible) {
      if (lastId > seen) {
        const next = { ...chat, seen: lastId };
        save(next);
        setChat(next);
      }
      setUnread(0);
    } else {
      setUnread(saved.filter((m) => m.sender === "host" && m.id > seen).length);
    }
  }, [open, lastId, saved, chat]);

  useEffect(() => {
    const base = document.title.replace(/^\(\d+\) New message · /, "");
    document.title = unread ? `(${unread}) New message · ${base}` : base;
    const onVisible = () => {
      if (document.visibilityState === "visible" && openRef.current && chatRef.current) {
        const next = { ...chatRef.current, seen: lastIdRef.current };
        save(next);
        setChat(next);
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [unread]);

  useLayoutEffect(() => {
    if (open) listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [open, messages.length, hasEmail]);

  // Phones: full screen, page behind doesn't scroll, the keyboard never covers the input, Back closes the chat.
  useEffect(() => {
    if (!open || !mobile) return;
    const html = document.documentElement;
    const scrollY = window.scrollY;
    html.classList.add("chat-locked");
    document.body.style.top = `-${scrollY}px`;
    // The keyboard shrinks the *visible* part of the screen (the visual viewport), and iOS also slides it.
    // Keep the chat exactly over what's visible: set top/height (never animated) once per frame, and keep
    // the newest message in view only if the guest was already at the bottom.
    const vv = window.visualViewport;
    let frame = 0;
    let last = "";
    const fit = () => {
      frame = 0;
      const panel = panelRef.current;
      const list = listRef.current;
      if (!panel || !vv) return;
      const next = `${Math.round(vv.offsetTop)}:${Math.round(vv.height)}`;
      if (next === last) return;
      last = next;
      const keyboard = Math.round(window.innerHeight - vv.height);
      if (keyboard > 120 && keyboard !== keyboardRef.current) {
        keyboardRef.current = keyboard;
        try {
          window.sessionStorage.setItem("seaski-kb", String(keyboard));
        } catch {
          /* ignore */
        }
      }
      const atBottom = !list || list.scrollHeight - list.scrollTop - list.clientHeight < 60;
      panel.style.top = `${Math.round(vv.offsetTop)}px`;
      panel.style.height = `${Math.round(vv.height)}px`;
      if (atBottom && list) list.scrollTop = list.scrollHeight;
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(fit);
    };
    refitRef.current = () => {
      last = "";
      fit();
    };
    fit();
    vv?.addEventListener("resize", schedule);
    vv?.addEventListener("scroll", schedule);
    // A history step for the chat, so the phone's Back button closes it instead of leaving the page.
    if (window.location.hash !== "#chat") {
      history.pushState({ chat: true }, "", "#chat");
      pushedRef.current = true;
    }
    const onBack = () => {
      pushedRef.current = false;
      setOpen(false);
    };
    window.addEventListener("popstate", onBack);
    const panel = panelRef.current;
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      refitRef.current = () => {};
      vv?.removeEventListener("resize", schedule);
      vv?.removeEventListener("scroll", schedule);
      window.removeEventListener("popstate", onBack);
      html.classList.remove("chat-locked");
      document.body.style.top = "";
      if (panel) {
        panel.style.height = "";
        panel.style.top = "";
      }
      window.scrollTo(0, scrollY);
      if (!pushedRef.current && window.location.hash === "#chat") {
        history.replaceState(history.state, "", window.location.pathname + window.location.search);
      }
    };
  }, [open, mobile]);

  useEffect(() => {
    if (!open) return;
    // On phones, don't pop the keyboard up over the welcome and quick questions.
    const t = mobile ? 0 : window.setTimeout(() => inputRef.current?.focus(), 80);
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("keydown", onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mobile]);

  // The text box grows with what's typed (Safari doesn't support CSS field-sizing yet).
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    // scrollHeight leaves out the border; without it the box is 2px short and shows a scrollbar.
    const full = el.scrollHeight + el.offsetHeight - el.clientHeight;
    el.style.height = `${Math.min(full, 128)}px`;
    el.style.overflowY = full > 128 ? "auto" : "hidden";
  }, [text, open]);

  function close() {
    if (pushedRef.current) {
      history.back(); // closes through the popstate handler
    } else setOpen(false);
    window.setTimeout(() => fabRef.current?.focus(), 0);
  }

  if (HIDDEN.test(pathname)) return null;

  const property = propertyFor(pathname);
  const house = property === "kaja" ? "Villa Kaja" : property === "janis" ? "Jani’s Beach House" : "our two houses";
  const letters = initials(hosts);

  async function deliver(body: string, key: string) {
    setMessages((old) => old.map((m) => (m.key === key ? { ...m, state: "sending" } : m)));
    const current = chatRef.current;
    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "send", id: current?.id, token: current?.token, property, page: pathname, text: body }),
      });
      const data = (await response.json().catch(() => ({}))) as { ok?: boolean; error?: string; message?: Message; id?: string; token?: string };
      if (!response.ok || !data.ok || !data.message) throw new Error(data.error);
      if (data.id && data.token) {
        const next = { id: data.id, token: data.token, seen: data.message.id };
        save(next);
        setChat(next);
        setHasEmail(false);
        track("Chat started", { house: property ?? "home" });
      }
      const real = data.message;
      setMessages((old) => {
        const without = old.filter((m) => m.key !== key);
        return without.some((m) => m.id === real.id && !m.state) ? without : [...without.filter((m) => !m.state), { ...real, key: `m${real.id}` }, ...without.filter((m) => m.state)];
      });
    } catch {
      setMessages((old) => old.map((m) => (m.key === key ? { ...m, state: "failed" } : m)));
    }
  }

  function send(body: string) {
    const clean = body.trim().slice(0, MAX);
    if (!clean) return;
    const key = `p${Date.now()}`;
    setMessages((old) => [...old, { id: 0, key, sender: "guest", author: "", body: clean, at: new Date().toISOString(), state: "sending" }]);
    setText("");
    deliver(clean, key);
  }

  function submit(event?: FormEvent) {
    event?.preventDefault();
    send(text);
    inputRef.current?.focus();
  }

  async function saveContact(event: FormEvent) {
    event.preventDefault();
    if (!chat || !contact.email.trim()) return;
    setContactState("saving");
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "contact", id: chat.id, token: chat.token, name: contact.name, email: contact.email }),
    }).catch(() => null);
    const data = (await response?.json().catch(() => ({}))) as { ok?: boolean } | undefined;
    if (response?.ok && data?.ok) {
      setHasEmail(true);
      setContactState("idle");
    } else setContactState("error");
  }

  /**
   * iPhone: Safari slides the whole screen up to show the text box above the keyboard, and only then can
   * the chat be put back, which looks like a jump. So before the keyboard opens, shrink the chat to the
   * space it will leave (its height is remembered, or estimated the first time) and focus without scrolling:
   * the box is already where it needs to be, so Safari has nothing to slide.
   */
  function onTouchEnd(event: TouchEvent<HTMLTextAreaElement>) {
    const el = event.currentTarget;
    if (!ios || !mobile || document.activeElement === el) return;
    event.preventDefault();
    const panel = panelRef.current;
    const keyboard = keyboardRef.current || Math.round(window.innerHeight * 0.42);
    if (panel) {
      panel.style.top = "0px";
      panel.style.height = `${window.innerHeight - keyboard}px`;
    }
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
    el.focus({ preventScroll: true });
  }

  function onBlur() {
    // The keyboard is closing: give the chat its full height back once it's gone.
    window.setTimeout(() => refitRef.current(), 320);
  }

  function onKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter sends on a computer; on a phone Enter makes a new line and the button sends.
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && !mobile) {
      event.preventDefault();
      submit();
    }
  }

  const lastGuest = [...messages].reverse().find((m) => m.sender === "guest");
  const awaitingReply = messages.length > 0 && messages[messages.length - 1].sender === "guest" && !messages[messages.length - 1].state;
  const showSuggestions = messages.length === 0;

  return (
    <>
      <section
        ref={panelRef}
        className={`chat-panel${open ? " is-open" : ""}`}
        role="dialog"
        aria-modal={mobile ? true : undefined}
        aria-label={`Chat with ${hosts}`}
        aria-hidden={!open}
        inert={!open}
      >
        <header className="chat-head">
          <span className="chat-avatars" aria-hidden="true">
            {letters.map((l, i) => (
              <span key={i} className="chat-avatar">
                {l}
              </span>
            ))}
          </span>
          <div className="chat-title">
            <b>{hosts}</b>
            <small>Your hosts · we reply ourselves, usually within the hour</small>
          </div>
          <button type="button" className="chat-close" onClick={close} aria-label="Close the chat">
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
              {mobile ? (
                <path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              ) : (
                <path d="M6 6l12 12M18 6 6 18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              )}
            </svg>
          </button>
        </header>

        <div className="chat-list" ref={listRef} aria-live="polite">
          <div className="chat-intro">
            <span className="chat-avatars is-large" aria-hidden="true">
              {letters.map((l, i) => (
                <span key={i} className="chat-avatar">
                  {l}
                </span>
              ))}
            </span>
            <p>
              <b>Hi! 👋</b> Ask us anything about {house}: dates, prices, arrival, extra beds, the area.
            </p>
          </div>

          {messages.map((m, i) => {
            const prev = messages[i - 1];
            const next = messages[i + 1];
            const newDay = !prev || dayLabel(prev.at) !== dayLabel(m.at);
            const startsGroup = newDay || !prev || prev.sender !== m.sender || prev.author !== m.author;
            const endsGroup = !next || next.sender !== m.sender || next.author !== m.author || dayLabel(next.at) !== dayLabel(m.at);
            return (
              <Fragment key={m.key}>
                {newDay ? <p className="chat-day">{dayLabel(m.at)}</p> : null}
                <div className={`chat-msg is-${m.sender}${startsGroup ? " is-first" : ""}${endsGroup ? " is-last" : ""}${m.state ? ` is-${m.state}` : ""}`}>
                  {m.sender === "host" && startsGroup ? <b className="chat-author">{m.author}</b> : null}
                  <p>{m.sender === "host" ? linkify(m.body) : m.body}</p>
                  {endsGroup || m.state ? (
                    <small className="chat-meta">
                      {m.state === "sending" ? (
                        "Sending…"
                      ) : m.state === "failed" ? (
                        <button type="button" onClick={() => deliver(m.body, m.key)}>
                          Not sent · Tap to retry
                        </button>
                      ) : (
                        <>
                          {time(m.at)}
                          {m.sender === "guest" && m === lastGuest ? " · Sent ✓" : ""}
                        </>
                      )}
                    </small>
                  ) : null}
                </div>
              </Fragment>
            );
          })}

          {awaitingReply && (hasEmail || skipContact || chat?.noContact) ? (
            <p className="chat-note">
              {hosts} will answer here. You can close this window{hasEmail ? ": we’ll also email you the reply" : " and come back later"}.
            </p>
          ) : null}

          {chat && !hasEmail && !skipContact && !chat.noContact ? (
            <form className="chat-card" onSubmit={saveContact}>
              <p>
                <b>Got it, thanks!</b> In case you leave the page, where can we send the reply?
              </p>
              <input
                aria-label="Your name"
                placeholder="Your name"
                autoComplete="name"
                value={contact.name}
                onChange={(e) => setContact({ ...contact, name: e.target.value })}
                maxLength={80}
              />
              <input
                aria-label="Your email"
                placeholder="Email"
                type="email"
                inputMode="email"
                autoComplete="email"
                required
                value={contact.email}
                onChange={(e) => setContact({ ...contact, email: e.target.value })}
                maxLength={160}
              />
              {contactState === "error" ? <small className="chat-error">That email couldn’t be saved. Check it and try again.</small> : null}
              <div className="chat-card-actions">
                <button
                  type="button"
                  className="is-quiet"
                  onClick={() => {
                    setSkipContact(true);
                    const next = { ...chat, noContact: true };
                    save(next);
                    setChat(next);
                  }}
                >
                  Not now
                </button>
                <button type="submit" disabled={contactState === "saving"}>
                  {contactState === "saving" ? "Saving…" : "Save"}
                </button>
              </div>
            </form>
          ) : null}
        </div>

        {showSuggestions ? (
          <div className="chat-chips" role="group" aria-label="Quick questions">
            {SUGGESTIONS[property ?? "home"].map((s) => (
              <button key={s} type="button" onClick={() => send(s)}>
                {s}
              </button>
            ))}
          </div>
        ) : null}

        <form className="chat-compose" onSubmit={submit}>
          <textarea
            ref={inputRef}
            rows={1}
            placeholder="Write a message…"
            aria-label="Your message"
            value={text}
            maxLength={MAX}
            enterKeyHint={mobile ? "enter" : "send"}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKey}
            onTouchEnd={onTouchEnd}
            onBlur={onBlur}
          />
          <button type="submit" disabled={!text.trim()} aria-label="Send">
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
              <path d="M5 12h13M12 5l7 7-7 7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </form>
        <small className="chat-fine">
          We keep these messages to answer you · <a href="/privacy">Privacy</a>
        </small>
      </section>

      <button
        ref={fabRef}
        type="button"
        className={`chat-fab${open ? " is-open" : ""}`}
        onClick={() => (open ? close() : setOpen(true))}
        aria-expanded={open}
        aria-label={open ? "Close the chat" : `Chat with ${hosts}${unread ? ` (${unread} new)` : ""}`}
      >
        <svg className="chat-fab-icon" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
          <path
            d="M12 4c4.7 0 8.5 3.1 8.5 7s-3.8 7-8.5 7c-1 0-2-.1-2.9-.4L5 19.5l1-3.4C4.4 14.8 3.5 13 3.5 11c0-3.9 3.8-7 8.5-7Z"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
        </svg>
        <svg className="chat-fab-x" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
          <path d="M6 6l12 12M18 6 6 18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
        <span className="chat-fab-label">Chat with us</span>
        {unread && !open ? <em>{unread}</em> : null}
      </button>
    </>
  );
}

"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { MessageCircle, RotateCcw, Send, X } from "lucide-react";
import {
  PLAT_GREETING,
  PLAT_NAME,
  PLAT_OPTED_OUT_MESSAGE,
  createPlatMessage,
  fallbackReply,
  splitMessageParts,
  type PlatMessage,
  type PlatProxyResponse,
} from "@/lib/plat";
import {
  cleanOutgoingMessage,
  commitPlatChat,
  getPlatChatServerSnapshot,
  getPlatChatSnapshot,
  messageRoleLabel,
  subscribePlatChat,
} from "@/lib/plat-store";

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

function MessageBody({
  content,
  tone,
}: {
  content: string;
  tone: "user" | "assistant";
}) {
  const parts = splitMessageParts(content);
  const linkClass =
    tone === "user"
      ? "font-medium text-[#020617] underline decoration-[#020617]/40 underline-offset-[3px] hover:text-[#0a0f1e]"
      : "font-medium text-[#d4af37] underline decoration-[#d4af37]/50 underline-offset-[3px] hover:text-[#f59e0b]";

  return (
    <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed">
      {parts.map((part, index) =>
        part.type === "link" ? (
          <a
            key={`${part.href}-${index}`}
            href={part.href}
            target="_blank"
            rel="noopener noreferrer"
            className={`${linkClass} focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${
        tone === "user"
          ? "focus-visible:outline-[#020617]"
          : "focus-visible:outline-[#d4af37]"
      }`}
          >
            {part.label}
          </a>
        ) : (
          <span key={`text-${index}`}>{part.value}</span>
        ),
      )}
    </p>
  );
}

function TypingIndicator({ reduce }: { reduce: boolean }) {
  return (
    <div
      className="mr-auto flex items-center gap-1.5 border border-[rgba(212,175,55,0.14)] bg-[#0f1729] px-4 py-3"
    >
      <span className="sr-only">Plat is typing</span>
      {reduce ? (
        <span
          className="text-[10px] tracking-[0.22em] text-[#94a3b8]"
          style={{ fontFamily: "var(--font-mono)" }}
        >
          TYPING
        </span>
      ) : (
        [0, 1, 2].map((dot) => (
          <motion.span
            key={dot}
            className="block h-1.5 w-1.5 bg-[#d4af37]"
            animate={{ opacity: [0.25, 1, 0.25], y: [0, -2, 0] }}
            transition={{
              duration: 1,
              repeat: Infinity,
              delay: dot * 0.16,
              ease: "easeInOut",
            }}
          />
        ))
      )}
    </div>
  );
}

export default function PlatChat() {
  const chat = useSyncExternalStore(
    subscribePlatChat,
    getPlatChatSnapshot,
    getPlatChatServerSnapshot,
  );
  const reduce = useReducedMotion();
  const titleId = useId();
  const descriptionId = useId();
  const panelRef = useRef<HTMLElement>(null);
  const launcherRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const transcriptRef = useRef<HTMLDivElement>(null);
  const requestGen = useRef(0);
  const returnFocus = useRef(false);

  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  const messages = chat.messages;
  const hasUserMessage = messages.some((message) => message.role === "user");

  useEffect(() => {
    if (open) {
      const frame = requestAnimationFrame(() => inputRef.current?.focus());
      return () => cancelAnimationFrame(frame);
    }
    if (returnFocus.current) {
      returnFocus.current = false;
      launcherRef.current?.focus();
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const transcript = transcriptRef.current;
    if (!transcript) return;
    transcript.scrollTop = transcript.scrollHeight;
  }, [open, messages, sending]);

  useEffect(() => {
    if (!open) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        if (confirmReset) {
          setConfirmReset(false);
          return;
        }
        returnFocus.current = true;
        setConfirmReset(false);
        setOpen(false);
        return;
      }

      if (event.key !== "Tab" || !panelRef.current) return;
      const items = Array.from(
        panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE),
      ).filter((element) => element.getClientRects().length > 0);
      if (items.length === 0) return;

      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && active === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first?.focus();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, confirmReset]);

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    const media = window.matchMedia("(max-width: 639px)");
    const apply = () => {
      document.body.style.overflow = media.matches ? "hidden" : previous;
    };
    apply();
    media.addEventListener("change", apply);
    return () => {
      media.removeEventListener("change", apply);
      document.body.style.overflow = previous;
    };
  }, [open]);

  useEffect(() => {
    const field = inputRef.current;
    if (!field) return;
    field.style.height = "0px";
    field.style.height = `${Math.min(field.scrollHeight, 120)}px`;
  }, [draft, open]);

  function closeChat() {
    returnFocus.current = true;
    setConfirmReset(false);
    setOpen(false);
  }

  function openChat() {
    const current = getPlatChatSnapshot();
    if (current.messages.length === 0) {
      commitPlatChat({
        messages: [createPlatMessage("assistant", PLAT_GREETING)],
      });
    }
    setOpen(true);
  }

  function toggleChat() {
    if (open) closeChat();
    else openChat();
  }

  function startNewChat() {
    requestGen.current += 1;
    setSending(false);
    setDraft("");
    setConfirmReset(false);
    commitPlatChat({
      sessionId: crypto.randomUUID(),
      messages: [createPlatMessage("assistant", PLAT_GREETING)],
    });
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  function requestNewChat() {
    if (!hasUserMessage) {
      startNewChat();
      return;
    }
    setConfirmReset(true);
  }

  async function sendMessage() {
    const text = cleanOutgoingMessage(draft);
    const current = getPlatChatSnapshot();
    const sessionId = current.sessionId;
    if (!text || sending || !sessionId) return;

    const gen = ++requestGen.current;
    const userMessage = createPlatMessage("user", text);
    commitPlatChat({
      sessionId,
      messages: [...current.messages, userMessage],
    });
    setDraft("");
    setSending(true);

    let reply = fallbackReply();
    try {
      const response = await fetch("/api/plat/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_id: sessionId, message: text }),
        signal: AbortSignal.timeout(55_000),
      });

      if (gen !== requestGen.current) return;

      if (response.ok) {
        const data = (await response.json()) as Partial<PlatProxyResponse>;
        if (gen !== requestGen.current) return;
        const content = typeof data.reply === "string" ? data.reply.trim() : "";
        if (content) {
          reply = content;
        } else if (data.opted_out) {
          reply = PLAT_OPTED_OUT_MESSAGE;
        }
      }
    } catch {
      if (gen !== requestGen.current) return;
    }

    if (gen !== requestGen.current) return;

    const latest = getPlatChatSnapshot();
    const stillThisChat =
      latest.sessionId === sessionId &&
      latest.messages.some((message) => message.id === userMessage.id);
    if (!stillThisChat) {
      setSending(false);
      return;
    }

    commitPlatChat({
      sessionId,
      messages: [...latest.messages, createPlatMessage("assistant", reply)],
    });
    setSending(false);
  }

  return (
    <>
      <AnimatePresence>
        {open ? (
          <motion.button
            key="plat-backdrop"
            type="button"
            tabIndex={-1}
            aria-hidden="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={reduce ? { duration: 0.01 } : { duration: 0.2 }}
            onClick={closeChat}
            className="fixed inset-0 z-[110] bg-[#020617]/55"
          />
        ) : null}
        {open ? (
          <motion.section
            key="plat-panel"
            ref={panelRef}
            id="plat-chat-panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={descriptionId}
            data-lenis-prevent
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, y: 12 }}
            transition={
              reduce
                ? { duration: 0.01 }
                : { type: "spring", stiffness: 380, damping: 34 }
            }
            className="fixed inset-0 z-[120] flex flex-col bg-[#0a0f1e] sm:inset-auto sm:bottom-[5.5rem] sm:right-5 sm:h-[min(36rem,calc(100dvh-8rem))] sm:w-[23rem] sm:border sm:border-[rgba(212,175,55,0.2)] sm:shadow-[0_24px_80px_rgba(0,0,0,0.55)]"
          >
            <header className="flex items-start justify-between gap-3 border-b border-[rgba(212,175,55,0.14)] px-4 py-3 pt-[max(0.75rem,env(safe-area-inset-top))] sm:pt-3">
              <div className="flex min-w-0 items-center gap-3">
                <span
                  aria-hidden
                  className="flex h-10 w-10 shrink-0 items-center justify-center border border-[rgba(212,175,55,0.35)] text-2xl text-[#d4af37]"
                  style={{ fontFamily: "var(--font-heading)" }}
                >
                  P
                </span>
                <div className="min-w-0">
                  <h2
                    id={titleId}
                    className="text-[1.65rem] leading-none text-[#f8fafc]"
                    style={{ fontFamily: "var(--font-heading)" }}
                  >
                    {PLAT_NAME}
                  </h2>
                  <p
                    id={descriptionId}
                    className="mt-1 text-[10px] tracking-[0.22em] text-[#d4af37] uppercase"
                    style={{ fontFamily: "var(--font-mono)" }}
                  >
                    AI assistant
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={requestNewChat}
                  className="inline-flex h-10 items-center gap-1.5 px-2 text-[10px] tracking-[0.18em] text-[#94a3b8] uppercase transition-colors hover:text-[#d4af37] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#d4af37]"
                  style={{ fontFamily: "var(--font-mono)" }}
                  aria-label="Start a new chat"
                >
                  <RotateCcw className="size-3.5" aria-hidden />
                  New
                </button>
                <button
                  type="button"
                  onClick={closeChat}
                  className="inline-flex h-10 w-10 items-center justify-center text-[#f8fafc] transition-colors hover:text-[#d4af37] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#d4af37]"
                  aria-label="Close chat"
                >
                  <X className="size-5" aria-hidden />
                </button>
              </div>
            </header>

            {confirmReset ? (
              <div
                className="flex flex-wrap items-center justify-between gap-2 border-b border-[rgba(212,175,55,0.14)] bg-[#0f1729] px-4 py-2.5"
                role="group"
                aria-label="Confirm new chat"
              >
                <p className="text-sm text-[#f8fafc]">Clear this chat?</p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={startNewChat}
                    className="bg-[#d4af37] px-3 py-1.5 text-[10px] tracking-[0.16em] text-[#020617] uppercase focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#d4af37]"
                    style={{ fontFamily: "var(--font-mono)" }}
                  >
                    Yes, start fresh
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmReset(false)}
                    className="border border-[rgba(212,175,55,0.3)] px-3 py-1.5 text-[10px] tracking-[0.16em] text-[#f8fafc] uppercase focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#d4af37]"
                    style={{ fontFamily: "var(--font-mono)" }}
                  >
                    Keep it
                  </button>
                </div>
              </div>
            ) : null}

            <div
              ref={transcriptRef}
              className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-4 py-4"
              role="log"
              aria-live="polite"
              aria-relevant="additions"
              data-lenis-prevent
            >
              {messages.map((message) => (
                <MessageBubble key={message.id} message={message} />
              ))}
              {sending ? <TypingIndicator reduce={Boolean(reduce)} /> : null}
            </div>

            <form
              className="border-t border-[rgba(212,175,55,0.14)] px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
              onSubmit={(event) => {
                event.preventDefault();
                void sendMessage();
              }}
            >
              <div className="flex items-end gap-2">
                <label htmlFor="plat-chat-input" className="sr-only">
                  Message Plat
                </label>
                <textarea
                  ref={inputRef}
                  id="plat-chat-input"
                  rows={1}
                  value={draft}
                  maxLength={1500}
                  placeholder="Ask about growing your business"
                  disabled={sending}
                  data-lenis-prevent
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      void sendMessage();
                    }
                  }}
                  className="max-h-[120px] min-h-11 flex-1 resize-none border border-[rgba(212,175,55,0.18)] bg-[#020617] px-3 py-2.5 text-[15px] text-[#f8fafc] placeholder:text-[#64748b] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#d4af37] disabled:opacity-60"
                />
                <button
                  type="submit"
                  disabled={sending || cleanOutgoingMessage(draft).length === 0}
                  className="inline-flex h-11 w-11 shrink-0 items-center justify-center bg-[#d4af37] text-[#020617] transition-opacity disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#d4af37]"
                  aria-label="Send message"
                >
                  <Send className="size-4" aria-hidden />
                </button>
              </div>
              <p
                className="mt-2 px-1 text-[10px] tracking-[0.14em] text-[#64748b] uppercase"
                style={{ fontFamily: "var(--font-mono)" }}
              >
                AI assistant · Victor takes it from here
              </p>
            </form>
          </motion.section>
        ) : null}
      </AnimatePresence>

      <button
        ref={launcherRef}
        type="button"
        onClick={toggleChat}
        aria-expanded={open}
        aria-controls="plat-chat-panel"
        aria-haspopup="dialog"
        aria-label={
          open
            ? "Close chat with Plat"
            : "Open chat with Plat, Platinum's AI assistant"
        }
        className={`fixed right-5 bottom-5 z-[130] inline-flex h-14 w-14 items-center justify-center border border-[rgba(212,175,55,0.5)] bg-[#0a0f1e] text-[#d4af37] shadow-[0_10px_40px_rgba(0,0,0,0.45)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#d4af37] ${
          open ? "max-sm:hidden" : ""
        }`}
      >
        {open ? (
          <X className="size-6" aria-hidden />
        ) : (
          <MessageCircle className="size-6" aria-hidden />
        )}
        {!open && !hasUserMessage ? (
          <span
            className="animate-pulse-dot absolute top-1.5 right-1.5 h-2 w-2 bg-[#d4af37]"
            aria-hidden
          />
        ) : null}
      </button>
    </>
  );
}

function MessageBubble({ message }: { message: PlatMessage }) {
  const isUser = message.role === "user";

  return (
    <article
      className={`max-w-[92%] px-3.5 py-2.5 ${
        isUser
          ? "ml-auto bg-[#d4af37] text-[#020617]"
          : "mr-auto border border-[rgba(212,175,55,0.14)] bg-[#0f1729] text-[#f8fafc]"
      }`}
    >
      <p
        className={`mb-1 text-[10px] tracking-[0.18em] uppercase ${
          isUser ? "text-[#020617]/70" : "text-[#d4af37]"
        }`}
        style={{ fontFamily: "var(--font-mono)" }}
      >
        {messageRoleLabel(message.role)}
      </p>
      <MessageBody
        content={message.content}
        tone={isUser ? "user" : "assistant"}
      />
    </article>
  );
}

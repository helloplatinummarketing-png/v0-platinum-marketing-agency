"use client";

import {
  PLAT_MESSAGE_MAX,
  PLAT_STORAGE_KEY,
  SESSION_ID_RE,
  type PlatMessage,
  type PlatRole,
} from "@/lib/plat";

export type StoredChat = {
  v: 1;
  sessionId: string;
  messages: PlatMessage[];
};

export const EMPTY_CHAT: StoredChat = {
  v: 1,
  sessionId: "",
  messages: [],
};

const MESSAGE_CAP = 80;

let memory: StoredChat | null = null;
const listeners = new Set<() => void>();

function isMessage(value: unknown): value is PlatMessage {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.id === "string" &&
    record.id.length > 0 &&
    record.id.length <= 80 &&
    (record.role === "user" || record.role === "assistant") &&
    typeof record.content === "string" &&
    record.content.length <= 8000
  );
}

function isStored(value: unknown): value is StoredChat {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return (
    record.v === 1 &&
    typeof record.sessionId === "string" &&
    SESSION_ID_RE.test(record.sessionId) &&
    Array.isArray(record.messages) &&
    record.messages.every(isMessage)
  );
}

function freshChat(): StoredChat {
  return {
    v: 1,
    sessionId: crypto.randomUUID(),
    messages: [],
  };
}

function readStored(): StoredChat {
  try {
    const raw = localStorage.getItem(PLAT_STORAGE_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (isStored(parsed)) {
        return {
          ...parsed,
          messages: parsed.messages.slice(-MESSAGE_CAP),
        };
      }
    }
  } catch {
    // Ignore corrupt storage and start a new visitor session below.
  }

  const created = freshChat();
  try {
    localStorage.setItem(PLAT_STORAGE_KEY, JSON.stringify(created));
  } catch {
    // Private mode or a full quota: keep the session in memory for this tab.
  }
  return created;
}

export function subscribePlatChat(listener: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key !== PLAT_STORAGE_KEY) return;
    memory = null;
    listener();
  };

  listeners.add(listener);
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function getPlatChatSnapshot(): StoredChat {
  if (!memory) memory = readStored();
  return memory;
}

export function getPlatChatServerSnapshot(): StoredChat {
  return EMPTY_CHAT;
}

export function commitPlatChat(
  next: Partial<Pick<StoredChat, "sessionId" | "messages">> & {
    messages: PlatMessage[];
  },
): StoredChat {
  const current = getPlatChatSnapshot();
  const sessionId = next.sessionId ?? current.sessionId;
  const stored: StoredChat = {
    v: 1,
    sessionId: SESSION_ID_RE.test(sessionId) ? sessionId : crypto.randomUUID(),
    messages: next.messages.slice(-MESSAGE_CAP),
  };
  memory = stored;
  try {
    localStorage.setItem(PLAT_STORAGE_KEY, JSON.stringify(stored));
  } catch {
    // Keep the in-memory transcript if persistence fails.
  }
  listeners.forEach((listener) => listener());
  return stored;
}

export function cleanOutgoingMessage(input: string): string {
  return input
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .trim()
    .slice(0, PLAT_MESSAGE_MAX);
}

export function messageRoleLabel(role: PlatRole): string {
  return role === "user" ? "You" : "Plat";
}

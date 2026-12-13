/**
 * Shared copy and payload helpers for Plat, Platinum's website assistant.
 * The n8n Website Bot accepts POST JSON `{ session_id, message, phone?, email? }`
 * and returns JSON `{ reply, session_id? }` or `{ reply, opted_out: true }`.
 * The public site proxy sends only `session_id` and `message`.
 */

export type ClientPlatform = "vercel" | "netlify" | "unknown";

export function detectClientPlatform(
  env: Record<string, string | undefined> = process.env,
): ClientPlatform {
  if (env.VERCEL === "1") return "vercel";
  if (env.NETLIFY === "true") return "netlify";
  return "unknown";
}

function isIpv4(value: string): boolean {
  const parts = value.split(".");
  if (parts.length !== 4) return false;
  return parts.every((part) => {
    if (!/^\d{1,3}$/.test(part)) return false;
    if (part.length > 1 && part.startsWith("0")) return false;
    const octet = Number(part);
    return octet <= 255;
  });
}

function isIpv6(value: string): boolean {
  if (value.length < 2 || value.length > 45) return false;
  if (!/^[0-9a-f:]+$/i.test(value) || !value.includes(":")) return false;
  if (value.includes(":::")) return false;
  const halves = value.split("::");
  if (halves.length > 2) return false;
  const groups = halves.flatMap((half) => (half ? half.split(":") : []));
  if (groups.length === 0 || groups.length > 8) return false;
  return groups.every((group) => group.length >= 1 && group.length <= 4);
}

function isIp(value: string): boolean {
  return isIpv4(value) || isIpv6(value);
}

function validIp(raw: string | undefined): string | null {
  if (!raw) return null;
  const value = raw.trim();
  return isIp(value) ? value : null;
}

function firstValidIp(header: string | null): string | null {
  if (!header) return null;
  for (const part of header.split(",")) {
    const ip = validIp(part);
    if (ip) return ip;
  }
  return null;
}

function lastValidIp(header: string | null): string | null {
  if (!header) return null;
  const parts = header.split(",");
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    const ip = validIp(parts[index]);
    if (ip) return ip;
  }
  return null;
}

function singleValidIp(header: string | null): string | null {
  if (!header || header.includes(",")) return null;
  return validIp(header);
}

/**
 * Rate-limit key from the platform's view of the client.
 * The first `X-Forwarded-For` hop is caller-controlled, so it is never used.
 * On Vercel, `x-vercel-forwarded-for` / `x-real-ip` are set by the platform,
 * and the last `X-Forwarded-For` hop is the address Vercel appended.
 * On Netlify, `x-nf-client-connection-ip` is the address Netlify observed.
 * Anywhere else, every caller shares one bucket so a spoofed header cannot
 * mint a fresh limit.
 */
export function trustedClientKey(
  headers: Headers,
  platform: ClientPlatform,
): string {
  if (platform === "vercel") {
    return (
      firstValidIp(headers.get("x-vercel-forwarded-for")) ??
      singleValidIp(headers.get("x-real-ip")) ??
      lastValidIp(headers.get("x-forwarded-for")) ??
      "shared"
    );
  }

  if (platform === "netlify") {
    return (
      singleValidIp(headers.get("x-nf-client-connection-ip")) ??
      lastValidIp(headers.get("x-forwarded-for")) ??
      "shared"
    );
  }

  return "shared";
}

export const PLAT_NAME = "Plat";

export const PLAT_GREETING =
  "Hey 👋 I'm Plat, Platinum's AI assistant. Got a question about growing your business? Fire away.";

export const PLAT_CALENDLY_URL =
  "https://calendly.com/helloplatinummarketing/30min";

/** Shown when the webhook is unset, fails, or times out. */
export const PLAT_FALLBACK_TEXT =
  "Thanks for reaching out! Someone from our team will get back to you shortly.";

/** Website STOP confirmation from the n8n workflow, used when a reply is withheld. */
export const PLAT_OPTED_OUT_MESSAGE =
  "Done. You've been unsubscribed and we won't contact you again. If you change your mind, just type START.";

export const PLAT_MESSAGE_MAX = 1500;

export const PLAT_STORAGE_KEY = "plat.chat.v1";

export const SESSION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;

export type PlatRole = "user" | "assistant";

export type PlatMessage = {
  id: string;
  role: PlatRole;
  content: string;
};

export type PlatProxyResponse = {
  reply: string;
  session_id?: string;
  opted_out?: boolean;
  fallback?: boolean;
};

export function fallbackReply(): string {
  return `${PLAT_FALLBACK_TEXT}\nBook a 15-minute call: ${PLAT_CALENDLY_URL}`;
}

export function createPlatMessage(role: PlatRole, content: string): PlatMessage {
  return {
    id: crypto.randomUUID(),
    role,
    content,
  };
}

export type WebhookReply = {
  reply: string;
  session_id?: string;
  opted_out: boolean;
};

/**
 * Accepts the webhook body in the shapes n8n actually emits:
 * a JSON object, a JSON string (sometimes double-encoded), an item array,
 * or `{ json: { reply } }` / `{ body: { reply } }`.
 */
export function extractWebhookReply(
  payload: unknown,
  depth = 0,
): WebhookReply | null {
  if (depth > 4 || payload == null) return null;

  if (typeof payload === "string") {
    const trimmed = payload.trim();
    if (!trimmed) return null;
    try {
      return extractWebhookReply(JSON.parse(trimmed), depth + 1);
    } catch {
      return null;
    }
  }

  if (Array.isArray(payload)) {
    return payload.length > 0
      ? extractWebhookReply(payload[0], depth + 1)
      : null;
  }

  if (typeof payload !== "object") return null;

  const record = payload as Record<string, unknown>;

  if (typeof record.reply === "string") {
    return {
      reply: record.reply,
      session_id:
        typeof record.session_id === "string" ? record.session_id : undefined,
      opted_out: record.opted_out === true,
    };
  }

  if ("json" in record) {
    const nested = extractWebhookReply(record.json, depth + 1);
    if (nested) return nested;
  }

  if ("body" in record) {
    return extractWebhookReply(record.body, depth + 1);
  }

  return null;
}

export type TextPart =
  | { type: "text"; value: string }
  | { type: "link"; href: string; label: string };

const URL_PATTERN = /https?:\/\/[^\s<]+/gi;

function stripTrailingPunctuation(raw: string): { href: string; trailing: string } {
  let end = raw.length;

  while (end > 0 && ",.;:!?".includes(raw[end - 1]!)) {
    end -= 1;
  }

  while (end > 0 && ")]}".includes(raw[end - 1]!)) {
    const closer = raw[end - 1]!;
    const opener = closer === ")" ? "(" : closer === "]" ? "[" : "{";
    const slice = raw.slice(0, end);
    const opens = slice.split(opener).length - 1;
    const closes = slice.split(closer).length - 1;
    if (closes <= opens) break;
    end -= 1;
  }

  return { href: raw.slice(0, end), trailing: raw.slice(end) };
}

function safeHttpUrl(candidate: string): string | null {
  const cleaned = candidate.replace(
    /[\u0000-\u001F\u007F\u200B-\u200D\uFEFF]/g,
    "",
  );
  if (!cleaned) return null;

  let url: URL;
  try {
    url = new URL(cleaned);
  } catch {
    return null;
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password) return null;

  return url.href;
}

/** Splits plain text into text runs and http(s) links. Never interprets HTML. */
export function splitMessageParts(input: string): TextPart[] {
  const parts: TextPart[] = [];
  const pattern = new RegExp(URL_PATTERN.source, "gi");
  let last = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(input)) !== null) {
    const raw = match[0];
    const { href, trailing } = stripTrailingPunctuation(raw);
    const safe = safeHttpUrl(href);
    if (!safe) continue;

    if (match.index > last) {
      parts.push({ type: "text", value: input.slice(last, match.index) });
    }

    parts.push({ type: "link", href: safe, label: href });
    if (trailing) parts.push({ type: "text", value: trailing });
    last = match.index + raw.length;
  }

  if (last < input.length) {
    parts.push({ type: "text", value: input.slice(last) });
  }

  if (parts.length === 0) {
    parts.push({ type: "text", value: input });
  }

  return parts;
}

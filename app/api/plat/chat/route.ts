import {
  PLAT_MESSAGE_MAX,
  PLAT_OPTED_OUT_MESSAGE,
  SESSION_ID_RE,
  extractWebhookReply,
  fallbackReply,
  type PlatProxyResponse,
} from "@/lib/plat";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const WEBHOOK_TIMEOUT_MS = 45_000;
const MAX_RESPONSE_CHARS = 100_000;
const SECRET_HEADER = "X-Plat-Webhook-Secret";

const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 20;
const buckets = new Map<string, { count: number; reset: number }>();

function json(body: PlatProxyResponse | { error: string }, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function fallbackBody(sessionId: string): PlatProxyResponse {
  return {
    reply: fallbackReply(),
    session_id: sessionId,
    fallback: true,
    opted_out: false,
  };
}

function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first.slice(0, 80);
  }
  return request.headers.get("x-real-ip")?.trim().slice(0, 80) || "unknown";
}

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  if (buckets.size > 500) {
    for (const [key, bucket] of buckets) {
      if (now > bucket.reset) buckets.delete(key);
    }
  }

  const current = buckets.get(ip);
  if (!current || now > current.reset) {
    buckets.set(ip, { count: 1, reset: now + RATE_WINDOW_MS });
    return false;
  }

  current.count += 1;
  return current.count > RATE_MAX;
}

function optionalField(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, max);
}

/**
 * Proxies the website widget to the n8n "Plat - Website Bot" webhook.
 * Request: `{ session_id, message, phone?, email? }`
 * Success body: `{ reply, session_id?, opted_out? }`
 * Missing config, HTTP errors, timeouts, and unreadable bodies return the
 * visitor-facing fallback (with the Calendly link) instead of an error state.
 */
export async function POST(request: Request) {
  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }

  const body =
    payload && typeof payload === "object"
      ? (payload as Record<string, unknown>)
      : {};

  const message = optionalField(body.message, PLAT_MESSAGE_MAX);
  const sessionId = optionalField(
    body.session_id ?? body.sessionId,
    128,
  );
  const phone = optionalField(body.phone, 40);
  const email = optionalField(body.email, 200);

  if (!message) {
    return json({ error: "Message is required." }, 400);
  }

  if (!SESSION_ID_RE.test(sessionId)) {
    return json({ error: "A valid session_id is required." }, 400);
  }

  if (isRateLimited(clientIp(request))) {
    return json(fallbackBody(sessionId));
  }

  const webhookUrl = process.env.PLAT_N8N_WEBHOOK_URL?.trim();
  if (!webhookUrl) {
    return json(fallbackBody(sessionId));
  }

  let target: URL;
  try {
    target = new URL(webhookUrl);
  } catch {
    return json(fallbackBody(sessionId));
  }

  if (target.protocol !== "https:" && target.protocol !== "http:") {
    return json(fallbackBody(sessionId));
  }

  const outbound: Record<string, string> = {
    session_id: sessionId,
    message,
  };
  if (phone) outbound.phone = phone;
  if (email) outbound.email = email;

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/plain;q=0.9",
  };
  const secret = process.env.PLAT_N8N_WEBHOOK_SECRET?.trim();
  if (secret) headers[SECRET_HEADER] = secret;

  try {
    const upstream = await fetch(target, {
      method: "POST",
      headers,
      body: JSON.stringify(outbound),
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
    });

    if (upstream.status < 200 || upstream.status >= 300) {
      return json(fallbackBody(sessionId));
    }

    const text = await upstream.text();
    if (text.length > MAX_RESPONSE_CHARS) {
      return json(fallbackBody(sessionId));
    }

    let parsed: unknown = text;
    try {
      parsed = JSON.parse(text);
    } catch {
      // extractWebhookReply also accepts a JSON string.
    }

    const extracted = extractWebhookReply(parsed);
    if (!extracted) {
      return json(fallbackBody(sessionId));
    }

    const reply = extracted.reply.trim();
    if (!reply) {
      if (extracted.opted_out) {
        return json({
          reply: PLAT_OPTED_OUT_MESSAGE,
          session_id: extracted.session_id ?? sessionId,
          opted_out: true,
          fallback: false,
        });
      }
      return json(fallbackBody(sessionId));
    }

    return json({
      reply: extracted.reply.slice(0, 4000),
      session_id: extracted.session_id ?? sessionId,
      opted_out: extracted.opted_out,
      fallback: false,
    });
  } catch {
    return json(fallbackBody(sessionId));
  }
}

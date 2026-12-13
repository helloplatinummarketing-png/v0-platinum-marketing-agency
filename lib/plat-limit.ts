/**
 * Caps how often the chat proxy calls n8n.
 *
 * In-memory counters only cover one server process. On Vercel and Netlify each
 * isolate starts empty, so production should set PLAT_UPSTASH_REDIS_REST_URL and
 * PLAT_UPSTASH_REDIS_REST_TOKEN (or the standard UPSTASH_REDIS_REST_* names).
 * Those counters are shared across isolates. If Redis is configured but cannot
 * be reached, the proxy does not call n8n.
 */

const WINDOW_MS = 60_000;
const WINDOW_TTL_SEC = 70;
const IN_FLIGHT_TTL_SEC = 50;

const PER_CLIENT_MAX = 20;
const PER_CLIENT_IN_FLIGHT = 2;
const GLOBAL_MAX = 60;
const GLOBAL_IN_FLIGHT = 8;

export type ChatSlot = "shared" | "local" | "denied";

type Bucket = { count: number; reset: number };

const rates = new Map<string, Bucket>();
const inFlight = new Map<string, number>();

function restConfig(): { origin: string; token: string } | null {
  const rawUrl =
    process.env.PLAT_UPSTASH_REDIS_REST_URL?.trim() ||
    process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token =
    process.env.PLAT_UPSTASH_REDIS_REST_TOKEN?.trim() ||
    process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (!rawUrl || !token) return null;

  try {
    const url = new URL(rawUrl);
    if (url.protocol !== "https:") return null;
    return { origin: url.origin, token };
  } catch {
    return null;
  }
}

function keyPart(clientKey: string): string {
  const clean = clientKey.replace(/[^A-Za-z0-9:._-]/g, "").slice(0, 80);
  return clean || "shared";
}

function sweepRates(now: number) {
  for (const [key, bucket] of rates) {
    if (now > bucket.reset) rates.delete(key);
  }
}

function takeRate(key: string, max: number): boolean {
  const now = Date.now();
  sweepRates(now);
  const storageKey = rates.has(key) || rates.size < 500 ? key : "overflow";
  const current = rates.get(storageKey);
  if (!current || now > current.reset) {
    rates.set(storageKey, { count: 1, reset: now + WINDOW_MS });
    return true;
  }
  current.count += 1;
  return current.count <= max;
}

function takeFlight(key: string, max: number): boolean {
  const current = inFlight.get(key) ?? 0;
  if (current >= max) return false;
  inFlight.set(key, current + 1);
  return true;
}

function giveFlight(key: string) {
  const current = inFlight.get(key) ?? 0;
  if (current <= 1) inFlight.delete(key);
  else inFlight.set(key, current - 1);
}

function acquireLocal(clientKey: string): boolean {
  const key = keyPart(clientKey);
  if (!takeRate(key, PER_CLIENT_MAX) || !takeRate("all", GLOBAL_MAX)) {
    return false;
  }
  if (!takeFlight(key, PER_CLIENT_IN_FLIGHT)) return false;
  if (!takeFlight("all", GLOBAL_IN_FLIGHT)) {
    giveFlight(key);
    return false;
  }
  return true;
}

function releaseLocal(clientKey: string) {
  const key = keyPart(clientKey);
  giveFlight(key);
  giveFlight("all");
}

async function redisPipeline(
  origin: string,
  token: string,
  commands: string[][],
): Promise<unknown[] | null> {
  try {
    const response = await fetch(`${origin}/pipeline`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(commands),
      cache: "no-store",
      signal: AbortSignal.timeout(2000),
    });
    if (!response.ok) return null;
    const data: unknown = await response.json();
    return Array.isArray(data) ? data : null;
  } catch {
    return null;
  }
}

function numericResult(data: unknown[] | null, index: number): number | null {
  if (!data) return null;
  const row = data[index];
  if (!row || typeof row !== "object" || !("result" in row)) return null;
  const result = (row as { result?: unknown }).result;
  if (typeof result === "number" && Number.isFinite(result)) return result;
  if (typeof result === "string" && /^-?\d+$/.test(result)) return Number(result);
  return null;
}

const ACQUIRE_FLIGHT_SCRIPT = `
local clientMax = tonumber(ARGV[1])
local globalMax = tonumber(ARGV[2])
local ttl = tonumber(ARGV[3])
local client = tonumber(redis.call('GET', KEYS[1]) or '0')
local global = tonumber(redis.call('GET', KEYS[2]) or '0')
if client >= clientMax or global >= globalMax then
  return 0
end
redis.call('INCR', KEYS[1])
redis.call('INCR', KEYS[2])
redis.call('EXPIRE', KEYS[1], ttl)
redis.call('EXPIRE', KEYS[2], ttl)
return 1
`;

const RELEASE_FLIGHT_SCRIPT = `
local function release(key)
  local current = tonumber(redis.call('GET', key) or '0')
  if current <= 0 then
    return 0
  end
  local updated = redis.call('DECR', key)
  if updated <= 0 then
    redis.call('DEL', key)
  end
  return updated
end
release(KEYS[1])
release(KEYS[2])
return 1
`;

async function acquireShared(
  origin: string,
  token: string,
  clientKey: string,
): Promise<boolean | null> {
  const key = keyPart(clientKey);
  const windowId = Math.floor(Date.now() / WINDOW_MS);
  const clientRate = `plat:rl:${key}:${windowId}`;
  const globalRate = `plat:rl:all:${windowId}`;
  const counted = await redisPipeline(origin, token, [
    ["INCR", clientRate],
    ["EXPIRE", clientRate, String(WINDOW_TTL_SEC)],
    ["INCR", globalRate],
    ["EXPIRE", globalRate, String(WINDOW_TTL_SEC)],
  ]);
  const clientCount = numericResult(counted, 0);
  const globalCount = numericResult(counted, 2);
  if (clientCount === null || globalCount === null) return null;
  if (clientCount > PER_CLIENT_MAX || globalCount > GLOBAL_MAX) return false;

  const reserved = await redisPipeline(origin, token, [
    [
      "EVAL",
      ACQUIRE_FLIGHT_SCRIPT,
      "2",
      `plat:fly:${key}`,
      "plat:fly:all",
      String(PER_CLIENT_IN_FLIGHT),
      String(GLOBAL_IN_FLIGHT),
      String(IN_FLIGHT_TTL_SEC),
    ],
  ]);
  const kept = numericResult(reserved, 0);
  if (kept === null) return null;
  return kept === 1;
}

async function releaseShared(
  origin: string,
  token: string,
  clientKey: string,
): Promise<void> {
  const key = keyPart(clientKey);
  await redisPipeline(origin, token, [
    [
      "EVAL",
      RELEASE_FLIGHT_SCRIPT,
      "2",
      `plat:fly:${key}`,
      "plat:fly:all",
    ],
  ]);
}

/** Reserves a webhook call. Release the same slot in a finally block. */
export async function acquireChatSlot(clientKey: string): Promise<ChatSlot> {
  const config = restConfig();
  if (config) {
    const shared = await acquireShared(config.origin, config.token, clientKey);
    if (shared === true) return "shared";
    return "denied";
  }
  return acquireLocal(clientKey) ? "local" : "denied";
}

export async function releaseChatSlot(
  clientKey: string,
  slot: ChatSlot,
): Promise<void> {
  if (slot === "local") {
    releaseLocal(clientKey);
    return;
  }
  if (slot !== "shared") return;
  const config = restConfig();
  if (!config) return;
  await releaseShared(config.origin, config.token, clientKey);
}

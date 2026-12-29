import { checkBotId } from "botid/server";

import { createRateLimit, visitorKey } from "@/lib/rate-limit";
import { checkSite } from "@/lib/site-check/check";
import { normalizeHost } from "@/lib/site-check/host";
import { SafeRequestError } from "@/lib/site-check/safe-request";

/*
  GET /api/site-checker/check?host=example.com — the data behind the site
  checker microapp.

  A good answer is cached by the CDN for 10 minutes, so a popular site costs
  one check however many people ask. That only works if there is one address
  per site, so anything but a single, already normalized host is refused.

  The cheap refusals come first: rate limit, then the bot check, then the
  request itself. If the bot check cannot run (it only works on Vercel) the
  request is let through, because the limits still apply. Private addresses
  are answered like dead ones, so this cannot be used to map a network.
*/
export const maxDuration = 10;

const MAX_AT_ONCE = 5;
const perMinute = createRateLimit({ limit: 10, windowMs: 60_000 });
const perDay = createRateLimit({ limit: 100, windowMs: 24 * 60 * 60_000 });
let running = 0;

const statuses = {
  invalid: 400,
  bot: 403,
  limited: 429,
  unreachable: 502,
  redirects: 502,
  failed: 500,
  busy: 503,
  timeout: 504,
} as const;

export type SiteCheckError = keyof typeof statuses;

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const host = searchParams.get("host") ?? "";
  if (searchParams.size !== 1 || normalizeHost(host) !== host) {
    return refuse("invalid");
  }

  const visitor = visitorKey(request.headers);
  const wait = perMinute(visitor) || perDay(visitor);
  if (wait > 0) return refuse("limited", wait);
  if (await isBot()) return refuse("bot");
  if (running >= MAX_AT_ONCE) return refuse("busy", 5);

  running += 1;
  try {
    return Response.json(await checkSite(host), {
      headers: { "Cache-Control": "public, s-maxage=600" },
    });
  } catch (error) {
    return refuse(toErrorCode(error));
  } finally {
    running -= 1;
  }
}

function refuse(error: SiteCheckError, retryAfter?: number) {
  const headers = new Headers({ "Cache-Control": "no-store" });
  if (retryAfter) headers.set("Retry-After", String(retryAfter));
  return Response.json({ error }, { status: statuses[error], headers });
}

async function isBot(): Promise<boolean> {
  try {
    const result = await checkBotId({
      advancedOptions: { checkLevel: "basic" },
    });
    return result.isBot;
  } catch (error) {
    console.error("site checker, bot check skipped:", error);
    return false;
  }
}

function toErrorCode(error: unknown): SiteCheckError {
  if (!(error instanceof SafeRequestError)) {
    console.error("site checker:", error);
    return "failed";
  }

  switch (error.code) {
    case "timeout":
    case "redirects":
    case "invalid":
      return error.code;
    default:
      return "unreachable";
  }
}

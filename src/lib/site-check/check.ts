import { gradeSite, type Finding, type Grade, type SiteFacts } from "./grade";
import { SafeRequestError, safeRequest, type Hop } from "./safe-request";

/*
  One full check of a site: ask for its home page over https and over http at
  the same time, then grade what came back.

  A failure is often a finding rather than an error. A bad certificate is
  something to report, and a site that does not answer on plain http has
  nothing to redirect, which is fine. Only a site that cannot be reached at
  all, or that points somewhere private, throws.

  The report names the host the visitor ended up on, never the full address,
  which can carry tokens.
*/
const DAY_MS = 24 * 60 * 60 * 1000;

export type SiteReport = {
  host: string;
  finalHost: string;
  status: number | null;
  checkedAt: string;
  https: SiteFacts["https"];
  certificateDays: number | null;
  grade: Grade;
  findings: Finding[];
};

type Attempt =
  | { hops: Hop[]; error: null }
  | { hops: null; error: SafeRequestError };

export async function checkSite(
  host: string,
  request: (address: string) => Promise<Hop[]> = safeRequest,
): Promise<SiteReport> {
  const [secure, plain] = await Promise.all([
    attempt(request(`https://${host}/`)),
    attempt(request(`http://${host}/`)),
  ]);

  const errors = [secure.error, plain.error].filter((error) => error !== null);
  const blocked = errors.find((error) => error.code === "blocked");
  if (blocked) throw blocked;

  const certificateFailed = errors.some((error) => error.code === "certificate");
  if (secure.error && plain.error && !certificateFailed) throw secure.error;

  const now = Date.now();
  const last = secure.hops?.at(-1) ?? plain.hops?.at(-1) ?? null;
  const endsSecure = secure.hops !== null && isHttps(secure.hops.at(-1));
  const certificateDays = endsSecure ? daysLeft(secure.hops, now) : null;

  const facts: SiteFacts = {
    https: endsSecure ? "valid" : certificateFailed ? "certificate" : "missing",
    certificateDays,
    redirectsToHttps: plain.hops
      ? isHttps(plain.hops.at(-1))
      : plain.error.code !== "redirects" && (endsSecure || certificateFailed),
    headers: last?.headers ?? null,
  };

  return {
    host,
    finalHost: last ? new URL(last.url).hostname : host,
    status: last?.status ?? null,
    checkedAt: new Date(now).toISOString(),
    https: facts.https,
    certificateDays,
    ...gradeSite(facts),
  };
}

async function attempt(request: Promise<Hop[]>): Promise<Attempt> {
  try {
    return { hops: await request, error: null };
  } catch (error) {
    if (error instanceof SafeRequestError) return { hops: null, error };
    throw error;
  }
}

function isHttps(hop: Hop | undefined): boolean {
  return hop?.url.startsWith("https:") ?? false;
}

function daysLeft(hops: Hop[], now: number): number | null {
  const expiries = hops.flatMap(({ certificateExpires }) =>
    certificateExpires ? [certificateExpires.getTime()] : [],
  );
  if (expiries.length === 0) return null;
  return Math.floor((Math.min(...expiries) - now) / DAY_MS);
}

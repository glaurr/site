/*
  Counts attempts per key and refuses once a limit is reached, until the time
  window ends.

  The counts live in this server's memory on purpose. Keeping them in Postgres
  would wake the database on every request, which is the cost the limit exists
  to avoid. So each running copy of the server counts on its own, and a restart
  starts from zero: good against one visitor in a hurry, with the Vercel
  firewall rule in front for the rest.

  The number of keys is capped, so a flood of addresses cannot fill the memory.
*/
type Window = { count: number; endsAt: number };

export type RateLimit = ((key: string) => number) & {
  reset: (key: string) => void;
};

export function createRateLimit({
  limit,
  windowMs,
  maxKeys = 10_000,
}: {
  limit: number;
  windowMs: number;
  maxKeys?: number;
}): RateLimit {
  const windows = new Map<string, Window>();

  function makeRoom(now: number) {
    for (const [key, { endsAt }] of windows) {
      if (endsAt <= now) windows.delete(key);
    }
    for (const key of windows.keys()) {
      if (windows.size < maxKeys) break;
      windows.delete(key);
    }
  }

  function secondsToWait(key: string) {
    const now = Date.now();
    const current = windows.get(key);

    if (!current || current.endsAt <= now) {
      windows.delete(key);
      if (windows.size >= maxKeys) makeRoom(now);
      windows.set(key, { count: 1, endsAt: now + windowMs });
      return 0;
    }

    if (current.count >= limit) return Math.ceil((current.endsAt - now) / 1000);
    current.count += 1;
    return 0;
  }

  return Object.assign(secondsToWait, {
    reset: (key: string) => void windows.delete(key),
  });
}

export function visitorKey(headers: Headers): string {
  const ip =
    headers.get("x-real-ip") ??
    headers.get("x-forwarded-for")?.split(",")[0].trim() ??
    "unknown";
  if (!ip.includes(":") || ip.includes(".")) return ip;

  const [start, end] = ip.toLowerCase().split("::");
  const head = start.split(":").filter(Boolean);
  const tail = end?.split(":").filter(Boolean) ?? [];
  const zeros = Array(Math.max(0, 8 - head.length - tail.length)).fill("0");

  return [...head, ...zeros, ...tail].slice(0, 4).join(":");
}

import { beforeEach, describe, expect, it, vi } from "vitest";

import { checkSite } from "@/lib/site-check/check";
import { checkBotId } from "botid/server";

vi.mock("botid/server", () => ({ checkBotId: vi.fn() }));
vi.mock("@/lib/site-check/check", () => ({ checkSite: vi.fn() }));

let visitor = 0;
let GET: (request: Request) => Promise<Response>;

function get(query: string, ip = `1.1.1.${(visitor += 1)}`) {
  return GET(
    new Request(`https://glaurr.test/api/site-checker/check${query}`, {
      headers: { "x-real-ip": ip },
    }),
  );
}

beforeEach(async () => {
  vi.resetModules();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(checkBotId).mockReset().mockResolvedValue({ isBot: false } as never);
  vi.mocked(checkSite).mockReset().mockResolvedValue({ grade: "A" } as never);
  ({ GET } = await import("./route"));
});

describe("GET /api/site-checker/check", () => {
  it("answers with a report the CDN may keep", async () => {
    const response = await get("?host=example.com");

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("public, s-maxage=600");
    expect(await response.json()).toEqual({ grade: "A" });
  });

  it.each([
    "",
    "?host=",
    "?host=Example.com",
    "?host=https://example.com",
    "?host=127.0.0.1",
    "?host=localhost",
    "?host=example.com&again=1",
    "?host=example.com&host=example.org",
  ])("refuses %s without doing any work", async (query) => {
    const response = await get(query);

    expect(response.status).toBe(400);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(checkBotId).not.toHaveBeenCalled();
    expect(checkSite).not.toHaveBeenCalled();
  });

  it("refuses the 11th check in a minute, for that visitor only", async () => {
    for (let count = 0; count < 10; count += 1) {
      expect((await get("?host=example.com", "9.9.9.9")).status).toBe(200);
    }
    const refused = await get("?host=example.com", "9.9.9.9");

    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(checkSite).toHaveBeenCalledTimes(10);
    expect((await get("?host=example.com", "8.8.8.8")).status).toBe(200);
  });

  it("refuses bots", async () => {
    vi.mocked(checkBotId).mockResolvedValue({ isBot: true } as never);

    expect((await get("?host=example.com")).status).toBe(403);
    expect(checkSite).not.toHaveBeenCalled();
  });

  it("still works when the bot check cannot run", async () => {
    vi.mocked(checkBotId).mockRejectedValue(new Error("not on Vercel"));
    expect((await get("?host=example.com")).status).toBe(200);
  });

  it("runs five checks at once and frees the places afterwards", async () => {
    const waiting: (() => void)[] = [];
    vi.mocked(checkSite).mockImplementation(
      () => new Promise((_done, fail) => waiting.push(() => fail(new Error()))),
    );
    const running = Array.from({ length: 5 }, () => get("?host=example.com"));
    await vi.waitFor(() => expect(waiting).toHaveLength(5));

    expect((await get("?host=example.com")).status).toBe(503);

    waiting.forEach((stop) => stop());
    await Promise.all(running);
    vi.mocked(checkSite).mockResolvedValue({ grade: "A" } as never);
    expect((await get("?host=example.com")).status).toBe(200);
  });

  it.each([
    ["timeout", 504, "timeout"],
    ["redirects", 502, "redirects"],
    ["unreachable", 502, "unreachable"],
    ["blocked", 502, "unreachable"],
  ] as const)("answers %s with %i %s", async (code, status, error) => {
    vi.mocked(checkSite).mockImplementation(async () => {
      const errors = await import("@/lib/site-check/safe-request");
      throw new errors.SafeRequestError(code);
    });
    const response = await get("?host=example.com");

    expect(response.status).toBe(status);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ error });
  });

  it("hides the details of an unexpected error", async () => {
    vi.mocked(checkSite).mockRejectedValue(new Error("secret detail"));
    const response = await get("?host=example.com");

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "failed" });
  });
});

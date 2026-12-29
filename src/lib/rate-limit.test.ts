import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createRateLimit, visitorKey } from "./rate-limit";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("createRateLimit", () => {
  it("refuses past the limit and says how long to wait", () => {
    const limit = createRateLimit({ limit: 2, windowMs: 60_000 });

    expect([limit("a"), limit("a")]).toEqual([0, 0]);
    vi.advanceTimersByTime(20_000);
    expect(limit("a")).toBe(40);
  });

  it("counts every key on its own", () => {
    const limit = createRateLimit({ limit: 1, windowMs: 60_000 });

    limit("a");
    expect(limit("b")).toBe(0);
  });

  it("starts again when the window ends", () => {
    const limit = createRateLimit({ limit: 1, windowMs: 60_000 });

    limit("a");
    vi.advanceTimersByTime(60_000);
    expect(limit("a")).toBe(0);
    expect(limit("a")).toBe(60);
  });

  it("forgets one key when asked, and only that one", () => {
    const limit = createRateLimit({ limit: 1, windowMs: 60_000 });

    limit("a");
    limit("b");
    limit.reset("a");
    expect(limit("a")).toBe(0);
    expect(limit("b")).toBe(60);
  });

  it("drops the oldest key when full, and keeps the rest", () => {
    const limit = createRateLimit({ limit: 1, windowMs: 60_000, maxKeys: 2 });

    limit("a");
    limit("b");
    limit("c");
    expect(limit("b")).toBeGreaterThan(0);
    expect(limit("c")).toBeGreaterThan(0);
    expect(limit("a")).toBe(0);
  });
});

describe("visitorKey", () => {
  const key = (headers: HeadersInit) => visitorKey(new Headers(headers));

  it("uses the visitor's address", () => {
    expect(key({ "x-real-ip": "1.2.3.4" })).toBe("1.2.3.4");
    expect(key({ "x-forwarded-for": "1.2.3.4, 5.6.7.8" })).toBe("1.2.3.4");
    expect(key({})).toBe("unknown");
  });

  it("treats one IPv6 network as one visitor", () => {
    const first = key({ "x-real-ip": "2001:db8:1:2::1" });

    expect(key({ "x-real-ip": "2001:DB8:1:2:ffff:1:2:3" })).toBe(first);
    expect(key({ "x-real-ip": "2001:db8:1:3::1" })).not.toBe(first);
    expect(key({ "x-real-ip": "2001:db8::1" })).toBe("2001:db8:0:0");
  });
});

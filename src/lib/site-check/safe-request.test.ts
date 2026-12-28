import type { LookupAddress } from "node:dns";
import http, { type RequestListener } from "node:http";
import type { AddressInfo, LookupFunction } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  MAX_REDIRECTS,
  SafeRequestError,
  isPublicAddress,
  parseTarget,
  publicLookup,
  requestHeaders,
  safeRequest,
  type Hop,
} from "./safe-request";

/*
  Nothing here touches the internet. DNS answers are faked, and the few tests
  that need a real connection use a server on this machine, reached through a
  lookup that skips the address check on purpose.
*/
const servers: http.Server[] = [];

afterEach(() => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
});

async function listen(handler: RequestListener): Promise<number> {
  const server = http.createServer(handler);
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return (server.address() as AddressInfo).port;
}

function dnsAnswer(...addresses: string[]) {
  const answer: LookupAddress[] = addresses.map((address) => ({
    address,
    family: address.includes(":") ? 6 : 4,
  }));
  return vi.fn((_host: string, _options: unknown, done: unknown) => {
    (done as (error: null, all: LookupAddress[]) => void)(null, answer);
  }) as unknown as Parameters<typeof publicLookup>[0];
}

const localLookup: LookupFunction = (_host, options, done) => {
  if (options.all) done(null, [{ address: "127.0.0.1", family: 4 }]);
  else done(null, "127.0.0.1", 4);
};

function hop(url: URL, status: number, location?: string): Hop {
  return {
    url: url.href,
    status,
    headers: location ? { location } : {},
    certificateExpires: null,
  };
}

function codeOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    if (error instanceof SafeRequestError) return error.code;
    throw error;
  }
  return "allowed";
}

const signal = () => AbortSignal.timeout(2_000);

describe("isPublicAddress", () => {
  it.each([
    "0.0.0.0", "10.0.0.1", "100.64.0.1", "127.0.0.1", "169.254.169.254",
    "172.16.0.1", "172.31.255.255", "192.168.1.1", "198.18.0.1", "224.0.0.1",
    "255.255.255.255", "::", "::1", "::ffff:127.0.0.1", "::ffff:8.8.8.8",
    "64:ff9b::a00:1", "fc00::1", "fd00:ec2::254", "fe80::1", "fe80::1%eth0",
    "ff02::1", "2001::1", "2001:db8::1", "2002:7f00:1::1", "not-an-address", "",
  ])("refuses %s", (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  it.each([
    "1.1.1.1", "8.8.8.8", "100.128.0.1", "172.32.0.1",
    "2001:4860:4860::8888", "2606:4700:4700::1111",
  ])("allows %s", (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });
});

describe("parseTarget", () => {
  it.each([
    "https://example.com", "http://example.com/path?query=1",
    "https://example.com:443", "http://1.1.1.1",
  ])("allows %s", (address) => {
    expect(codeOf(() => parseTarget(address))).toBe("allowed");
  });

  it.each([
    "", "example.com", "ftp://example.com", "file:///etc/passwd",
    "javascript:alert(1)", "https://example.com:8080", "http://example.com:22",
    "https://user@example.com", "https://user:password@example.com",
    `https://example.com/${"a".repeat(2_048)}`,
  ])("calls %s invalid", (address) => {
    expect(codeOf(() => parseTarget(address))).toBe("invalid");
  });

  it.each([
    "http://127.0.0.1", "http://127.1", "http://2130706433",
    "http://0x7f000001", "http://0177.0.0.1",
    "http://169.254.169.254/latest/meta-data", "http://[::1]",
    "http://[::ffff:127.0.0.1]",
  ])("blocks %s", (address) => {
    expect(codeOf(() => parseTarget(address))).toBe("blocked");
  });
});

describe("publicLookup", () => {
  const run = (resolve: Parameters<typeof publicLookup>[0], all: boolean) =>
    new Promise<unknown[]>((done) =>
      publicLookup(resolve)("example.com", { all }, (...result) => done(result)),
    );

  it("passes public addresses on, in the shape Node asked for", async () => {
    const resolve = dnsAnswer("1.1.1.1", "2606:4700:4700::1111");
    expect(await run(resolve, false)).toEqual([null, "1.1.1.1", 4]);
    expect(await run(resolve, true)).toEqual([
      null,
      [
        { address: "1.1.1.1", family: 4 },
        { address: "2606:4700:4700::1111", family: 6 },
      ],
    ]);
  });

  it("refuses the name when any one of its addresses is private", async () => {
    const [error] = await run(dnsAnswer("1.1.1.1", "10.0.0.1"), true);
    expect(error).toMatchObject({ code: "blocked" });
  });

  it("refuses an empty answer", async () => {
    const [error] = await run(dnsAnswer(), true);
    expect(error).toMatchObject({ code: "blocked" });
  });
});

describe("requestHeaders", () => {
  it("never connects when the name points at a private address", async () => {
    const handler = vi.fn<RequestListener>((_request, response) => {
      response.end();
    });
    const port = await listen(handler);
    await expect(
      requestHeaders(new URL(`http://example.com:${port}`), {
        signal: signal(),
        lookup: publicLookup(dnsAnswer("127.0.0.1")),
      }),
    ).rejects.toMatchObject({ code: "blocked" });
    expect(handler).not.toHaveBeenCalled();
  });

  it("returns the headers and hangs up on a body that never ends", async () => {
    let hungUp = () => {};
    const closed = new Promise<void>((done) => (hungUp = done));
    const port = await listen((_request, response) => {
      response.writeHead(200, { "Set-Cookie": ["a=1", "b=2"], "X-Test": "yes" });
      const timer = setInterval(() => response.write("x".repeat(1_024)), 5);
      response.on("close", () => {
        clearInterval(timer);
        hungUp();
      });
    });
    const result = await requestHeaders(new URL(`http://example.com:${port}`), {
      signal: signal(),
      lookup: localLookup,
    });
    expect(result).toMatchObject({
      status: 200,
      headers: { "x-test": "yes", "set-cookie": ["a=1", "b=2"] },
      certificateExpires: null,
    });
    await closed;
  });

  it("gives up on a server that never answers", async () => {
    const port = await listen(() => {});
    await expect(
      requestHeaders(new URL(`http://example.com:${port}`), {
        signal: AbortSignal.timeout(100),
        lookup: localLookup,
      }),
    ).rejects.toMatchObject({ code: "timeout" });
  });

  it("reports a refused connection as unreachable", async () => {
    const port = await listen(() => {});
    const [server] = servers.splice(0);
    await new Promise((done) => server.close(done));
    await expect(
      requestHeaders(new URL(`http://example.com:${port}`), {
        signal: signal(),
        lookup: localLookup,
      }),
    ).rejects.toMatchObject({ code: "unreachable" });
  });
});

describe("safeRequest", () => {
  it("follows redirects, including relative ones, and returns every hop", async () => {
    const answers: Record<string, [number, string?]> = {
      "http://example.com/": [301, "https://example.com/"],
      "https://example.com/": [302, "/home"],
      "https://example.com/home": [200],
    };
    const hops = await safeRequest("http://example.com", {
      request: async (url) => hop(url, ...answers[url.href]),
    });
    expect(hops.map(({ url }) => url)).toEqual(Object.keys(answers));
  });

  it.each([
    ["http://169.254.169.254/latest/meta-data", "blocked"],
    ["http://[::1]/", "blocked"],
    ["https://example.com:8080/", "redirects"],
    ["file:///etc/passwd", "redirects"],
  ])("stops at a redirect to %s", async (location, code) => {
    const request = vi.fn(async (url: URL) => hop(url, 302, location));
    await expect(
      safeRequest("https://example.com", { request }),
    ).rejects.toMatchObject({ code });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("gives up on a redirect loop", async () => {
    const request = vi.fn(async (url: URL) => hop(url, 302, "/again"));
    await expect(
      safeRequest("https://example.com", { request }),
    ).rejects.toMatchObject({ code: "redirects" });
    expect(request).toHaveBeenCalledTimes(MAX_REDIRECTS + 1);
  });

  it("shares one time limit between all hops", async () => {
    const signals = new Set<AbortSignal>();
    await safeRequest("https://example.com", {
      request: async (url, options) => {
        signals.add(options.signal);
        return url.pathname === "/" ? hop(url, 302, "/home") : hop(url, 200);
      },
    });
    expect(signals.size).toBe(1);
  });
});

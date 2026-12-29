import { lookup as systemLookup } from "node:dns";
import http, { type IncomingHttpHeaders } from "node:http";
import https from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { TLSSocket } from "node:tls";

/*
  Requests an address typed by a stranger, for the site checker microapp. The
  danger is SSRF: a visitor pointing our server at itself, at the hosting
  provider's internal network or at a private machine.

  Addresses are checked twice. parseTarget covers IPs typed directly, which
  Node connects to without a DNS lookup. publicLookup covers names, and runs
  as part of the connection itself, so the address that was checked is the one
  used; checking first and connecting later would leave a gap in which the DNS
  answer can change. Redirects are followed by hand so each one goes through
  both checks again.

  Only the headers are read. The connection is closed before the body, so a
  huge or endless page costs nothing.
*/
export const MAX_REDIRECTS = 5;
export const TIMEOUT_MS = 8_000;

const MAX_ADDRESS_LENGTH = 2_048;
const MAX_HEADER_BYTES = 32 * 1024;
const USER_AGENT = "Mozilla/5.0 (compatible; SiteChecker/1.0)";
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export type SafeRequestErrorCode =
  | "invalid"
  | "blocked"
  | "unreachable"
  | "timeout"
  | "certificate"
  | "redirects";

export class SafeRequestError extends Error {
  constructor(
    readonly code: SafeRequestErrorCode,
    options?: ErrorOptions,
  ) {
    super(`Site request failed: ${code}`, options);
    this.name = "SafeRequestError";
  }
}

export type Hop = {
  url: string;
  status: number;
  headers: IncomingHttpHeaders;
  certificateExpires: Date | null;
};

type HopRequest = (
  url: URL,
  options: { signal: AbortSignal },
) => Promise<Hop>;

const reservedV4 = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  reservedV4.addSubnet(network, prefix, "ipv4");
}

const publicV6 = new BlockList();
publicV6.addSubnet("2000::", 3, "ipv6");

const reservedV6 = new BlockList();
for (const [network, prefix] of [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
] as const) {
  reservedV6.addSubnet(network, prefix, "ipv6");
}

export function isPublicAddress(address: string): boolean {
  switch (isIP(address)) {
    case 4:
      return !reservedV4.check(address, "ipv4");
    case 6:
      return (
        !address.includes("%") &&
        publicV6.check(address, "ipv6") &&
        !reservedV6.check(address, "ipv6")
      );
    default:
      return false;
  }
}

export function parseTarget(address: string, base?: URL): URL {
  if (address.length > MAX_ADDRESS_LENGTH || !URL.canParse(address, base)) {
    throw new SafeRequestError("invalid");
  }

  const url = new URL(address, base);
  const allowed =
    (url.protocol === "http:" || url.protocol === "https:") &&
    ["", "80", "443"].includes(url.port) &&
    url.username === "" &&
    url.password === "";
  if (!allowed) throw new SafeRequestError("invalid");

  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) && !isPublicAddress(host)) {
    throw new SafeRequestError("blocked");
  }

  return url;
}

export function publicLookup(resolve = systemLookup): LookupFunction {
  return (hostname, options, callback) => {
    resolve(hostname, { ...options, all: true }, (error, addresses) => {
      if (error) return callback(error, "");

      const [first] = addresses;
      if (!first || !addresses.every((entry) => isPublicAddress(entry.address))) {
        return callback(new SafeRequestError("blocked"), "");
      }

      if (options.all) callback(null, addresses);
      else callback(null, first.address, first.family);
    });
  };
}

export function requestHeaders(
  url: URL,
  { signal, lookup = publicLookup() }: { signal: AbortSignal; lookup?: LookupFunction },
): Promise<Hop> {
  return new Promise((resolve, reject) => {
    const client = url.protocol === "https:" ? https : http;
    const request = client.request(url, {
      method: "GET",
      agent: false,
      lookup,
      signal,
      maxHeaderSize: MAX_HEADER_BYTES,
      headers: { "User-Agent": USER_AGENT, Accept: "text/html,*/*;q=0.8" },
    });

    request.on("response", (response) => {
      response.on("error", () => {});
      resolve({
        url: url.href,
        status: response.statusCode ?? 0,
        headers: response.headers,
        certificateExpires: certificateExpiry(response.socket),
      });
      request.destroy();
    });
    request.on("error", (error) => reject(toSafeRequestError(error, signal)));
    request.end();
  });
}

export async function safeRequest(
  address: string,
  {
    request = requestHeaders,
    timeoutMs = TIMEOUT_MS,
  }: { request?: HopRequest; timeoutMs?: number } = {},
): Promise<Hop[]> {
  const signal = AbortSignal.timeout(timeoutMs);
  const hops: Hop[] = [];
  let url = parseTarget(address);

  while (true) {
    const hop = await request(url, { signal });
    hops.push(hop);

    const { location } = hop.headers;
    if (!REDIRECT_STATUSES.has(hop.status) || !location) return hops;
    if (hops.length > MAX_REDIRECTS) throw new SafeRequestError("redirects");

    url = parseRedirect(location, url);
  }
}

function parseRedirect(location: string, from: URL): URL {
  try {
    return parseTarget(location, from);
  } catch (error) {
    if (error instanceof SafeRequestError && error.code === "invalid") {
      throw new SafeRequestError("redirects", { cause: error });
    }
    throw error;
  }
}

function certificateExpiry(socket: unknown): Date | null {
  if (!(socket instanceof TLSSocket)) return null;
  const expires = new Date(socket.getPeerCertificate().valid_to);
  return Number.isNaN(expires.getTime()) ? null : expires;
}

function toSafeRequestError(
  error: NodeJS.ErrnoException,
  signal: AbortSignal,
): SafeRequestError {
  if (error instanceof SafeRequestError) return error;
  if (signal.aborted) return new SafeRequestError("timeout", { cause: error });

  const certificate = /CERT|SELF_SIGNED|UNABLE_TO_VERIFY/.test(error.code ?? "");
  return new SafeRequestError(certificate ? "certificate" : "unreachable", {
    cause: error,
  });
}

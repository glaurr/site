import type { IncomingHttpHeaders } from "node:http";
import { describe, expect, it } from "vitest";

import { gradeSite, type CheckId, type SiteFacts } from "./grade";

const good: IncomingHttpHeaders = {
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "content-security-policy": "default-src 'self'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "set-cookie": ["id=1; Secure; HttpOnly; SameSite=Lax"],
};

const facts = (changes: Partial<SiteFacts> = {}): SiteFacts => ({
  https: "valid",
  certificateDays: 60,
  redirectsToHttps: true,
  headers: good,
  ...changes,
});

const withHeaders = (headers: IncomingHttpHeaders) =>
  facts({ headers: { ...good, ...headers } });

function resultOf(id: CheckId, input: SiteFacts) {
  return gradeSite(input).findings.find((finding) => finding.id === id)?.result;
}

describe("grade", () => {
  it("gives an A when everything is in place", () => {
    const { grade, findings } = gradeSite(facts());

    expect(grade).toBe("A");
    expect(findings).toHaveLength(8);
    expect(findings.every(({ result }) => result === "pass")).toBe(true);
  });

  it("gives a D to a site with https and no security headers", () => {
    expect(gradeSite(facts({ headers: {} })).grade).toBe("D");
  });

  it.each(["certificate", "missing"] as const)(
    "gives an F when https is %s, whatever else is right",
    (https) => {
      expect(gradeSite(facts({ https })).grade).toBe("F");
    },
  );

  it("skips the header checks when no page answered", () => {
    const { findings } = gradeSite(facts({ https: "certificate", headers: null }));
    expect(findings.map(({ id }) => id)).toEqual(["https", "redirect"]);
  });
});

describe("https and hsts", () => {
  it.each([
    [60, "pass"],
    [14, "pass"],
    [13, "warn"],
    [null, "pass"],
  ])("with %s certificate days left: %s", (certificateDays, result) => {
    expect(resultOf("https", facts({ certificateDays }))).toBe(result);
  });

  it.each([
    ["max-age=31536000", "pass"],
    ['max-age="31536000"', "pass"],
    ["max-age=3600", "warn"],
    ["max-age=0", "fail"],
    ["includeSubDomains", "fail"],
    [undefined, "fail"],
  ])("hsts %s: %s", (value, result) => {
    const input = withHeaders({ "strict-transport-security": value });
    expect(resultOf("hsts", input)).toBe(result);
  });

  it("does not count hsts sent without working https", () => {
    expect(resultOf("hsts", facts({ https: "missing" }))).toBe("fail");
  });
});

describe("csp and framing", () => {
  it.each([
    ["default-src 'self'", "pass"],
    ["script-src 'nonce-abc' 'unsafe-inline'", "pass"],
    ["script-src 'self' 'unsafe-inline'", "warn"],
    ["default-src *", "warn"],
    ["frame-ancestors 'none'", "warn"],
    [undefined, "fail"],
  ])("csp %s: %s", (value, result) => {
    const input = withHeaders({ "content-security-policy": value });
    expect(resultOf("csp", input)).toBe(result);
  });

  it("gives half for a policy that only reports", () => {
    const input = withHeaders({
      "content-security-policy": undefined,
      "content-security-policy-report-only": "default-src 'self'",
    });
    expect(resultOf("csp", input)).toBe("warn");
  });

  it.each([
    ["frame-ancestors 'self'", undefined, "pass"],
    ["frame-ancestors *", "DENY", "fail"],
    [undefined, "DENY", "pass"],
    [undefined, "sameorigin", "pass"],
    [undefined, "ALLOW-FROM https://example.com", "fail"],
    [undefined, undefined, "fail"],
  ])("framing with csp %s and x-frame-options %s: %s", (csp, frame, result) => {
    const input = withHeaders({
      "content-security-policy": csp,
      "x-frame-options": frame,
    });
    expect(resultOf("framing", input)).toBe(result);
  });
});

describe("other headers", () => {
  it.each([
    ["no-referrer", "pass"],
    ["no-referrer, strict-origin-when-cross-origin", "pass"],
    ["unsafe-url", "fail"],
    [undefined, "warn"],
  ])("referrer %s: %s", (value, result) => {
    const input = withHeaders({ "referrer-policy": value });
    expect(resultOf("referrer", input)).toBe(result);
  });

  it.each([
    [undefined, "pass"],
    [["a=1; Secure; HttpOnly; SameSite=Lax"], "pass"],
    [["a=1; secure; httponly; samesite=none"], "pass"],
    [["a=1; Secure; SameSite=Lax"], "warn"],
    [["a=1; Secure; HttpOnly"], "warn"],
    [["a=secure; HttpOnly; SameSite=Lax"], "fail"],
    [["a=1; Secure; HttpOnly; SameSite=Lax", "b=2"], "fail"],
  ])("cookies %j: %s", (cookies, result) => {
    const input = withHeaders({ "set-cookie": cookies });
    expect(resultOf("cookies", input)).toBe(result);
  });

  it("fails nosniff when the header is missing", () => {
    const input = withHeaders({ "x-content-type-options": undefined });
    expect(resultOf("nosniff", input)).toBe("fail");
  });
});

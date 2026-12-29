import { describe, expect, it } from "vitest";

import { normalizeHost } from "./host";

describe("normalizeHost", () => {
  it.each([
    ["example.com", "example.com"],
    ["  Example.COM ", "example.com"],
    ["https://example.com/about?x=1#top", "example.com"],
    ["HTTP://www.example.com", "www.example.com"],
    ["example.com.", "example.com"],
    ["example.com:443", "example.com"],
    ["münchen.de", "xn--mnchen-3ya.de"],
  ])("reads %s as %s", (input, host) => {
    expect(normalizeHost(input)).toBe(host);
  });

  it.each([
    "",
    "   ",
    "localhost",
    "not a site",
    "127.0.0.1",
    "2130706433",
    "0x7f.1",
    "[::1]",
    "example.com:8080",
    "user@example.com",
    "mailto:someone@example.com",
    "ftp://example.com",
    "javascript:alert(1)",
    "-bad.com",
    "a..com",
    `${"a".repeat(64)}.com`,
    `${"a.".repeat(200)}com`,
    "a".repeat(5_000),
  ])("refuses %s", (input) => {
    expect(normalizeHost(input)).toBeNull();
  });

  it("leaves an already normalized host as it is", () => {
    const host = normalizeHost("https://MÜNCHEN.de/path") ?? "";
    expect(normalizeHost(host)).toBe(host);
  });
});

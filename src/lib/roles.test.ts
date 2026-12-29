import type { Account } from "next-auth";
import { describe, expect, it } from "vitest";

import { isAdmin, toSession, toToken } from "./roles";

const password = {
  provider: "credentials",
  type: "credentials",
  providerAccountId: "admin",
} as Account;
const github = {
  provider: "github",
  type: "oauth",
  providerAccountId: "583231",
} as Account;

const expires = "2027-01-01T00:00:00.000Z";
const signIn = (account: Account, token = {}) =>
  toSession(expires, toToken(token, account));

describe("roles", () => {
  it("makes the password login the admin", () => {
    const session = signIn(password, { sub: "admin", email: "me@example.com" });

    expect(isAdmin(session)).toBe(true);
    expect(session.user?.email).toBe("me@example.com");
  });

  it("never makes a GitHub login the admin", () => {
    expect(isAdmin(signIn(github))).toBe(false);
    expect(isAdmin(signIn(github, { sub: "admin", role: "admin" }))).toBe(
      false,
    );
  });

  it("refuses sessions without a known role", () => {
    const old = { sub: "admin", email: "me@example.com" };

    expect(isAdmin(null)).toBe(false);
    expect(isAdmin({ expires })).toBe(false);
    expect(isAdmin(toSession(expires, old))).toBe(false);
    expect(isAdmin(toSession(expires, { ...old, role: "owner" }))).toBe(false);
  });

  it("keeps the role on later requests", () => {
    const token = toToken({}, password);

    expect(toToken(token)).toEqual(token);
    expect(toToken(token, null)).toEqual(token);
  });

  it("knows a visitor by GitHub's id, and drops the email and picture", () => {
    const token = toToken(
      { sub: "random", name: "octocat", email: "a@b.c", picture: "x.png" },
      github,
    );

    expect(token).toEqual({ sub: "583231", name: "octocat", role: "visitor" });
  });
});

import type { Account, Session, User } from "next-auth";
import type { JWT } from "next-auth/jwt";

/*
  Who a session belongs to. The admin and the visitors who sign in with GitHub
  share one login system, so being logged in proves nothing by itself: only
  the password login gives the admin role, and a session without a role, such
  as one from before roles existed, gets no access at all.

  The role is written into the signed cookie once, at sign-in.
*/
export type Role = "admin" | "visitor";

declare module "next-auth" {
  interface User {
    role?: Role;
  }
}

export function toToken(token: JWT, account?: Account | null): JWT {
  if (!account) return token;
  if (account.provider === "credentials") return { ...token, role: "admin" };
  return {
    sub: account.providerAccountId,
    name: token.name,
    role: "visitor",
  };
}

export function toSession(expires: string, token: JWT): Session {
  return {
    expires,
    user: {
      id: token.sub,
      name: token.name,
      email: token.email,
      role: toRole(token.role),
    },
  };
}

export function isAdmin(
  session: Session | null,
): session is Session & { user: User } {
  return session?.user?.role === "admin";
}

function toRole(value: unknown): Role | undefined {
  return value === "admin" || value === "visitor" ? value : undefined;
}

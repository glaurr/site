import NextAuth, { CredentialsSignin } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import GitHub from "next-auth/providers/github";
import { redirect } from "next/navigation";
import bcrypt from "bcryptjs";

import { createRateLimit, visitorKey } from "./rate-limit";
import { isAdmin, toSession, toToken } from "./roles";
import { loginSchema } from "./schemas";
import { admitVisitor } from "./visitors";

const CHECKER_PATH = "/microapps/site-checker";

export class TooManyLogins extends CredentialsSignin {
  code = "limited";
}

const failedLogins = createRateLimit({ limit: 5, windowMs: 15 * 60_000 });

/*
  only one account for admin - is not a database row:
  it is ADMIN_EMAIL plus ADMIN_PASSWORD_HASH from the environment;
  that keeps logging in from waking the Neon compute, and removes a table whose only
  row would be seeded from those same variables anyway

  Visitors of the site checker sign in with GitHub instead. They do have a row
  and never get the admin role, see roles.ts. The empty scope means GitHub only
  shares the public profile.

  The login limit sits in authorize and not in the login form's action, because
  Auth.js also accepts passwords on its own address. Every try is counted
  before the password is checked, so sending many at once does not help.
*/
export const { handlers, signIn, signOut, auth } = NextAuth({
  session: { strategy: "jwt" },
  pages: {
    signIn: CHECKER_PATH,
    error: CHECKER_PATH,
  },
  callbacks: {
    async signIn({ user, account }) {
      if (account?.provider !== "github") return true;

      const result = await admitVisitor(
        account.providerAccountId,
        user.name ?? account.providerAccountId,
      );
      return result === "admitted" || `${CHECKER_PATH}?error=${result}`;
    },
    jwt: ({ token, account }) => toToken(token, account),
    session: ({ session, token }) => toSession(session.expires, token),
  },
  providers: [
    GitHub({
      authorization: { params: { scope: "" } },
      checks: ["pkce", "state"],
      profile: ({ id, login }) => ({ id: id.toString(), name: login }),
    }),
    Credentials({
      credentials: {
        email: {},
        password: {},
      },
      authorize: async (credentials, request) => {
        const visitor = visitorKey(request.headers);
        if (failedLogins(visitor) > 0) throw new TooManyLogins();

        const parsed = loginSchema.safeParse(credentials);
        if (!parsed.success) return null;

        const adminEmail = process.env.ADMIN_EMAIL;
        const adminPasswordHash = process.env.ADMIN_PASSWORD_HASH;
        if (!adminEmail || !adminPasswordHash) {
          throw new Error("ADMIN_EMAIL and ADMIN_PASSWORD_HASH are not set");
        }

        /*
          Both checks run before either is acted on. Returning early on a wrong
          email would answer faster than a wrong password, which tells an
          attacker which half they got right.

          I WILL UPDATE THIS IN A LATER UPDATE TO BE EVEN BETTER
        */
        const emailMatches =
          parsed.data.email.toLowerCase() === adminEmail.toLowerCase();
        const passwordMatches = await bcrypt.compare(
          parsed.data.password,
          adminPasswordHash,
        );

        if (!emailMatches || !passwordMatches) return null;

        failedLogins.reset(visitor);
        return { id: "admin", email: adminEmail };
      },
    }),
  ],
});

/* this HAS to be called in admin server actions */
export async function requireAdmin() {
  const session = await auth();
  if (!isAdmin(session)) redirect("/admin/login");
  return session;
}

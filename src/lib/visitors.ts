import { prisma } from "./prisma";

export const MAX_VISITORS = 50;

const SIGN_UP_LOCK = 7301;

/*
  Decides whether someone who proved who they are on GitHub gets in, and
  records the visit.

  The number of accounts is capped to stay inside the free database plan. The
  lock lets one sign-in through at a time, so two people cannot both take the
  last place. Postgres releases it when the transaction ends. Blocked accounts
  keep their row, or the block would be forgotten, but do not use up a place.

  The timeouts are longer than usual because the database may have to wake up.
*/
export async function admitVisitor(
  githubId: string,
  username: string,
): Promise<"admitted" | "blocked" | "full"> {
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${SIGN_UP_LOCK})`;

      const visitor = await tx.visitor.findUnique({ where: { githubId } });
      if (visitor?.blockedAt) return "blocked";
      if (visitor) {
        await tx.visitor.update({
          where: { githubId },
          data: { username, lastSignInAt: new Date() },
        });
        return "admitted";
      }

      const taken = await tx.visitor.count({ where: { blockedAt: null } });
      if (taken >= MAX_VISITORS) return "full";

      await tx.visitor.create({ data: { githubId, username } });
      return "admitted";
    },
    { maxWait: 10_000, timeout: 10_000 },
  );
}

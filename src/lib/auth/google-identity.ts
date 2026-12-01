import { randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { GoogleProfile } from "@/lib/auth/google";

/** A verified provider subject is identity; an unverified local contact is not.
 * A contact collision creates an independent account, never a silent merge. */
export async function resolveGoogleUser(profile: GoogleProfile) {
  const key = { provider_providerAccountId: { provider: "google", providerAccountId: profile.sub } };
  for (let attempt = 0; attempt < 3; attempt++) {
    const identity = await db.authIdentity.findUnique({ where: key, include: { user: true } });
    if (identity) return { user: identity.user, separateAccount: false };
    const email = profile.emailVerified && profile.email ? profile.email.trim().toLowerCase() : null;
    const collision = email ? await db.user.findUnique({ where: { contact: email }, select: { id: true } }) : null;
    try {
      const user = await db.user.create({ data: {
        name: profile.name || "مستخدم درعك",
        username: `go_${randomBytes(10).toString("hex")}`,
        contact: collision ? null : email,
        contactType: email && !collision ? "email" : "none",
        avatar: profile.picture,
        identities: { create: { provider: "google", providerAccountId: profile.sub, email } },
      } });
      return { user, separateAccount: Boolean(collision) };
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;
      // A concurrent callback may have created the subject or claimed the contact.
    }
  }
  throw new Error("google-identity-conflict");
}

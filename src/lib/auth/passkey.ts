import { createHash, randomBytes } from "node:crypto";
import {
  generateRegistrationOptions,
  generateAuthenticationOptions,
  verifyRegistrationResponse,
  verifyAuthenticationResponse,
} from "@simplewebauthn/server";
import { db } from "@/lib/db";
import { credentialRevision } from "@/lib/auth/totp-service";
import { base32Encode } from "@/lib/auth/totp";

export const PASSKEY_COOKIE = "deraak_passkey_flow";
export const PASSKEY_FLOW_TTL_SECONDS = 180;

export function passkeyHost(): { origin: string; rpID: string } {
  const raw = process.env.APP_PUBLIC_ORIGIN?.trim();
  if (!raw) throw new Error("APP_PUBLIC_ORIGIN is required for WebAuthn");
  const url = new URL(raw);
  if (url.protocol !== "https:" && !(process.env.NODE_ENV !== "production" && url.hostname === "localhost")) {
    throw new Error("WebAuthn needs an HTTPS public origin");
  }
  if (url.pathname !== "/" || url.search || url.hash || url.username || url.password) throw new Error("Invalid WebAuthn origin");
  return { origin: url.origin, rpID: url.hostname };
}

export const flowHash = (token: string) => createHash("sha256").update(token).digest("hex");

export async function beginPasskeyFlow(userId: string, kind: "register" | "authenticate") {
  const user = await db.user.findUnique({ where: { id: userId }, include: { passkeys: true } });
  if (!user || user.status !== "active") throw new Error("not-eligible");
  if (kind === "register" && user.passkeyEnabledAt) throw new Error("already-enrolled");
  if (kind === "authenticate" && (!user.passkeyEnabledAt || user.passkeys.length === 0)) throw new Error("not-enrolled");
  const { rpID } = passkeyHost();
  const options = kind === "register"
    ? await generateRegistrationOptions({
        rpName: "DERAAK",
        rpID,
        userID: new Uint8Array(Buffer.from(user.id, "utf8")),
        userName: user.username ?? user.id,
        userDisplayName: user.name || user.username || "DERAAK member",
        attestationType: "none",
        authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
        supportedAlgorithmIDs: [-7, -257],
        excludeCredentials: user.passkeys.map((p) => ({ id: p.id })),
      })
    : await generateAuthenticationOptions({
        rpID,
        userVerification: "required",
        allowCredentials: user.passkeys.map((p) => ({
          id: p.id,
          transports: JSON.parse(p.transports) as ("usb" | "ble" | "nfc" | "internal" | "hybrid")[],
        })),
      });
  const token = randomBytes(32).toString("base64url");
  await db.passkeyFlow.create({
    data: { id: flowHash(token), userId, kind, challenge: options.challenge, revision: credentialRevision(user), expiresAt: new Date(Date.now() + PASSKEY_FLOW_TTL_SECONDS * 1000) },
  });
  void db.passkeyFlow.deleteMany({ where: { expiresAt: { lt: new Date() } } }).catch(() => undefined);
  return { token, options };
}

export async function consumePasskeyFlow(token: string, kind: "register" | "authenticate", userId: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const id = flowHash(token);
  const flow = await db.passkeyFlow.findUnique({ where: { id } });
  if (!flow || flow.userId !== userId || flow.kind !== kind || flow.expiresAt <= new Date()) return null;
  const removed = await db.passkeyFlow.deleteMany({ where: { id, userId, kind, expiresAt: { gt: new Date() } } });
  if (removed.count !== 1) return null;
  const user = await db.user.findUnique({ where: { id: userId } });
  if (!user || user.status !== "active" || credentialRevision(user) !== flow.revision) return null;
  return flow;
}

export async function enrollPasskey(userId: string, challenge: string, response: unknown) {
  const { origin, rpID } = passkeyHost();
  const result = await verifyRegistrationResponse({
    response: response as Parameters<typeof verifyRegistrationResponse>[0]["response"],
    expectedChallenge: challenge,
    expectedOrigin: origin,
    expectedRPID: rpID,
    requireUserVerification: true,
    supportedAlgorithmIDs: [-7, -257],
  });
  if (!result.verified || !result.registrationInfo?.userVerified) throw new Error("invalid-passkey");
  const { credential } = result.registrationInfo;
  const now = new Date();
  const backupCodes = Array.from({ length: 8 }, () => {
    const value = base32Encode(randomBytes(5)).slice(0, 8);
    return value.slice(0, 4) + "-" + value.slice(4);
  });
  const issuedBackupCodes = await db.$transaction(async (tx) => {
    const updated = await tx.user.updateMany({ where: { id: userId, status: "active", passkeyEnabledAt: null }, data: { passkeyEnabledAt: now } });
    if (updated.count !== 1) throw new Error("already-enrolled");
    await tx.passkeyCredential.create({
      data: { id: credential.id, userId, publicKey: Buffer.from(credential.publicKey), counter: credential.counter, transports: JSON.stringify(credential.transports ?? []) },
    });
    // Do not erase existing TOTP backup codes if the user already enrolled them.
    const existing = await tx.backupCode.count({ where: { userId, usedAt: null } });
    if (existing > 0) return [];
    await tx.backupCode.createMany({ data: backupCodes.map((value) => ({
      userId, codeHash: createHash("sha256").update(value.replace("-", "")).digest("hex"),
    })) });
    return backupCodes;
  });
  return issuedBackupCodes;
}

export async function authenticatePasskey(userId: string, challenge: string, response: unknown) {
  const candidate = response as { id?: unknown };
  if (typeof candidate?.id !== "string" || candidate.id.length > 2000) throw new Error("invalid-credential");
  const credential = await db.passkeyCredential.findUnique({ where: { id: candidate.id } });
  if (!credential || credential.userId !== userId) throw new Error("invalid-credential");
  const { origin, rpID } = passkeyHost();
  const verified = await verifyAuthenticationResponse({
    response: response as Parameters<typeof verifyAuthenticationResponse>[0]["response"],
    expectedChallenge: challenge,
    expectedOrigin: origin,
    expectedRPID: rpID,
    requireUserVerification: true,
    credential: {
      id: credential.id,
      publicKey: new Uint8Array(credential.publicKey),
      counter: credential.counter,
      transports: JSON.parse(credential.transports),
    },
  });
  if (!verified.verified || !verified.authenticationInfo.userVerified) throw new Error("invalid-assertion");
  const changed = await db.passkeyCredential.updateMany({
    where: { id: credential.id, userId, counter: credential.counter },
    data: { counter: verified.authenticationInfo.newCounter, lastUsedAt: new Date() },
  });
  if (changed.count !== 1) throw new Error("credential-replayed");
}

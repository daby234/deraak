import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { evidenceKeyRing, type EvidenceKeyRing } from "./evidence-crypto";

/** Versioned authenticated field envelopes. Legacy plaintext remains readable.
 * Uses the existing durable key ring, with a separate derived key per field.
 * Never replace or regenerate deployment keys when enabling this feature.
 */
export const FIELD_PREFIX = "deraak:field:v1:";

function fieldKey(key: Buffer, context: string): Buffer {
  return Buffer.from(hkdfSync("sha256", key, "deraak-private-fields-v1", context, 32));
}

export function encryptPrivateField(value: string, context: string, ring = evidenceKeyRing()): string {
  if (!ring.current) throw new Error("PRIVATE_FIELD_KEY_MISSING");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", fieldKey(ring.current.key, context), iv);
  cipher.setAAD(Buffer.from(`${FIELD_PREFIX}${context}`));
  const body = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return `${FIELD_PREFIX}${ring.current.version}:${Buffer.concat([iv, body, cipher.getAuthTag()]).toString("base64url")}`;
}

export function decryptPrivateField(value: string, context: string, ring?: EvidenceKeyRing): string {
  if (!value.startsWith(FIELD_PREFIX)) return value;
  const match = /^deraak:field:v1:(\d+):([A-Za-z0-9_-]+)$/.exec(value);
  if (!match) throw new Error("PRIVATE_FIELD_INVALID");
  const keys = ring ?? evidenceKeyRing();
  const version = Number(match[1]);
  const key = [keys.current, keys.previous].find((candidate) => candidate?.version === version);
  if (!key) throw new Error("PRIVATE_FIELD_KEY_VERSION_MISSING");
  const blob = Buffer.from(match[2], "base64url");
  if (blob.length < 28) throw new Error("PRIVATE_FIELD_INVALID");
  try {
    const decipher = createDecipheriv("aes-256-gcm", fieldKey(key.key, context), blob.subarray(0, 12));
    decipher.setAAD(Buffer.from(`${FIELD_PREFIX}${context}`));
    decipher.setAuthTag(blob.subarray(-16));
    return Buffer.concat([decipher.update(blob.subarray(12, -16)), decipher.final()]).toString("utf8");
  } catch {
    // No ciphertext, plaintext, keys or OpenSSL payloads in error messages.
    throw new Error("PRIVATE_FIELD_AUTHENTICATION_FAILED");
  }
}

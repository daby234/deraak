"use client";

/**
 * A vault key is a 256-bit bearer credential sent only in the request header.
 * The server stores its hash; evidence encryption uses separate server keys.
 * Keep an in-memory copy when browser storage is blocked, never a new key per request.
 */
const STORAGE_KEY = "deraak_ab_vault_key_v1";
const CHANGE_EVENT = "deraak:vault-key-changed";
const KEY_PATTERN = /^[a-f0-9]{64}$/i;
let activeKey: string | null = null;
let persisted = false;

function randomHex(): string {
  if (!globalThis.crypto?.getRandomValues) {
    throw new Error("التوليد الآمن للمفتاح غير متاح — افتح درعك عبر HTTPS في متصفح حديث");
  }
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function saveKey(key: string): string {
  // Set memory before trying storage: quota/privacy failures must never lose it.
  activeKey = key;
  persisted = false;
  try {
    globalThis.localStorage.setItem(STORAGE_KEY, key);
    persisted = globalThis.localStorage.getItem(STORAGE_KEY) === key;
  } catch { /* The same key remains available for this page session. */ }
  return key;
}

export function getVaultKey(): string {
  if (activeKey) return activeKey;
  try {
    const saved = globalThis.localStorage.getItem(STORAGE_KEY);
    if (saved && KEY_PATTERN.test(saved)) {
      activeKey = saved; // Hashes are case-sensitive: preserve existing credentials exactly.
      persisted = true;
      return activeKey;
    }
  } catch { /* Continue with a stable in-memory key. */ }
  return saveKey(randomHex());
}

/** False means the key needs a backup before the user closes/reloads this page. */
export function isVaultKeyPersisted(): boolean {
  getVaultKey();
  return persisted;
}

function notifyChange() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** Opens a new vault; it neither deletes evidence nor destroys a saved old key. */
export function regenerateVaultKey(): string {
  const key = saveKey(randomHex());
  notifyChange();
  return key;
}

/** Accept only our versioned backup or the existing 64-hex key format. */
export function parseVaultBackup(value: string): string {
  const raw = value.trim();
  if (raw.length > 2048) throw new Error("ملف المفتاح غير صالح");
  if (KEY_PATTERN.test(raw)) return raw;
  try {
    const backup = JSON.parse(raw) as { format?: unknown; version?: unknown; key?: unknown };
    if (backup.format === "deraak-vault-key" && backup.version === 1 && typeof backup.key === "string" && KEY_PATTERN.test(backup.key)) {
      return backup.key;
    }
  } catch { /* Report a generic, non-secret error. */ }
  throw new Error("المفتاح غير صالح — اختر نسخة درعك المحفوظة أو أدخل مفتاحاً من 64 خانة");
}

export function importVaultKey(value: string): string {
  const key = saveKey(parseVaultBackup(value));
  notifyChange();
  return key;
}

export function exportVaultKey(): string {
  return JSON.stringify({ format: "deraak-vault-key", version: 1, key: getVaultKey() }, null, 2);
}

/** Synchronize multiple vault views and deliberate key changes in other tabs. */
export function subscribeVaultKey(listener: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  const onStorage = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY && event.key !== null) return;
    if (event.key === STORAGE_KEY && event.newValue && KEY_PATTERN.test(event.newValue)) {
      activeKey = event.newValue;
      persisted = true;
    } else {
      // Clearing storage must not silently strand evidence during this session.
      persisted = false;
    }
    listener();
  };
  window.addEventListener(CHANGE_EVENT, listener);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function maskKey(key: string): string {
  return key ? `${key.slice(0, 4)}…${key.slice(-4)}` : "—";
}

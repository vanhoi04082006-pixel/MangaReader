// =============================================================
// Multi-Storage — Ma hoa credentials luu trong DB (AES-256-GCM)
//
// Dinh dang: v1:<iv base64>:<authTag base64>:<ciphertext base64>
// Khoa nam trong bien STORAGE_ENCRYPTION_KEY (server-only):
//   - 64 ky tu hex (32 byte), hoac
//   - base64 giai ra dung 32 byte.
// Khong co khoa hop le -> ma hoa/giai ma nem loi ro rang
// (fail-closed, khong bao gio luu plaintext de "tam dung").
// =============================================================

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const FORMAT_PREFIX = "v1";

export function parseEncryptionKey(raw: string | undefined): Buffer | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  // Hex 64 ky tu (openssl rand -hex 32)
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, "hex");
  }
  // Base64 -> 32 byte
  try {
    const buf = Buffer.from(trimmed, "base64");
    if (buf.length === 32) return buf;
  } catch {
    /* roi xuong */
  }
  return null;
}

export function hasValidEncryptionKey(raw: string | undefined): boolean {
  return parseEncryptionKey(raw) !== null;
}

function requireKey(rawKey: string | undefined): Buffer {
  const key = parseEncryptionKey(rawKey);
  if (!key) {
    throw new Error(
      "[storage-crypto] STORAGE_ENCRYPTION_KEY chua hop le (can 32 byte: hex 64 ky tu hoac base64). " +
        "Tao bang: openssl rand -hex 32"
    );
  }
  return key;
}

export function encryptSecret(plaintext: string, rawKey: string | undefined): string {
  const key = requireKey(rawKey);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [
    FORMAT_PREFIX,
    iv.toString("base64"),
    tag.toString("base64"),
    ct.toString("base64"),
  ].join(":");
}

export function decryptSecret(payload: string, rawKey: string | undefined): string {
  const key = requireKey(rawKey);
  const parts = payload.split(":");
  if (parts.length !== 4 || parts[0] !== FORMAT_PREFIX) {
    throw new Error("[storage-crypto] Dinh dang credential da ma hoa khong hop le");
  }
  const [, ivB64, tagB64, ctB64] = parts;
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64"));
  // GCM verify auth tag o final() — sai khoa / bi sua ciphertext deu nem loi.
  return Buffer.concat([
    decipher.update(Buffer.from(ctB64, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

/** Che gia tri hien thi o UI/API: giu 4 ky tu cuoi (nhan dang key), khong lo phan con lai. */
export function maskSecret(value: string | null | undefined): string | null {
  if (!value) return null;
  if (value.length <= 4) return "••••";
  return `••••${value.slice(-4)}`;
}

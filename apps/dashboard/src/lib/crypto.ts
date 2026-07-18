import { createDecipheriv } from "node:crypto";
import type { TranscriptTurn } from "@/lib/sessions";

// Mirrors agent-server/crypto_utils.py: AES-256-GCM, TRANSCRIPT_ENC_KEY env
// (32 bytes base64). Python's AESGCM appends the 16-byte auth tag to the
// ciphertext; Node wants it separately.
const ENC_MARKER = "aesgcm-v1";

type EncryptedPayload = { enc: string; nonce: string; data: string };

function key(): Buffer | null {
  const raw = process.env.TRANSCRIPT_ENC_KEY;
  if (!raw) return null;
  const k = Buffer.from(raw, "base64");
  if (k.length !== 32) throw new Error("TRANSCRIPT_ENC_KEY must decode to 32 bytes");
  return k;
}

export function decryptTranscript(stored: unknown): TranscriptTurn[] {
  if (typeof stored === "string") stored = JSON.parse(stored);
  if (Array.isArray(stored)) return stored as TranscriptTurn[];
  if (
    stored !== null &&
    typeof stored === "object" &&
    (stored as EncryptedPayload).enc === ENC_MARKER
  ) {
    const k = key();
    if (!k) throw new Error("Encrypted transcript found but TRANSCRIPT_ENC_KEY is not set");
    const payload = stored as EncryptedPayload;
    const nonce = Buffer.from(payload.nonce, "base64");
    const blob = Buffer.from(payload.data, "base64");
    const ciphertext = blob.subarray(0, blob.length - 16);
    const tag = blob.subarray(blob.length - 16);
    const decipher = createDecipheriv("aes-256-gcm", k, nonce);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return JSON.parse(plain.toString("utf8"));
  }
  throw new Error("Unrecognized transcript payload shape");
}

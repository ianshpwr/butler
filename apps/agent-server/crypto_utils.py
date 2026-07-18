"""
Transcript encryption at rest. AES-256-GCM with a key shared between
agent-server and dashboard via the TRANSCRIPT_ENC_KEY env var (32 bytes,
base64). The stored shape is {"enc": "aesgcm-v1", "nonce": ..., "data": ...}
so the read path can tell encrypted payloads from legacy plaintext arrays.

If the key is unset, writes fall back to plaintext with a loud warning —
the app must keep working in a fresh dev checkout, but production must set
the key (documented in PRIVACY.md and .env.example).
"""

import base64
import json
import logging
import os

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

logger = logging.getLogger("agent-server.crypto")

ENC_MARKER = "aesgcm-v1"

_warned = False


def _key() -> bytes | None:
    global _warned
    raw = os.environ.get("TRANSCRIPT_ENC_KEY")
    if not raw:
        if not _warned:
            logger.warning(
                "TRANSCRIPT_ENC_KEY is not set — transcripts will be stored in "
                "PLAINTEXT. Set a 32-byte base64 key (openssl rand -base64 32)."
            )
            _warned = True
        return None
    key = base64.b64decode(raw)
    if len(key) != 32:
        raise ValueError("TRANSCRIPT_ENC_KEY must decode to exactly 32 bytes")
    return key


def encrypt_transcript(transcript: list[dict]) -> str:
    """Returns a JSON string to store in the sessions.transcript jsonb column."""
    key = _key()
    if key is None:
        return json.dumps(transcript)
    nonce = os.urandom(12)
    plaintext = json.dumps(transcript).encode()
    ciphertext = AESGCM(key).encrypt(nonce, plaintext, None)  # tag appended
    return json.dumps(
        {
            "enc": ENC_MARKER,
            "nonce": base64.b64encode(nonce).decode(),
            "data": base64.b64encode(ciphertext).decode(),
        }
    )


def decrypt_transcript(stored) -> list[dict]:
    """Accepts the jsonb value (already-parsed list/dict or JSON string).
    Handles both encrypted payloads and legacy plaintext arrays."""
    if isinstance(stored, str):
        stored = json.loads(stored)
    if isinstance(stored, list):
        return stored
    if isinstance(stored, dict) and stored.get("enc") == ENC_MARKER:
        key = _key()
        if key is None:
            raise RuntimeError(
                "Found an encrypted transcript but TRANSCRIPT_ENC_KEY is not set"
            )
        nonce = base64.b64decode(stored["nonce"])
        ciphertext = base64.b64decode(stored["data"])
        plaintext = AESGCM(key).decrypt(nonce, ciphertext, None)
        return json.loads(plaintext)
    raise ValueError(f"Unrecognized transcript payload shape: {type(stored)}")

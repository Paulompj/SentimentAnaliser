"""Pseudônimos estáveis para contas do chat, sem expor IDs de canal."""

from __future__ import annotations

import hmac
import os
from hashlib import sha256

from dotenv import load_dotenv

from analise_sentimentos.paths import PROJECT_ROOT


def pseudonym_key() -> bytes:
    """Lê a chave privada do ambiente ou do .env local não versionado."""
    load_dotenv(PROJECT_ROOT / ".env")
    value = os.getenv("PSEUDONYMIZATION_KEY", "")
    try:
        key = bytes.fromhex(value)
    except ValueError as exc:
        raise ValueError("PSEUDONYMIZATION_KEY deve conter 64 caracteres hexadecimais") from exc
    if len(key) != 32:
        raise ValueError("PSEUDONYMIZATION_KEY deve conter 64 caracteres hexadecimais")
    return key


def author_pseudonym(channel_id: str, key: bytes) -> str:
    """Mesmo canal e mesma chave produzem o mesmo código em qualquer bloco."""
    if not channel_id:
        return ""
    digest = hmac.new(key, b"eleisent-author-v1\0" + channel_id.encode("utf-8"), sha256)
    return "conta_" + digest.hexdigest()[:32]

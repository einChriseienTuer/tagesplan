"""Verschlüsselung für den Tagesplan.

Daten werden mit dem öffentlichen Schlüssel (ECDH P-256) verschlüsselt:
ephemeral ECDH -> HKDF-SHA256 -> AES-256-GCM. Nur die App kann sie mit dem
privaten Schlüssel lesen, der seinerseits mit Chris' Passwort verschlüsselt ist.
"""
import base64, json, os, time
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

INFO = b"tagesplan-v1"
PBKDF2_ITER = 600_000


def b64(b): return base64.b64encode(b).decode()
def unb64(s): return base64.b64decode(s)
def b64url_int(n, length=32):
    return base64.urlsafe_b64encode(n.to_bytes(length, "big")).rstrip(b"=").decode()
def int_b64url(s):
    return int.from_bytes(base64.urlsafe_b64decode(s + "=" * (-len(s) % 4)), "big")


def pub_to_jwk(pub):
    n = pub.public_numbers()
    return {"kty": "EC", "crv": "P-256", "x": b64url_int(n.x), "y": b64url_int(n.y)}


def jwk_to_pub(jwk):
    return ec.EllipticCurvePublicNumbers(int_b64url(jwk["x"]), int_b64url(jwk["y"]), ec.SECP256R1()).public_key()


def make_keyfile(password: str) -> dict:
    priv = ec.generate_private_key(ec.SECP256R1())
    pkcs8 = priv.private_bytes(serialization.Encoding.DER, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
    salt, iv = os.urandom(16), os.urandom(12)
    key = PBKDF2HMAC(hashes.SHA256(), 32, salt, PBKDF2_ITER).derive(password.encode())
    ct = AESGCM(key).encrypt(iv, pkcs8, None)
    return {"v": 1, "publicKey": pub_to_jwk(priv.public_key()),
            "privateKey": {"salt": b64(salt), "iv": b64(iv), "iter": PBKDF2_ITER, "ct": b64(ct)}}


def encrypt_for(pub_jwk: dict, obj) -> dict:
    eph = ec.generate_private_key(ec.SECP256R1())
    shared = eph.exchange(ec.ECDH(), jwk_to_pub(pub_jwk))
    key = HKDF(hashes.SHA256(), 32, salt=b"", info=INFO).derive(shared)
    iv = os.urandom(12)
    ct = AESGCM(key).encrypt(iv, json.dumps(obj, ensure_ascii=False).encode(), None)
    return {"v": 1, "written": int(time.time()), "epk": pub_to_jwk(eph.public_key()), "iv": b64(iv), "ct": b64(ct)}

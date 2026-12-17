# 本文件是公开项目 KevinllBin/qrc-decoder 的纯 Python QRC 解密实现（GPL-3.0），用于解析 QQ 音乐逐词歌词。
# 上游：https://github.com/KevinllBin/qrc-decoder

"""Pure-Python QQ Music QRC lyric decryptor.

A standalone implementation of the QRC encrypted-lyric decryption algorithm used
by QQ Music. Reverse-engineered from the official client's native binary.

No external dependencies — only the Python standard library (``zlib``).

Algorithm
---------
1. Triple-DES in D-E-D (Decrypt-Encrypt-Decrypt) mode with three fixed 8-byte keys.
2. DES with custom IP / FP / P permutations and two single-byte S-box deviations.
3. After D-E-D, trailing 0x00 padding is stripped and the buffer is zlib-inflated
   to recover the UTF-8 lyric text.

The three keys (only the first 8 bytes of each 16-byte literal are used by DES):

    K1 = b"!@#)(NHL"   used for stage 1 (decrypt)
    K2 = b"123ZXC!@"   used for stage 2 (encrypt)
    K3 = b"!@#)(*$%"   used for stage 3 (decrypt)

The two S-box deviations from canonical DES:

    SBOX[1][23] = 15   (canonical 14)   # S2
    SBOX[3][53] = 10   (canonical  1)   # S4

Usage
-----
>>> from qrc_decode import qrc_decrypt
>>> with open("song.qrc.hex") as f:
...     hex_blob = f.read()
>>> lrc_text = qrc_decrypt(hex_blob)
>>> print(lrc_text)

Public API:
    qrc_decrypt(data) -> str          # decrypt and inflate to UTF-8 text
    qrc_decrypt_raw(data) -> bytes    # decrypt only (no inflate)
"""

from __future__ import annotations

import zlib

__all__ = ["qrc_decrypt", "qrc_decrypt_raw", "QrcDecodeError"]
__version__ = "1.0.0"


class QrcDecodeError(Exception):
    """Raised when the input cannot be decrypted or inflated."""


# ----------------------------------------------------------------------
# DES tables (extracted from the QQ Music client's native binary).
# ----------------------------------------------------------------------

# Initial permutation: 64 -> 64
_IP = [
    34, 42, 50, 58,  2, 10, 18, 26,
    36, 44, 52, 60,  4, 12, 20, 28,
    38, 46, 54, 62,  6, 14, 22, 30,
    40, 48, 56, 64,  8, 16, 24, 32,
    33, 41, 49, 57,  1,  9, 17, 25,
    35, 43, 51, 59,  3, 11, 19, 27,
    37, 45, 53, 61,  5, 13, 21, 29,
    39, 47, 55, 63,  7, 15, 23, 31,
]

# Final permutation: 64 -> 64
_FP = [
    37,  5, 45, 13, 53, 21, 61, 29,
    38,  6, 46, 14, 54, 22, 62, 30,
    39,  7, 47, 15, 55, 23, 63, 31,
    40,  8, 48, 16, 56, 24, 64, 32,
    33,  1, 41,  9, 49, 17, 57, 25,
    34,  2, 42, 10, 50, 18, 58, 26,
    35,  3, 43, 11, 51, 19, 59, 27,
    36,  4, 44, 12, 52, 20, 60, 28,
]

# E expansion: 32 -> 48 (identical to standard DES)
_E = [
    32,  1,  2,  3,  4,  5,
     4,  5,  6,  7,  8,  9,
     8,  9, 10, 11, 12, 13,
    12, 13, 14, 15, 16, 17,
    16, 17, 18, 19, 20, 21,
    20, 21, 22, 23, 24, 25,
    24, 25, 26, 27, 28, 29,
    28, 29, 30, 31, 32,  1,
]

# Eight S-boxes. Standard DES with two single-byte deviations.
_SBOX = [
    # S1 (canonical)
    [14,4,13,1,2,15,11,8,3,10,6,12,5,9,0,7,
     0,15,7,4,14,2,13,1,10,6,12,11,9,5,3,8,
     4,1,14,8,13,6,2,11,15,12,9,7,3,10,5,0,
     15,12,8,2,4,9,1,7,5,11,3,14,10,0,6,13],
    # S2 with index 23 set to 15 (canonical 14)
    [15,1,8,14,6,11,3,4,9,7,2,13,12,0,5,10,
     3,13,4,7,15,2,8,15,12,0,1,10,6,9,11,5,
     0,14,7,11,10,4,13,1,5,8,12,6,9,3,2,15,
     13,8,10,1,3,15,4,2,11,6,7,12,0,5,14,9],
    # S3 (canonical)
    [10,0,9,14,6,3,15,5,1,13,12,7,11,4,2,8,
     13,7,0,9,3,4,6,10,2,8,5,14,12,11,15,1,
     13,6,4,9,8,15,3,0,11,1,2,12,5,10,14,7,
     1,10,13,0,6,9,8,7,4,15,14,3,11,5,2,12],
    # S4 with index 53 set to 10 (canonical 1)
    [7,13,14,3,0,6,9,10,1,2,8,5,11,12,4,15,
     13,8,11,5,6,15,0,3,4,7,2,12,1,10,14,9,
     10,6,9,0,12,11,7,13,15,1,3,14,5,2,8,4,
     3,15,0,6,10,10,13,8,9,4,5,11,12,7,2,14],
    # S5 (canonical)
    [2,12,4,1,7,10,11,6,8,5,3,15,13,0,14,9,
     14,11,2,12,4,7,13,1,5,0,15,10,3,9,8,6,
     4,2,1,11,10,13,7,8,15,9,12,5,6,3,0,14,
     11,8,12,7,1,14,2,13,6,15,0,9,10,4,5,3],
    # S6 (canonical)
    [12,1,10,15,9,2,6,8,0,13,3,4,14,7,5,11,
     10,15,4,2,7,12,9,5,6,1,13,14,0,11,3,8,
     9,14,15,5,2,8,12,3,7,0,4,10,1,13,11,6,
     4,3,2,12,9,5,15,10,11,14,1,7,6,0,8,13],
    # S7 (canonical)
    [4,11,2,14,15,0,8,13,3,12,9,7,5,10,6,1,
     13,0,11,7,4,9,1,10,14,3,5,12,2,15,8,6,
     1,4,11,13,12,3,7,14,10,15,6,8,0,5,9,2,
     6,11,13,8,1,4,10,7,9,5,0,15,14,2,3,12],
    # S8 (canonical)
    [13,2,8,4,6,15,11,1,10,9,3,14,5,0,12,7,
     1,15,13,8,10,3,7,4,12,5,6,11,0,14,9,2,
     7,11,4,1,9,12,14,2,0,6,10,13,15,3,5,8,
     2,1,14,7,4,10,8,13,15,12,9,0,3,5,6,11],
]

# Per-block S-box output bit permutation. _OUTPUT_PERMS[b][k] selects which
# standard MSB-first S-box output bit ends up at the b-th block's k-th P slot.
_OUTPUT_PERMS = [
    (0, 1, 2, 3), (2, 0, 3, 1), (3, 1, 0, 2), (3, 2, 1, 0),
    (3, 0, 1, 2), (0, 2, 3, 1), (3, 1, 2, 0), (0, 2, 3, 1),
]

# Per-block P-permutation output bit positions (MSB-first, 0..31).
_BLOCK_P_POS = [
    [8, 16, 22, 30], [1, 12, 17, 27], [5, 15, 23, 29], [0,  9, 19, 25],
    [2,  7, 13, 24], [3, 10, 18, 28], [6, 11, 21, 31], [4, 14, 20, 26],
]

# Pre-computed round subkeys (16 rounds * 6 bytes = 96 bytes per key), extracted
# directly from the binary's key schedule. K1 and K3 are stored in decrypt order
# (round 16 first); K2 is in encrypt order.
_SUBKEYS_K1_DEC = bytes.fromhex(
    "f03a0018caa23082024b5020d0808e1914194984a0408e98532401c28864042d"
    "8504106101691007508a1048496a001f13109032b0412502890462c9a90113dc"
    "008602c12330060664c140a1e2004054568b205000b640144c1120182600682c"
)
_SUBKEYS_K2_ENC = bytes.fromhex(
    "30a04440a0c9c03c5464a45944e6402b944a42d5220cd422e881430c4c6421c2"
    "0bc8c8d021119281c6193408d19b160008595019123604694d1548a403650100"
    "28d5490da1a3a095d1a0892306831186821e00077018864640c4003e2044a8c2"
)
_SUBKEYS_K3_DEC = bytes.fromhex(
    "d02c0400ca8210a40443422050288c981011190c80000e88132089c2c0240d09"
    "890810410b41110544880641494a8016075110721040244251046209a01152c8"
    "008220d222320404e0824200e201c094268b00c040a620140415400c26102808"
)


# ----------------------------------------------------------------------
# Core DES primitives
# ----------------------------------------------------------------------

def _bytes_to_bits(b: bytes) -> list[int]:
    return [(byte >> (7 - i)) & 1 for byte in b for i in range(8)]


def _bits_to_bytes(bits: list[int]) -> bytes:
    out = bytearray()
    for i in range(0, len(bits), 8):
        v = 0
        for j in range(8):
            v = (v << 1) | bits[i + j]
        out.append(v)
    return bytes(out)


def _permute(bits: list[int], table: list[int]) -> list[int]:
    return [bits[i - 1] for i in table]


def _feistel(R_bits: list[int], K_bits: list[int]) -> list[int]:
    """F(R, K): 32-bit + 48-bit -> 32-bit."""
    x = [R_bits[_E[i] - 1] ^ K_bits[i] for i in range(48)]
    out = [0] * 32
    for b in range(8):
        c = x[b * 6:b * 6 + 6]
        row = (c[0] << 1) | c[5]
        col = (c[1] << 3) | (c[2] << 2) | (c[3] << 1) | c[4]
        v = _SBOX[b][row * 16 + col]
        op = _OUTPUT_PERMS[b]
        positions = _BLOCK_P_POS[b]
        for k in range(4):
            out[positions[k]] = (v >> (3 - op[k])) & 1
    return out


def _des_block(block8: bytes, subkeys: bytes) -> bytes:
    bits = _permute(_bytes_to_bits(block8), _IP)
    L, R = bits[:32], bits[32:]
    for i in range(16):
        K_bits = _bytes_to_bits(subkeys[i * 6:i * 6 + 6])[:48]
        L, R = R, [a ^ b for a, b in zip(L, _feistel(R, K_bits))]
    return _bits_to_bytes(_permute(R + L, _FP))


def _des_run(data: bytes, subkeys: bytes) -> bytes:
    if len(data) % 8:
        raise QrcDecodeError(
            f"ciphertext length {len(data)} is not a multiple of 8"
        )
    out = bytearray()
    for i in range(0, len(data), 8):
        out += _des_block(data[i:i + 8], subkeys)
    return bytes(out)


# ----------------------------------------------------------------------
# Public API
# ----------------------------------------------------------------------

def qrc_decrypt_raw(data) -> bytes:
    """Triple-DES decrypt only. Returns the inflated input (still zlib-compressed).

    Parameters
    ----------
    data : bytes | str
        Encrypted blob. ``str`` input is treated as a hex string.
    """
    if isinstance(data, str):
        data = bytes.fromhex(data.strip())
    elif not isinstance(data, (bytes, bytearray)):
        raise TypeError("data must be bytes or hex string")
    data = _des_run(bytes(data), _SUBKEYS_K1_DEC)
    data = _des_run(data, _SUBKEYS_K2_ENC)
    data = _des_run(data, _SUBKEYS_K3_DEC)
    return data.rstrip(b"\x00")


def qrc_decrypt(data) -> str:
    """Decrypt a QQ Music QRC blob and inflate to UTF-8 lyric text.

    Parameters
    ----------
    data : bytes | str
        Encrypted blob. ``str`` input is treated as a hex string.

    Returns
    -------
    str
        The decoded lyric content. For ``lyric`` and ``roma`` tracks this is a
        QRC XML document; for ``trans`` tracks this is a plain LRC document.

    Raises
    ------
    QrcDecodeError
        If the ciphertext is malformed or the inflated payload is invalid.
    """
    raw = qrc_decrypt_raw(data)
    try:
        plain = zlib.decompress(raw)
    except zlib.error as e:
        raise QrcDecodeError(f"zlib inflate failed: {e}") from e
    try:
        return plain.decode("utf-8")
    except UnicodeDecodeError as e:
        raise QrcDecodeError(f"payload is not valid UTF-8: {e}") from e

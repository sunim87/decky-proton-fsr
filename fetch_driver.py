"""Fetch AMD's pinned driver section and write the DLL to a staging file on stdout.

Run with the system Python to use its TLS certificates and LZMA support.
The caller must discard the staging file on any nonzero exit.
"""

import hashlib
import http.client
import lzma
import re
import sys


HOST = "drivers.amd.com"
PATH = "/drivers/whql-amd-software-adrenalin-edition-26.10.1-win11-c.exe"
# AMD 26.10.1 block and file offsets from
# https://github.com/Rayekkk/FSR4Injector/blob/2444e0643c51c973d404affea01d4730a2469839/fsr4_dll.py
FIRST, LAST = 857273233, 902116240
BLOCK_HASH = "820aeb5ad7e077e5a380551d9e604d0cae413c08c3576fa9002dfedf33b84be7"
FILTERS = [
    {"id": lzma.FILTER_X86, "start_offset": 1610612736},
    {"id": lzma.FILTER_LZMA2, "dict_size": 16777216},
]
OFFSET, SIZE = 124861144, 85684104
DLL_HASH = "c33a287f3048bf02311cae430b6a977500b94ca7b315cd7bff751e6b03e483e3"
CHUNK = 256 * 1024


def download():
    """Accept only the requested byte range over TLS, with no redirects."""
    size = LAST - FIRST + 1
    connection = http.client.HTTPSConnection(HOST, timeout=20)
    try:
        connection.request("GET", PATH, headers={
            "User-Agent": "Decky-Proton-FSR",
            "Referer": "https://www.amd.com/",
            "Range": f"bytes={FIRST}-{LAST}",
            "Accept-Encoding": "identity",
        })
        with connection.getresponse() as response:
            if response.status == 416:
                raise ValueError("Pinned driver range unavailable")
            if response.status != 206:
                raise OSError("AMD did not return a partial download")
            match = re.fullmatch(rf"bytes {FIRST}-{LAST}/([0-9]+)", response.getheader("Content-Range", ""),
                                 re.ASCII | re.IGNORECASE)
            if not match or int(match[1]) <= LAST:
                raise ValueError("Unexpected byte range")
            length = response.getheader("Content-Length")
            if length is not None and length != str(size):
                raise ValueError("Unexpected block length")
            block = bytearray()
            while len(block) <= size:
                part = response.read(min(CHUNK, size + 1 - len(block)))
                if not part:
                    break
                block.extend(part)
            if len(block) != size:
                raise ValueError("Invalid block size")
            return block
    finally:
        connection.close()


def extract(block, output):
    if len(block) != LAST - FIRST + 1 or hashlib.sha256(block).hexdigest() != BLOCK_HASH:
        raise ValueError("Unrecognized driver block")
    decoder = lzma.LZMADecompressor(lzma.FORMAT_RAW, filters=FILTERS)
    source = memoryview(block)
    digest = hashlib.sha256()
    offset = 0
    # This range is part of a larger stream. Stop at the DLL boundary, not EOF.
    while offset < OFFSET + SIZE:
        data = b""
        if decoder.eof or (decoder.needs_input and not source):
            raise ValueError("Truncated DLL")
        if decoder.needs_input:
            data, source = source[:CHUNK], source[CHUNK:]
        chunk = decoder.decompress(data, max_length=min(CHUNK, OFFSET + SIZE - offset))
        if offset + len(chunk) > OFFSET:
            payload = chunk[max(0, OFFSET - offset):]
            digest.update(payload)
            if output.write(payload) != len(payload):
                raise OSError("Incomplete write")
        offset += len(chunk)
    if digest.hexdigest() != DLL_HASH:
        raise ValueError("DLL verification failed")
    output.flush()


def main(output):
    try:
        block = download()
    except (OSError, http.client.HTTPException):
        return 2
    except ValueError:
        return 3
    try:
        extract(block, output)
    except (ValueError, lzma.LZMAError):
        return 3
    except OSError:
        return 4
    return 0


if __name__ == "__main__":
    # Unbuffered writes report disk errors before the process exits.
    with open(sys.stdout.fileno(), "wb", buffering=0, closefd=False) as stream:
        sys.exit(main(stream))

"""Exchange the host-only unlock password for a short-lived provisioner token."""

import base64
import binascii
import http.client
import json
import os
from pathlib import Path
import re
import stat
import sys
import tempfile
import time


CREDENTIALS = Path(__file__).resolve().parent / "credentials"
NODE_UID = NODE_GID = 1000
TOKEN_DAYS = 2


def request_token(password):
    # A fixed socket destination avoids redirects, proxy variables and DNS.
    conn = http.client.HTTPConnection("127.0.0.1", 18081, timeout=12)
    try:
        body = json.dumps({
            "unlockPassword": password, "permission": "full", "tokenExpiryDays": TOKEN_DAYS,
        })
        conn.request("POST", "/api/unlock", body, {"Content-Type": "application/json"})
        response = conn.getresponse()
        if response.status != 200:
            raise ValueError(f"Hub unlock returned HTTP {response.status}")
        raw = response.read(8193)
    finally:
        conn.close()

    if len(raw) > 8192:
        raise ValueError("oversize Hub response")
    token = json.loads(raw)["token"]
    if not isinstance(token, str) or not re.fullmatch(r"[\w-]+\.[\w-]+\.[\w-]+", token, re.ASCII):
        raise ValueError("invalid Hub token format")
    payload = token.split(".")[1]
    claims = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
    expected_expiry = time.time() + TOKEN_DAYS * 86400
    if claims["permission"] != "full" or type(claims["exp"]) is not int or abs(claims["exp"] - expected_expiry) > 300:
        raise ValueError("unexpected Hub token permission or lifetime")
    return token


def renew():
    directory = CREDENTIALS.lstat()
    if (not stat.S_ISDIR(directory.st_mode) or stat.S_IMODE(directory.st_mode) != 0o700
            or (directory.st_uid, directory.st_gid) != (NODE_UID, NODE_GID)):
        raise ValueError("credentials directory must be owned by 1000:1000 with mode 0700")
    password = os.environ.pop("AUTO_UNLOCK_PASSWORD", "")
    if not password:
        raise ValueError("AUTO_UNLOCK_PASSWORD is required")
    token = request_token(password)
    with tempfile.NamedTemporaryFile(dir=CREDENTIALS, delete=False) as out:
        temporary = Path(out.name)
        try:
            out.write((token + "\n").encode("ascii"))
            out.flush()
            os.fchmod(out.fileno(), 0o400)
            os.fchown(out.fileno(), NODE_UID, NODE_GID)
            os.fsync(out.fileno())
            os.replace(temporary, CREDENTIALS / "hub.jwt")
            directory_fd = os.open(CREDENTIALS, os.O_RDONLY | os.O_DIRECTORY)
            try:
                os.fsync(directory_fd)
            finally:
                os.close(directory_fd)
        finally:
            temporary.unlink(missing_ok=True)


if __name__ == "__main__":
    try:
        renew()
    except (OSError, http.client.HTTPException, ValueError, KeyError, TypeError, binascii.Error) as error:
        # Upstream response bodies, passwords and tokens must stay out of the journal.
        print(f"Alby token renewal failed ({type(error).__name__}). Check Hub status, host credentials and directory permissions.", file=sys.stderr)
        sys.exit(1)

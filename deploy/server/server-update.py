#!/usr/bin/env python3
"""Keeps nostr.buzz's services on the newest tested commit. Run every minute by nostr-buzz-server.timer.

The Release workflow publishes each website build, once the tests pass, as one commit on the
`site` branch with "Source: <commit>" in its message, and site-update.py fetches that branch.
This reads the source commit from it, fetches that commit from GitHub (public, no token) and
updates each part whose files differ from what runs here:

  scripts       copied to bin/; bootstrap.sh runs again when it changed
  compose       checked, then installed; services follow
  images        built beside the running one, swapped in, and kept only once healthy;
                otherwise the previous image and files come back
  relay, media  the same, for the commit in their `source` file: the image their repository
                publishes for it, or else built from that commit; restarted when their config changes
  LiveKit, TURN, status, picture cache   restarted with the new config, and put back if unhealthy
  models        the speech models for live captions, as deploy/models/models.json lists them:
                downloaded, checked against their SHA-256, served at nostr.buzz/models/
  Caddyfile     validated, then reloaded without dropping connections

A part that fails keeps its previous version and the others still update. The result goes to
/srv/nostr-buzz/site/deploy.json (https://push.nostr.buzz/deploy.json), which the Release
workflow checks; details are in `journalctl -u nostr-buzz-server`. Each commit is tried once:
after a failure, the next commit or --force tries again.

Usage: server-update.py [--dry-run] [--force] [--commit SHA]
  --dry-run  show what would change, change nothing
  --force    install the commit again even if it was the last one tried
  --commit   install this commit (full id) instead of the newest tested one
"""
import argparse, datetime, fcntl, fnmatch, glob, hashlib, json, os, re, shutil, socket, struct, subprocess, sys, tempfile, time, traceback
import urllib.error, urllib.request

# The environment overrides are for trying the updater on a copy, away from the live server.
REPO = os.environ.get("SERVER_REPO", "https://github.com/nostr-buzz/nostr-buzz.git")
ROOT = os.environ.get("SERVER_ROOT", "/opt/nostr-buzz")
GIT_DIR = f"{ROOT}/data/server.git"
SITE_GIT = f"{ROOT}/data/site.git"
STATUS = os.environ.get("SERVER_STATUS", "/srv/nostr-buzz/site/deploy.json")
MODELS = os.environ.get("SERVER_MODELS", "/srv/nostr-buzz/site/models")  # served by Caddy at nostr.buzz/models/
LOCK = f"{ROOT}/data/.deploy.lock"  # backup.sh waits on it too
RESTARTED = "NOSTR_BUZZ_UPDATER_RESTARTED"  # parts the previous version already updated
EXPORT = ["deploy", "push-server", "wallet-host", "scripts/build-spark-host.mjs", "src/lib/wallet",
          "package.json", "package-lock.json"]
SERVICES = ["edge", "push", "wallet-host", "broker", "sfu", "meeting-sfu", "turn", "relay", "media", "status",
            "imgproxy", "imgcache", "live"]

# Each part: the files it owns (globs under `src` in the repo, `dest` on the server) and how it updates.
# Order matters: scripts and compose first, Caddy last so new routes find their services running.
PARTS = [
    dict(name="scripts", kind="scripts", src="deploy/server", dest="bin",
         files=["bootstrap.sh", "backup.sh", "backup-serve.sh", "site-update.py", "server-update.py"]),
    dict(name="compose", kind="compose", src="deploy/server", dest=".", files=["compose.yaml"]),
    dict(name="edge", kind="image", src="deploy/server/edge", dest="edge", files=["Dockerfile"],
         image="nostr-buzz-edge", service="edge"),
    dict(name="push", kind="image", src="push-server", dest="push",
         files=["Dockerfile", "package.json", "package-lock.json", "*.js"],
         image="nostr-buzz-push", service="push"),
    dict(name="broker", kind="image", src="deploy/calls", dest="calls",
         files=["Dockerfile", ".dockerignore", "package.json", "package-lock.json", "*.ts"],
         image="nostr-buzz-calls-broker", service="broker"),
    dict(name="wallet-host", kind="image", src=".", dest="wallet-host/source", dockerfile="wallet-host/Dockerfile",
         files=["package.json", "package-lock.json", "scripts/build-spark-host.mjs", "src/lib/wallet/*.ts",
                "wallet-host/*.mjs", "wallet-host/Dockerfile", "wallet-host/Dockerfile.dockerignore"],
         exclude=["*.test.ts"], image="nostr-buzz-wallet-host", service="wallet-host"),
    dict(name="relay", kind="external", src="deploy/relay", dest="relay",
         files=["source", "nostr-buzz-relay.toml", "policy.json"], image="nostr-buzz-relay", service="relay"),
    dict(name="media", kind="external", src="deploy/media", dest="media",
         files=["source", "config.yml"], image="nostr-buzz-media", service="media"),
    dict(name="sfu", kind="config", src="deploy/calls", dest="calls", files=["livekit.yaml"], service="sfu"),
    dict(name="meeting-sfu", kind="config", src="deploy/calls", dest="calls", files=["meetings-livekit.yaml"],
         service="meeting-sfu"),
    dict(name="turn", kind="config", src="deploy/server", dest="secrets", files=["turnserver.conf"], service="turn"),
    dict(name="status", kind="config", src="deploy/status", dest="status", files=["config.yaml"], service="status"),
    dict(name="imgcache", kind="config", src="deploy/imgcache", dest="imgcache", files=["nginx.conf"],
         service="imgcache"),
    dict(name="models", kind="models", src="deploy/models", dest="models", files=["models.json"]),
    dict(name="caddy", kind="caddy", src="deploy/server", dest=".", files=["Caddyfile"]),
]


class DeployError(Exception):
    pass


class Restart(Exception):
    """server-update.py itself changed: the new version finishes the job."""
    updated = ()


def log(message):
    print(message, flush=True)


def run(*cmd, stdin=None, check=True, timeout=1800):
    """Runs a command in ROOT. Its output goes to the journal only when it fails."""
    result = subprocess.run(cmd, cwd=ROOT, text=True, input=stdin, timeout=timeout,
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    if check and result.returncode != 0:
        log(result.stdout.rstrip()[-4000:])
        raise DeployError(f"`{' '.join(cmd[:6])}` exited with {result.returncode}")
    return result


def compose(*args, **kwargs):
    return run("docker", "compose", *args, **kwargs)


def git(*args):
    return run("git", "--git-dir", GIT_DIR, *args, timeout=600).stdout


def read(path):
    with open(path, "rb") as f:
        return f.read()


# Files

def pick(base, part):
    """The part's files under base: {path relative to base: absolute path}."""
    found = {}
    for pattern in part["files"]:
        for path in glob.glob(os.path.join(glob.escape(base), pattern)):
            if os.path.isfile(path) and not any(fnmatch.fnmatch(os.path.basename(path), x) for x in part.get("exclude", [])):
                found[os.path.relpath(path, base)] = path
    return found


def turn_config(template):
    """The repository's turnserver.conf with the secret line kept on the server."""
    live = read(f"{ROOT}/secrets/turnserver.conf").decode()
    secret = [line for line in live.splitlines() if line.startswith("static-auth-secret=")]
    text = template.decode()
    if len(secret) != 1 or re.search(r"^\s*static-auth-secret", text, re.M) or not re.search(r"^use-auth-secret\s*$", text, re.M):
        raise DeployError("turn: the template must turn on use-auth-secret and carry no secret")
    return (text.rstrip("\n") + "\n" + secret[0] + "\n").encode()


def wanted(part, export):
    files = {rel: read(path) for rel, path in pick(os.path.join(export, part["src"]), part).items()}
    if part["name"] == "turn":
        files = {rel: turn_config(data) for rel, data in files.items()}
    return files


def current(part):
    return {rel: read(path) for rel, path in pick(os.path.join(ROOT, part["dest"]), part).items()}


def write_files(part, files, old):
    """Writes in place, so bind-mounted files keep their inode, owner and mode; removes dropped files."""
    dest = os.path.join(ROOT, part["dest"])
    for rel, data in files.items():
        path = os.path.join(dest, rel)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "wb") as f:
            f.write(data)
    for rel in set(old) - set(files):
        os.remove(os.path.join(dest, rel))


# Health

def http_ok(*args):
    return subprocess.run(["curl", "-sf", "-o", "/dev/null", "--max-time", "5", *args]).returncode == 0


def http_status(url):
    return subprocess.run(["curl", "-s", "-o", "/dev/null", "-w", "%{http_code}", "--max-time", "5", url],
                          text=True, stdout=subprocess.PIPE).stdout


def stun_ok(port=3478):
    """A STUN binding request to coturn, which answers it without credentials."""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.settimeout(2)
    tid = os.urandom(12)
    try:
        s.sendto(struct.pack("!HHI", 0x0001, 0, 0x2112A442) + tid, ("127.0.0.1", port))
        data = s.recv(1024)
        return data[:2] == b"\x01\x01" and data[8:20] == tid
    except OSError:
        return False
    finally:
        s.close()


# For services without a Docker health check.
PROBES = {
    "edge": lambda: http_ok("--resolve", "nostr.buzz:443:127.0.0.1", "https://nostr.buzz/version.json"),
    "wallet-host": lambda: http_ok("http://127.0.0.1:8788/wallet-host/health"),
    "sfu": lambda: http_ok("http://127.0.0.1:7880/"),
    "meeting-sfu": lambda: http_ok("http://127.0.0.1:7890/"),
    "turn": stun_ok,
    "status": lambda: http_ok("http://127.0.0.1:8791/health"),
    # No stream has this name. Any answer to that means it is running.
    "live": lambda: http_status("http://127.0.0.1:8793/up/index.m3u8") in ("302", "404"),
    # Through the cache to imgproxy, so it checks both.
    "imgcache": lambda: http_ok("http://127.0.0.1:8792/health"),
}


def containers(service):
    out = subprocess.run(["docker", "compose", "ps", "-aq", service], cwd=ROOT, text=True,
                         stdout=subprocess.PIPE, stderr=subprocess.DEVNULL).stdout
    return [cid for cid in out.split() if re.fullmatch(r"[0-9a-f]{12,64}", cid)]


def inspect(cid):
    """A container's details as JSON (Docker's templates fail on fields a container lacks), or None."""
    out = subprocess.run(["docker", "container", "inspect", cid], text=True,
                         stdout=subprocess.PIPE, stderr=subprocess.DEVNULL).stdout
    try:
        return json.loads(out)[0]
    except (ValueError, IndexError, TypeError):
        return None


def restart_counts(services):
    """{container id: restarts so far}, to tell a new crash from an old one."""
    counts = {}
    for service in services:
        for info in filter(None, map(inspect, containers(service))):
            counts[info["Id"]] = info.get("RestartCount", 0)
    return counts


def state(service, before):
    """'up', 'starting', or 'down' once it has crashed or been found unhealthy."""
    cids = containers(service)
    info = inspect(cids[0]) if cids else None
    if not info:
        return "starting"
    status = info.get("State", {}).get("Status")
    health = (info.get("State", {}).get("Health") or {}).get("Status")
    if status in ("exited", "dead", "restarting") or info.get("RestartCount", 0) > before.get(info["Id"], 0) \
            or health == "unhealthy":
        return "down"
    if status != "running":
        return "starting"
    if health:
        return "up" if health == "healthy" else "starting"
    return "up" if PROBES[service]() else "starting"


def started(start, services, wait=180):
    """Runs start(), then True once every service is up and still up a few seconds later.
    False at the first crash, failed health check, or after `wait` seconds."""
    before = restart_counts(services)
    try:
        start()
    except (DeployError, subprocess.SubprocessError):
        return False
    deadline = time.time() + wait
    while time.time() < deadline:
        states = [state(s, before) for s in services]
        if "down" in states:
            return False
        if all(s == "up" for s in states):
            time.sleep(8)
            states = [state(s, before) for s in services]
            if all(s == "up" for s in states):
                return True
            if "down" in states:
                return False
        time.sleep(3)
    return False


# Parts

def image_id(ref):
    out = run("docker", "image", "inspect", "-f", "{{.Id}}", ref, check=False).stdout.strip()
    return out if out.startswith("sha256:") else None


def apply_image(part, files, old, export):
    name, service = part["name"], part["service"]
    live, candidate, previous = (f"{part['image']}:{tag}" for tag in ("local", "candidate", "previous"))
    context = os.path.join(export, part["src"])
    log(f"{name}: building")
    run("docker", "build", "--pull", "-q", "-t", candidate,
        "-f", os.path.join(context, part.get("dockerfile", "Dockerfile")), context, timeout=3600)
    before = image_id(live)
    if image_id(candidate) == before:
        write_files(part, files, old)
        log(f"{name}: same image, no restart needed")
        return
    if before:
        run("docker", "tag", live, previous)
    run("docker", "tag", candidate, live)
    write_files(part, files, old)
    if started(lambda: compose("up", "-d", "--no-build", "--force-recreate", service), [service]):
        log(f"{name}: live")
        return
    log(f"{name}: not healthy, putting the previous version back")
    if before:
        run("docker", "tag", previous, live)
    write_files(part, old, files)
    compose("up", "-d", "--no-build", "--force-recreate", service, check=False)
    raise DeployError(f"{name}: the new version was not healthy; the previous one runs again")


SOURCE = re.compile(r"(https://github\.com/[\w.-]+/[\w.-]+\.git) ([0-9a-f]{40})")


def source_of(part, files):
    """(repository, commit) from the part's `source` file: one line, besides # comments."""
    lines = [line.strip() for line in files["source"].decode().splitlines()
             if line.strip() and not line.lstrip().startswith("#")]
    match = SOURCE.fullmatch(lines[0]) if len(lines) == 1 else None
    if not match:
        raise DeployError(f"{part['name']}: source must be one line: https://github.com/<owner>/<repo>.git <commit>")
    return match.groups()


def fetch_source(part, url, sha, folder):
    """Unpacks the commit into folder, fetched like this repository: public, no token."""
    git_dir = f"{ROOT}/data/sources/{part['name']}.git"
    if not os.path.exists(os.path.join(git_dir, "HEAD")):
        os.makedirs(git_dir, exist_ok=True)
        run("git", "init", "-q", "--bare", git_dir)
    run("git", "--git-dir", git_dir, "fetch", "-q", "--depth", "1", url, sha, timeout=600)
    unpack(git_dir, sha, folder)


def relay_policy(text):
    """Who may write to the relay, and how much (relay/policy.json), set through its admin API with
    a one-minute token made with the bootstrap key (README.md, "Relay and media")."""
    policy = json.loads(text)
    with open(f"{ROOT}/secrets/relay-admin.key") as f:
        bootstrap = f.read().strip()

    def call(method, path, token, body):
        request = urllib.request.Request(f"http://127.0.0.1:13131/api/v1/admin{path}", method=method,
                                         data=json.dumps(body).encode(),
                                         headers={"Authorization": f"Bearer {token}",
                                                  "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(request, timeout=10) as response:
                data = response.read()
            return json.loads(data) if data else None
        except urllib.error.HTTPError as e:
            raise DeployError(f"relay: {method} {path} answered {e.code}") from None
        except (OSError, ValueError) as e:
            raise DeployError(f"relay: {method} {path} failed: {e}") from None

    made = call("POST", "/api-tokens", bootstrap,
                {"label": "server-update.py", "scopes": ["settings:write"], "ttl_seconds": 60})
    if not isinstance(made, dict) or not isinstance(made.get("token"), str):
        raise DeployError("relay: no token in the admin API's answer")
    call("PUT", "/settings", made["token"], policy["settings"])
    call("PUT", "/rate-limits", made["token"], policy["rate_limits"])


def apply_external(part, files, old, export):
    """A service built from another repository at the commit in its `source` file, run with our
    config files: rebuilt when the commit changes, restarted on any change, kept only once it works."""
    name, service = part["name"], part["service"]
    live, candidate, previous = (f"{part['image']}:{tag}" for tag in ("local", "candidate", "previous"))
    before = image_id(live)
    swapped = False
    if files["source"] != old.get("source") or not before:
        url, sha = source_of(part, files)
        # The repository's CI publishes an image per commit (.github/workflows/image.yml there):
        # pulling it takes seconds, building the relay here takes minutes.
        published = f"ghcr.io/{url.removeprefix('https://github.com/').removesuffix('.git').lower()}:{sha}"
        if run("docker", "pull", "-q", published, check=False, timeout=900).returncode == 0:
            run("docker", "tag", published, candidate)
            run("docker", "image", "rm", published, check=False)  # the image stays, as candidate
            log(f"{name}: pulled {published}")
        else:
            with tempfile.TemporaryDirectory(prefix=".export-", dir=f"{ROOT}/data") as context:
                fetch_source(part, url, sha, context)
                log(f"{name}: no published image, building {sha[:12]}")
                run("docker", "build", "--pull", "-q", "-t", candidate, context, timeout=3600)
        if image_id(candidate) != before:
            if before:
                run("docker", "tag", live, previous)
            run("docker", "tag", candidate, live)
            swapped = True
    write_files(part, files, old)
    if started(lambda: compose("up", "-d", "--no-build", "--force-recreate", service), [service]):
        try:
            if name == "relay":
                relay_policy(files["policy.json"])
            log(f"{name}: live")
            return
        except (DeployError, OSError, ValueError, KeyError) as e:
            log(f"{name}: {e}")
    log(f"{name}: not working, putting the previous version back")
    if swapped and before:
        run("docker", "tag", previous, live)
    write_files(part, old, files)
    if old:
        compose("up", "-d", "--no-build", "--force-recreate", service, check=False)
    else:
        compose("rm", "-sf", service, check=False)
    raise DeployError(f"{name}: the new version did not work; the previous one runs again")


def apply_config(part, files, old, export):
    name, service = part["name"], part["service"]
    write_files(part, files, old)
    if started(lambda: compose("up", "-d", "--no-build", "--force-recreate", service), [service]):
        log(f"{name}: restarted with the new config")
        return
    write_files(part, old, files)
    compose("up", "-d", "--no-build", "--force-recreate", service, check=False)
    raise DeployError(f"{name}: not healthy with the new config; the previous one runs again")


def apply_caddy(part, files, old, export):
    reload = ("exec", "-T", "edge", "caddy", "reload", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile")
    compose("exec", "-T", "edge", "caddy", "validate", "--config", "/dev/stdin", "--adapter", "caddyfile",
            stdin=files["Caddyfile"].decode())
    write_files(part, files, old)
    try:
        compose(*reload)
        if not PROBES["edge"]():
            raise DeployError("caddy: the site stopped answering after the reload")
    except DeployError:
        write_files(part, old, files)
        compose(*reload, check=False)
        raise
    log("caddy: reloaded")


def apply_compose(part, files, old, export):
    with tempfile.NamedTemporaryFile(dir=ROOT, prefix=".compose-", suffix=".yaml") as tmp:
        tmp.write(files["compose.yaml"])
        tmp.flush()
        compose("-f", tmp.name, "config", "-q")
    write_files(part, files, old)
    log("compose: installed")


def apply_scripts(part, files, old, export):
    write_files(part, files, old)
    for name in files:
        os.chmod(os.path.join(ROOT, part["dest"], name), 0o755)
    if files.get("bootstrap.sh") != old.get("bootstrap.sh"):
        log("scripts: bootstrap.sh changed, running it")
        try:
            run("bash", os.path.join(ROOT, part["dest"], "bootstrap.sh"))
        except DeployError:
            write_files(part, old, files)  # so --force runs it again
            raise
    log("scripts: installed")
    if files.get("server-update.py") != old.get("server-update.py") and not os.environ.get(RESTARTED):
        raise Restart()


def sha256_of(path):
    digest = hashlib.sha256()
    with open(path, "rb") as f:
        while chunk := f.read(1 << 20):
            digest.update(chunk)
    return digest.hexdigest()


def download(url, path, size, sha256):
    """Fetches url to path, kept only if it has exactly the size and SHA-256 the manifest gives."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    partial = path + ".part"
    for attempt in range(3):
        digest, got = hashlib.sha256(), 0
        try:
            request = urllib.request.Request(url, headers={"User-Agent": "nostr-buzz-server"})
            with urllib.request.urlopen(request, timeout=60) as response, open(partial, "wb") as f:
                while chunk := response.read(1 << 20):
                    got += len(chunk)
                    if got > size:
                        break
                    digest.update(chunk)
                    f.write(chunk)
        except (OSError, urllib.error.URLError) as e:
            if attempt == 2:
                raise DeployError(f"models: could not download {url}: {e}")
            time.sleep(5)
            continue
        if got == size and digest.hexdigest() == sha256:
            os.chmod(partial, 0o644)
            os.replace(partial, path)
            return
        os.remove(partial)
        raise DeployError(f"models: {url} is not the file models.json describes")


def apply_models(part, files, old, export):
    """Downloads what the manifest lists into MODELS, keeps files already there and right,
    and removes the rest once everything listed is in place."""
    try:
        listed = json.loads(files["models.json"])["files"]
        entries = {e["path"]: (e["url"], int(e["size"]), e["sha256"].lower()) for e in listed}
    except (ValueError, KeyError, TypeError, AttributeError) as e:
        raise DeployError(f"models: models.json is not valid: {e}")
    for rel, (url, size, sha256) in entries.items():
        if not re.fullmatch(r"[\w.-]+(/[\w.-]+)*", rel) or {".", ".."} & set(rel.split("/")) or not url.startswith("https://") \
                or not re.fullmatch(r"[0-9a-f]{64}", sha256):
            raise DeployError(f"models: bad entry {rel!r}")
    fetched = 0
    for rel, (url, size, sha256) in entries.items():
        path = os.path.join(MODELS, rel)
        if os.path.isfile(path) and os.path.getsize(path) == size and sha256_of(path) == sha256:
            continue
        download(url, path, size, sha256)
        fetched += 1
    os.makedirs(MODELS, exist_ok=True)
    os.chmod(MODELS, 0o755)
    for folder, _, names in os.walk(MODELS, topdown=False):
        for name in names:
            if os.path.relpath(os.path.join(folder, name), MODELS) not in entries:
                os.remove(os.path.join(folder, name))
        if folder != MODELS and not os.listdir(folder):
            os.rmdir(folder)
        elif folder != MODELS:
            os.chmod(folder, 0o755)
    write_files(part, files, old)
    log(f"models: {len(entries)} files in place, {fetched} downloaded")


APPLY = {"image": apply_image, "external": apply_external, "config": apply_config, "caddy": apply_caddy,
         "compose": apply_compose, "scripts": apply_scripts, "models": apply_models}


# Deploy

def fetch(sha):
    if not os.path.exists(os.path.join(GIT_DIR, "HEAD")):
        os.makedirs(GIT_DIR, exist_ok=True)
        run("git", "init", "-q", "--bare", GIT_DIR)
    git("fetch", "-q", "--depth", "1", REPO, sha)
    git("update-ref", "refs/heads/deployed", sha)


def unpack(git_dir, sha, folder, *paths):
    archive = subprocess.Popen(["git", "--git-dir", git_dir, "archive", "--format=tar", sha, *paths],
                               stdout=subprocess.PIPE)
    untar = subprocess.run(["tar", "-x", "-C", folder, "--no-same-owner"], stdin=archive.stdout)
    archive.stdout.close()
    if archive.wait() != 0 or untar.returncode != 0:
        raise DeployError(f"could not unpack {sha[:12]}")


def export_to(sha, folder):
    unpack(GIT_DIR, sha, folder, *EXPORT)


def plan_for(export):
    plan = []
    for part in PARTS:
        files = wanted(part, export)
        if not files:
            raise DeployError(f"{part['name']}: the commit has none of its files")
        old = current(part)
        if files != old:
            changed = sorted(k for k in set(files) | set(old) if files.get(k) != old.get(k))
            plan.append((part, files, old, changed))
    return plan


def deploy(sha, dry_run):
    """Returns (updated, failed) part names. Raises before changing anything if the commit can't be read."""
    fetch(sha)
    with tempfile.TemporaryDirectory(prefix=".export-", dir=f"{ROOT}/data") as export:
        export_to(sha, export)
        plan = plan_for(export)
        for part, _, _, changed in plan:
            log(f"{part['name']}: {', '.join(changed)}")
        if not plan:
            log("everything already matches this commit")
        if dry_run:
            return [p["name"] for p, _, _, _ in plan], []

        updated = [p for p in os.environ.get(RESTARTED, "").split(",") if p]
        failed = []
        for part, files, old, _ in plan:
            try:
                APPLY[part["kind"]](part, files, old, export)
                updated.append(part["name"])
            except Restart as restart:
                restart.updated = updated + [part["name"]]
                raise
            except Exception as e:  # noqa: BLE001 - a failed part must never stop the report
                if not isinstance(e, (DeployError, OSError, subprocess.SubprocessError)):
                    log(traceback.format_exc())
                log(f"{part['name']}: FAILED: {e}")
                failed.append(part["name"])
                if part["kind"] in ("scripts", "compose"):
                    break  # what follows may depend on them

        # Services whose settings changed and that no part above recreated.
        if "compose" in updated and not started(lambda: compose("up", "-d", timeout=3600), SERVICES):
            log("compose: FAILED: not every service is healthy with it; putting the previous one back")
            part, files, old, _ = next(p for p in plan if p[0]["name"] == "compose")
            write_files(part, old, files)
            compose("up", "-d", check=False, timeout=3600)
            updated.remove("compose")
            failed.append("compose")
    return updated, failed


def tidy():
    """Keeps one fetched commit, one previous image per part, and two weeks of build cache."""
    sources = [("git", "--git-dir", d, "gc", "-q", "--prune=now") for d in glob.glob(f"{ROOT}/data/sources/*.git")]
    for cmd in (("git", "--git-dir", GIT_DIR, "gc", "-q", "--prune=now"), *sources,
                ("docker", "image", "prune", "-f"),
                ("docker", "builder", "prune", "-f", "--filter", "until=336h")):
        run(*cmd, check=False)


# Main

def source_commit():
    """The commit behind the newest website build, which only exists once the tests passed."""
    out = subprocess.run(["git", "--git-dir", SITE_GIT, "log", "-1", "--format=%B", "refs/heads/site"],
                         text=True, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    match = re.search(r"^Source: ([0-9a-f]{40})\s*$", out.stdout, re.M) if out.returncode == 0 else None
    return match.group(1) if match else None


def last_status():
    try:
        with open(STATUS) as f:
            return json.load(f)
    except (FileNotFoundError, ValueError):
        return {}


def write_status(status):
    tmp = STATUS + ".new"
    with open(tmp, "w") as f:
        json.dump(status, f)
    os.chmod(tmp, 0o644)
    os.replace(tmp, STATUS)


def main():
    parser = argparse.ArgumentParser(description="Update nostr.buzz's services from GitHub.")
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--commit")
    args = parser.parse_args()
    if args.commit and not re.fullmatch(r"[0-9a-f]{40}", args.commit):
        parser.error("--commit takes a full 40-character commit id")

    restart = None
    with open(LOCK, "w") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return  # an update or a backup is running; the next run checks again
        for leftover in glob.glob(f"{ROOT}/data/.export-*"):
            shutil.rmtree(leftover, ignore_errors=True)

        sha = args.commit or source_commit()
        if not sha or (sha == last_status().get("commit") and not (args.force or args.dry_run)):
            return
        log(f"{'checking' if args.dry_run else 'installing'} {sha[:12]}")
        try:
            updated, failed = deploy(sha, args.dry_run)
        except Restart as e:
            restart = e.updated
        except (DeployError, OSError, subprocess.SubprocessError) as e:
            log(f"could not read {sha[:12]}: {e}; trying again next run")
            sys.exit(1)
        if restart is None and not args.dry_run:
            at = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
            updated = list(dict.fromkeys(updated))  # a part may update again after a self-restart
            write_status({"commit": sha, "result": "failed" if failed else "ok", "at": at,
                          "updated": updated, "failed": failed})
            log(f"{'FAILED' if failed else 'done'} {sha[:12]}: updated {', '.join(updated) or 'nothing'}"
                + (f"; failed {', '.join(failed)}" if failed else ""))
            tidy()
            if failed:
                sys.exit(1)

    if restart is not None:
        log("server-update.py changed: continuing with the new version")
        os.environ[RESTARTED] = ",".join(restart)
        os.execv(sys.executable, [sys.executable, os.path.join(ROOT, "bin", "server-update.py"), *sys.argv[1:]])


if __name__ == "__main__":
    main()

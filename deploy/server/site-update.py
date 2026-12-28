#!/usr/bin/env python3
"""Puts the newest nostr.buzz website live. Run every minute by nostr-buzz-site.timer.

The Release workflow pushes each website build as one commit on the repository's `site`
branch. This checks that branch with `git ls-remote` (no API limits, no token), fetches a
new build, checks it, precompresses it, keeps the hashed files of the last few builds so
open tabs can still load their chunks, and switches `current` to it in one rename.

Usage: site-update.py [--force]   (--force reinstalls the branch head even if it is live)
"""
import fcntl, filecmp, gzip, json, os, shutil, subprocess, sys, tempfile, time
from concurrent.futures import ThreadPoolExecutor

REPO = os.environ.get("SITE_REPO", "https://github.com/nostr-buzz/nostr-buzz.git")
BRANCH = "site"
SITE = "/srv/nostr-buzz/site"
GIT_DIR = "/opt/nostr-buzz/data/site.git"
KEEP_RELEASES = 6        # folders kept on disk, the live one included
CARRY_ASSETS_FROM = 3    # builds whose own /assets files stay reachable
COMPRESS = (".js", ".css", ".html", ".json", ".svg", ".webmanifest", ".txt", ".xml", ".wasm", ".map")
OWN_ASSETS = ".own-assets"
WORKERS = 4              # files compressed at once; the other cores stay free for calls


def log(message):
    print(message, flush=True)


def git(*args, capture=True):
    return subprocess.run(["git", "--git-dir", GIT_DIR, *args], check=True, text=True,
                          stdout=subprocess.PIPE if capture else None).stdout


def remote_head():
    out = subprocess.run(["git", "ls-remote", REPO, f"refs/heads/{BRANCH}"], check=True,
                         text=True, stdout=subprocess.PIPE, timeout=60).stdout.split()
    return out[0] if out else None


def live_sha():
    try:
        with open(os.path.join(SITE, "current", ".commit")) as f:
            return f.read().strip()
    except FileNotFoundError:
        return None


def compress(path):
    # Under a temporary name first, so a run that is cut off never leaves half a file.
    subprocess.run(["brotli", "-q", "11", "-f", "-o", path + ".br.tmp", path], check=True)
    os.replace(path + ".br.tmp", path + ".br")
    with open(path, "rb") as src, gzip.open(path + ".gz", "wb", compresslevel=9) as dst:
        shutil.copyfileobj(src, dst)


def precompress(root):
    """Compress what the live build doesn't already hold, byte for byte, in compressed form."""
    live = os.path.join(SITE, "current")
    todo, reused = [], 0
    for folder, _, files in os.walk(root):
        for name in files:
            path = os.path.join(folder, name)
            if not name.endswith(COMPRESS) or os.path.getsize(path) < 1024:
                continue
            old = os.path.join(live, os.path.relpath(path, root))
            if all(os.path.isfile(old + end) for end in ("", ".br", ".gz")) and filecmp.cmp(path, old, shallow=False):
                for end in (".br", ".gz"):
                    os.link(old + end, path + end)
                reused += 1
            else:
                todo.append(path)
    # The largest first, so no long one is left alone at the end.
    todo.sort(key=os.path.getsize, reverse=True)
    with ThreadPoolExecutor(WORKERS) as pool:
        list(pool.map(compress, todo))
    return len(todo), reused


def carry_assets(new_dir):
    """Hard-link the hashed files of recent builds into the new one, never overwriting."""
    releases = sorted((d for d in os.scandir(os.path.join(SITE, "releases")) if d.is_dir()),
                      key=lambda d: d.stat().st_mtime, reverse=True)
    carried = 0
    for old in releases[:CARRY_ASSETS_FROM]:
        try:
            names = open(os.path.join(old.path, OWN_ASSETS)).read().split()
        except FileNotFoundError:
            continue
        for name in names:
            for suffix in ("", ".br", ".gz"):
                src = os.path.join(old.path, "assets", name + suffix)
                dst = os.path.join(new_dir, "assets", name + suffix)
                if os.path.exists(src) and not os.path.exists(dst):
                    os.link(src, dst)
                    carried += suffix == ""
    return carried


def install(sha):
    started = time.monotonic()
    os.makedirs(GIT_DIR, exist_ok=True)
    if not os.path.exists(os.path.join(GIT_DIR, "HEAD")):
        subprocess.run(["git", "init", "-q", "--bare", GIT_DIR], check=True)
    git("fetch", "-q", "--depth", "1", REPO, f"+refs/heads/{BRANCH}:refs/heads/{BRANCH}", capture=False)
    fetched = git("rev-parse", f"refs/heads/{BRANCH}").strip()
    if fetched != sha:
        raise RuntimeError(f"fetched {fetched[:12]}, expected {sha[:12]}; trying again next run")

    tmp = tempfile.mkdtemp(prefix=".incoming-", dir=os.path.join(SITE, "releases"))
    archive = subprocess.Popen(["git", "--git-dir", GIT_DIR, "archive", "--format=tar", sha], stdout=subprocess.PIPE)
    subprocess.run(["tar", "-x", "-C", tmp, "--no-same-owner"], stdin=archive.stdout, check=True)
    if archive.wait() != 0:
        raise RuntimeError("git archive failed")

    with open(os.path.join(tmp, "version.json")) as f:
        info = json.load(f)
    if not os.path.isfile(os.path.join(tmp, "index.html")) or not info.get("version"):
        raise RuntimeError("the build has no index.html or version")

    own = sorted(os.listdir(os.path.join(tmp, "assets"))) if os.path.isdir(os.path.join(tmp, "assets")) else []
    with open(os.path.join(tmp, OWN_ASSETS), "w") as f:
        f.write("\n".join(own) + "\n")
    with open(os.path.join(tmp, ".commit"), "w") as f:
        f.write(sha + "\n")
    compressed, reused = precompress(tmp)
    carried = carry_assets(tmp) if own else 0

    name = f"{info.get('release') or info['version']}-{sha[:7]}"
    final = os.path.join(SITE, "releases", name)
    if os.path.exists(final):
        shutil.rmtree(final)
    os.rename(tmp, final)
    os.chmod(final, 0o755)

    link = os.path.join(SITE, "current.new")
    if os.path.lexists(link):
        os.remove(link)
    os.symlink(os.path.join("releases", name), link)
    os.replace(link, os.path.join(SITE, "current"))
    log(f"live: {name} (version {info['version']}, {len(own)} assets, {carried} kept from earlier builds, "
        f"{compressed} compressed, {reused} already were, {time.monotonic() - started:.0f}s)")
    prune(final)


def prune(live):
    releases = sorted((d for d in os.scandir(os.path.join(SITE, "releases")) if d.is_dir()),
                      key=lambda d: d.stat().st_mtime, reverse=True)
    for old in releases[KEEP_RELEASES:]:
        if old.path != live:
            shutil.rmtree(old.path, ignore_errors=True)
    for leftover in os.scandir(os.path.join(SITE, "releases")):
        if leftover.name.startswith(".incoming-"):
            shutil.rmtree(leftover.path, ignore_errors=True)


def main():
    os.makedirs(os.path.join(SITE, "releases"), exist_ok=True)
    with open(os.path.join(SITE, ".lock"), "w") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return
        sha = remote_head()
        if not sha:
            log(f"no {BRANCH} branch yet")
            return
        if sha == live_sha() and "--force" not in sys.argv:
            return
        install(sha)


if __name__ == "__main__":
    main()

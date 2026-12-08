#!/bin/bash
# Writes latest.json, what the installed apps read to update, into the folder that holds a
# release's files. The release workflow runs it once every version (Mac, Windows, Linux) and its
# .sig file is there, before it makes the release.
#
#   ./release-manifest.sh v1.0.3 <folder>
set -euo pipefail

TAG=${1:?usage: ./release-manifest.sh v<version> <folder>}
DIR=$(cd "${2:?usage: ./release-manifest.sh v<version> <folder>}" && pwd)
REPO=${GITHUB_REPOSITORY:-nostr-buzz/nostr-buzz}

python3 - "$TAG" "$REPO" "$DIR" > "$DIR/latest.json.part" <<'EOF'
import datetime, json, os, re, sys, urllib.parse

tag, repo, work = sys.argv[1:4]
# Which installed copies each file updates: {os}-{arch}-{bundle}, and {os}-{arch} for older ones.
kinds = {
    ".app.tar.gz": ["darwin-aarch64-app", "darwin-x86_64-app", "darwin-aarch64", "darwin-x86_64"],
    "-setup.exe": ["windows-x86_64-nsis", "windows-x86_64"],
    ".msi": ["windows-x86_64-msi"],
    ".AppImage": ["linux-x86_64-appimage", "linux-x86_64"],
    ".deb": ["linux-x86_64-deb"],
    ".rpm": ["linux-x86_64-rpm"],
}
platforms = {}
for sig in sorted(os.listdir(work)):
    if not sig.endswith(".sig"):
        continue
    asset = sig[: -len(".sig")]
    for ending, keys in kinds.items():
        if asset.endswith(ending):
            entry = {
                "signature": open(os.path.join(work, sig)).read().strip(),
                "url": f"https://github.com/{repo}/releases/download/{tag}/{urllib.parse.quote(asset)}",
            }
            for key in keys:
                platforms[key] = entry
missing = {"darwin-aarch64-app", "windows-x86_64-nsis", "linux-x86_64-appimage"} - platforms.keys()
if missing:
    sys.exit(f"Missing in the release: {', '.join(sorted(missing))}")
print(json.dumps({
    # Tags are v<version>; the first releases were desktop-v<version>.
    "version": re.sub(r"^(desktop-)?v", "", tag),
    "notes": f"https://github.com/{repo}/releases/tag/{tag}",
    "pub_date": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    "platforms": platforms,
}, indent=2))
EOF

mv "$DIR/latest.json.part" "$DIR/latest.json"
echo "latest.json written for $TAG."

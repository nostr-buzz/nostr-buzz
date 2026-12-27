# Runners

GitHub Actions jobs run on nostr.buzz's own server, on three runners of the `nostr-buzz` organization:
`nostr-runner-1`, `-2` and `-3`. No workflow uses GitHub's machines.

Each runner is a container (`compose.yaml`) with the tools the jobs need (`Dockerfile`): Node, Java, the
Android SDK, Chrome and what the Linux app is built with. A job can't see the server's files, Docker or
the ports its services keep to themselves, and gets at most 6 GB of memory and what is free of
7 of the 8 processors: the services come first, and the last processor is theirs alone.

The repository is public, so a pull request from outside runs only after a member approves it
(Settings > Actions > General > "Require approval for all external contributors"). Read its changes
first, `.github/` above all. A runner keeps its folders between jobs: code run there once could wait
for a release and its signing keys.

On the server, in `/opt/nostr-runners` (the runners themselves are in `/opt/actions-runner`):

```sh
docker compose up -d --build            # after a change here: copy both files over first
docker compose build --pull --no-cache  # newer tools (Chrome, Node), then: docker compose up -d
docker compose logs -f runner1
```

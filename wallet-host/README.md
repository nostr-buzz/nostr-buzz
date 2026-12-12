# Hosted connections for the existing Spark wallet

This service keeps an enrolled nostr.buzz Spark wallet online while the browser is offline. Dedicated receiving and hosted Nostr Wallet Connect apps share one SDK worker per wallet. The worker connects outbound to Spark's operators and SSP. Hosted apps also use the NWC relay at `wss://relay.getalby.com/v1` and can request Bitcoin chain data.

| Deployment setting | Value |
| --- | --- |
| Install directory | `/opt/nostr-buzz-wallet-host` |
| Compose project / service | `nostr-buzz-wallet-host` / `host` |
| Image build | Repository root subset staged in `./source`, using `wallet-host/Dockerfile` |
| Runtime | Official Node 24 on Debian, UID/GID 1000, read-only image filesystem |
| HTTP entrypoint | `node wallet-host/server.mjs`, port 8788 on Docker network `proxy` |
| Public route | `https://push.nostr.buzz/wallet-host/`, browser origin `https://nostr.buzz` |
| Persistent state | Host `./data` → `/data`, including accounts, grants, revocations and request receipts |
| Wallet capacity | `MAX_WALLETS` defaults to 32 distinct hosted Spark wallets. Dedicated receiving and all hosted apps for the same wallet share one slot. At capacity, enrolling a new wallet returns HTTP 503. Existing wallets continue to operate. |
| Master key | Host `./secrets/wallet.key` → `/run/secrets/wallet.key`, read-only, exactly 32 raw bytes |
| Shared history | `HOST_HISTORY_URL` defaults to `https://push.nostr.buzz/lnaddr/messages/host`. The outgoing write endpoint appends `/outgoing`. |

The browser derives the mainnet Spark account at `m/8797555'/1'` and encrypts its extended private key for the host. The runtime checks the key's encoding, depth and child index and derives the compressed identity before opening the wallet. The account key grants signing authority over the **whole Spark account**. Per-connection payment and history permissions are enforced by the host. Treat the database and its separate master key as wallet custody material.

The optional hold-invoice grant supports creation and settlement. Spark 0.16.0 exposes no receiver-authorized early cancellation. An accepted payment can lock the payer's liquidity until Lightning timeout if the app withholds the preimage or loses its grant. Settle accepted holds before revoking access. Invoice expiry limits when a payer can initiate a payment. An HTLC already accepted can outlive that expiry. Back up the per-wallet worker databases along with the accounts database and request receipts. They bind hold payment hashes and Spark receive-request IDs to their issuing grants. [Spark's funded hold test](https://unpkg.com/@buildonspark/spark-sdk@0.16.0/src/tests/integration/ssp/hodl.test.ts) · [NWC hold-invoice extension](https://github.com/nostr-wallet-connect/nwc/blob/main/03.md)

Spark sets the final-hop CLTV delta. A request specifying `min_cltv_expiry_delta` fails before invoice issuance. The host reports `accepted` after matching the waiting receiver HTLC to the original invoice's Spark transfer. Settlement succeeds after the SSP confirms transfer completion.

## Offline receiving

The wallet owner signs each JSON POST with NIP-98 for the exact public URL and body. All three endpoints return `{ enabled, online, viaApps }` on success. Each committed enable or disable consumes its signed event ID through expiry, including across host restarts. Reusing it returns HTTP 409. After a lost reply, check status before signing a fresh change.

| POST endpoint | Body | Effect |
| --- | --- | --- |
| `/wallet-host/receiving/status` | `{ wallet }` | Reads the owner's enrollment and current worker readiness. |
| `/wallet-host/receiving/enable` | `{ wallet, transport, ciphertext, consent: 'host-spending-v1' }` | Verifies the same encrypted account key as app enrollment, persists consent, and waits for the SDK to open and confirm the live wallet identity. |
| `/wallet-host/receiving/disable` | `{ wallet }` | Removes dedicated receiving. If the wallet has no hosted apps, the host deletes its stored credential and waits for the worker to stop. |

`enabled` records explicit receiving consent. `viaApps` indicates that at least one hosted app also provides a reason to run the wallet. `online` reports that the current worker has opened the Spark SDK and verified the wallet identity, independently of NWC relay readiness. An enrolled wallet can report `online: false` during startup or recovery. The host restores enrolled wallets on restart and retries failed workers. A readiness timeout returns HTTP 503 and leaves enrollment saved for retry.

With the shared runtime built via `node scripts/build-spark-host.mjs`, run `node --test wallet-host/test/receiving.mjs` from the repository root. The tests exercise signed requests and real worker processes with local Spark and relay stand-ins.

## NWC permissions

| Grant | Methods and events |
| --- | --- |
| Any hosted app | `get_info`, `get_balance`, `make_invoice`, `get_budget`. Connections have no configured budget and return the NWC-13 empty object. |
| Automatic payments | `pay_invoice`, `multi_pay_invoice` (up to 16 invoices per signed request). Each item has its own reply and replay receipt. |
| Share transaction history | `list_transactions`, `lookup_invoice`, encrypted `payment_sent` and `payment_received` notifications |
| Allow hold invoices | `make_hold_invoice`, `settle_hold_invoice`, and lookup of invoices issued by this grant |

Spark's Lightning send API requires an encoded invoice. Keysend requires routing to a node public key, so this backend omits `pay_keysend` and `multi_pay_keysend` from discovery. [Spark send input](https://github.com/buildonspark/spark/blob/main/sdks/js/packages/spark-sdk/src/graphql/objects/RequestLightningSendInput.ts) · [NWC-04](https://github.com/nostr-wallet-connect/nwc/blob/main/04.md)

## Install

Use a rootful Linux Docker engine with Compose and the existing HTTPS nginx-proxy on external network `proxy`. Its path-based routing must preserve `/wallet-host/` through to port 8788. The Compose service publishes no host port. Allow outbound DNS, HTTPS, secure WebSockets and Spark gRPC over TLS/HTTP2.

Run as root from the repository root. Only the listed build inputs enter the source directory.

```sh
host_dir=/opt/nostr-buzz-wallet-host
install -d -o root -g root -m 0700 "$host_dir" "$host_dir/secrets"
install -d -o 1000 -g 1000 -m 0700 "$host_dir/data"
install -d -m 0755 "$host_dir/source/scripts" "$host_dir/source/src/lib/wallet" "$host_dir/source/wallet-host"
install -m 0644 wallet-host/compose.yml "$host_dir/compose.yml"
install -m 0644 package.json package-lock.json "$host_dir/source/"
install -m 0644 scripts/build-spark-host.mjs "$host_dir/source/scripts/"
install -m 0644 src/lib/wallet/*.ts "$host_dir/source/src/lib/wallet/"
install -m 0644 wallet-host/Dockerfile wallet-host/Dockerfile.dockerignore wallet-host/accounts.mjs wallet-host/history.mjs wallet-host/http.mjs \
  wallet-host/journal.mjs wallet-host/server.mjs wallet-host/supervisor.mjs \
  wallet-host/vault.mjs wallet-host/worker.mjs "$host_dir/source/wallet-host/"
cd "$host_dir"
```

On a fresh install, generate the master key on the host. The root-only secrets directory protects the host copy. Group 1000 can read the individual file mounted into the container. This command preserves an existing key and refuses to generate one alongside an existing accounts database.

```sh
(
  set -eu
  if [ ! -e secrets/wallet.key ]; then
    test ! -e data/accounts.sqlite || { echo 'Restore the matching master key first.' >&2; exit 1; }
    umask 077
    tmp_key=$(mktemp secrets/.wallet-key.XXXXXXXX)
    trap 'rm -f "$tmp_key"' EXIT
    openssl rand 32 > "$tmp_key"
    test "$(wc -c < "$tmp_key")" -eq 32
    chown root:1000 "$tmp_key"
    chmod 0440 "$tmp_key"
    ln "$tmp_key" secrets/wallet.key
  fi
  test "$(wc -c < secrets/wallet.key)" -eq 32
)
docker network inspect proxy --format '{{.Name}}'
docker compose config --quiet
docker compose up -d --build host
docker compose ps host
curl -fsS https://push.nostr.buzz/wallet-host/health
```

Health returns `{"ok":true,"offline":0}` when the HTTP service is accepting requests. `offline` counts the wallets that should be serving but are not on Spark, or have a connection off its relay; the status page alerts when it stays above 0. The signed enrollment response confirms worker and relay readiness for one connection. The host's log (`docker compose logs wallet-host`) tells each wallet's life by the start of its public key: worker started or stopped, on Spark, and each connection on or off its relay. Workers themselves send no output. The image builds the shared Vite SSR entry at `/app/dist-wallet-host/index.mjs`, then installs the pruned repository production modules alongside it. Node resolves the SDK's Node entry, its version-matched BIP32 implementation, and its bundled signing/primitives bindings inside Linux.

## Shared notes in Alby Go

Read `historyReaderPubkey` from `GET /wallet-host/config` and configure the push service's `WALLET_HOST_HISTORY_PUBKEY` with this public key. The enrollment transport key is also returned by this endpoint. The parent derives a separate history signing key from the existing master key, so existing grants and connection URIs continue to work.

The parent authenticates the original NWC request, checks the worker revision, and reads the current grant and wallet owner from the accounts database. It sends a NIP-98 POST signed for the exact URL and request body. History reads carry wallet-scoped directional hash, Spark invoice, or transfer references. An automatic payment grant may contribute its own submitted outgoing note. Reading notes requires the history permission. The host batches up to 96 references per POST under a two-second enrichment deadline. An unavailable notes service leaves ordinary wallet history accessible.

Alby Go displays the invoice description in its list when present and shows the shared note in the transaction detail's Comment field. For an empty or structured description, Alby Go displays the shared comment directly in the list. A settled incoming Spark credit can enter history when the receiving service confirms its issued payment hash for that transfer. A Spark invoice fallback also requires the SDK’s finalized transfer UUID to match. An outgoing note can annotate an existing SDK payment row by transfer UUID. The sender’s note alone supplies no settlement proof. [Alby Go transaction row](https://github.com/getAlby/go/blob/4e1ff455313d99978e085ec196dc29750d1a10b5/components/TransactionItem.tsx) · [Alby Go detail](https://github.com/getAlby/go/blob/4e1ff455313d99978e085ec196dc29750d1a10b5/pages/Transaction.tsx)

## Backup and recovery

Keep one running instance for each installation. For a consistent snapshot, run `docker compose stop host`, back up the entire `data/` directory, then run `docker compose up -d host`. Back up the matching 32-byte master key separately, encrypted to the owner's offline recipient. Verify offline decryption before relying on the backup. Restore both parts with their original ownership and permissions while the service is stopped. Restore the most recent grant and revocation state before reopening the route.

## Payment testing with test funds

The deployed host and NWC invoice validator use Bitcoin mainnet. For a funded test, run an **SDK-only** harness with two fresh wallets on Spark `REGTEST`, fund the sender with regtest coins on that same network, and issue an `lnbcrt` invoice from the receiver. Send with `preferSpark: false` and a fixed `maxFeeSats`. Poll the send request through settlement, verify SHA-256 of the returned preimage against the invoice payment hash, and check both balances and history. This exercises Spark's Lightning payment path. Testing the production NWC payment handler with that invoice would require a separate test-only network-aware harness.

Spark also ships an integration suite that funds a disposable wallet from its local Bitcoin faucet in an SSP-enabled regtest environment. The installed SDK includes default configurations for REGTEST and MAINNET and has no built-in SIGNET deployment configuration. [SDK integration tests](https://unpkg.com/@buildonspark/spark-sdk@0.16.0/src/tests/integration/ssp/lightning.test.ts) · [SDK network settings](https://unpkg.com/@buildonspark/spark-sdk@0.16.0/src/services/wallet-config.ts)

# Anonymous assistant API

Run one Node 24 service behind the assistant widget's TLS proxy. It serves visitor requests and reserves a daily provider allowance before each turn. The service has no Nostr signer, clients for private messaging, access to the main site's browser storage, or wallet integrations. Install with `npm ci --prefix assistant/api`, run tests with `npm --prefix assistant/api test`, and start with `node assistant/api/server.mjs`. Initialize the sibling knowledge index before enabling the API.

### Configuration

The prefix for **every variable** below is `ASSISTANT_`. The service reads configuration on startup. Its optional disable file applies while running.

| Suffix | Default or requirement |
|---|---|
| ENABLED | Defaults to false. Set it to the literal `true` to enable the service. |
| DISABLE_FILE | Optional file path. Its presence disables requests and closes active sessions within one second. Remove the file to re-enable. |
| WIDGET_ORIGIN, LANDING_ORIGIN | `https://ai.nostr.buzz` and `https://nostr.buzz`. Only the widget origin can start a conversation. The landing origin can read public availability. |
| NAME, WELCOME, SYSTEM_PROMPT | Public name and greeting have product defaults. Optional operator instructions supplement the mandatory safety policy. |
| LANGUAGES, PRIVACY_NOTICE | Comma-separated default `en,fa,ar`. Customize the visitor notice with actual providers and their retention terms. The API has no content-retention option. |
| LLM_PROVIDER, LLM_BASE_URL | `openai-compatible` or `ollama`, both use streamed Chat Completions. Defaults are `https://api.openai.com/v1` for OpenAI-compatible and `http://127.0.0.1:11434/v1` for Ollama. In Docker, set the reachable private Ollama URL ending in `/v1`. |
| LLM_MODEL, LLM_API_KEY | The operator must select a compatible model. Supply its server-side key when the provider requires one. Keep unencrypted HTTP endpoints on a trusted private network. |
| LLM_TOKEN_FIELD | `max_tokens` or `max_completion_tokens`, depending on the provider. Use a model supporting SSE, maximum output tokens and usage reporting. |
| ADMIN_SECRET | Separate stats read token, at least 32 characters. Generate with `openssl rand -hex 32`. Never place it in browser configuration. |
| PORT, HOST, TRUST_PROXY | `8793`, `0.0.0.0`, false. Enable trust only behind a proxy that overwrites `X-Real-IP` and prevents direct traffic. |
| STATE_DB, KB_DB | `/state/usage.sqlite` and `/state/knowledge.sqlite`. Mount a writable private directory for the usage ledger and refresh command. |
| SESSION_SECONDS | Max session age (1200). |
| MAX_SESSIONS | 64 anonymous conversations. |
| MAX_INPUT_CHARS, MAX_OUTPUT_TOKENS, MAX_HISTORY_CHARS | Per-turn input (2000 characters), requested completion ceiling (512 tokens), rolling history (10000 characters). |
| MAX_SOURCES, MAX_EXCERPT_CHARS | Turns include up to 4 sources with 1600 characters per excerpt by default. On CPU-only servers, measure response time and citation quality with 2 sources and 700 characters per excerpt. Valid ranges are 1–4 sources and 384–1600 characters. |
| MAX_SESSION_TURNS, TURNS_PER_SESSION_MINUTE | 40 total turns, 12 turns per minute. |
| REQUESTS_PER_IP_MINUTE, SESSIONS_PER_IP_MINUTE | 90 non-config public requests and 4 new sessions per minute per address. IP window counters exist only in memory. |
| DAILY_TOKENS | Global UTC admission ceiling, 500000 combined input/output tokens. |
| DAILY_BUDGET_MICRO_USD | 10000000 ($10). Admission uses the configured upper estimates for the model. |
| INPUT_MICRO_USD_PER_MTOK, OUTPUT_MICRO_USD_PER_MTOK | Microdollars per **million** tokens. For example a price of $2 per million input tokens is `2000000`. Explicit values are required on non-loopback endpoints. Set zero only for genuinely unbilled capacity. |
| STATS_RETENTION_DAYS | Keep aggregate UTC daily rows for 30 days (configurable 1–366). |

The service validates required settings and populated retrieval sources before listening. Test the configured provider with the public text route before enabling public traffic. Session bearers and messages never appear in URLs.

### Operator endpoints and state

The TLS proxy should expose only the five public widget routes under `/api/assistant/`: config, sessions, chat, history and interrupt. Keep `GET /healthz` and `GET /internal/assistant/stats` on the internal network. The statistics route requires the admin bearer. The landing page only needs `GET /api/assistant/config`.

The daily SQLite ledger contains aggregate counts for conversations, input/output tokens, estimated microdollars, completed calls, latency, failures and retrieval errors. The stats endpoint returns these totals over the retention window plus current active session counts and mean successful response latency. SQLite creates its table on first use. No message, raw IP, session ID, or key is persisted. Restarting discards active conversations. On a crash, unused reservations remain charged until the UTC day changes so a restart cannot reset daily spending. An upstream failure without a usage report also retains the reservation. Aggregate counters may include outstanding reservations. Keep vendor-side spending limits active as an independent backstop for billing models.

For text-only tests, supply the selected model's OpenAI-compatible `/v1` base URL, model, prices, optional provider key, admin secret and knowledge path. Session creation requires a JSON `{}` body and the exact widget Origin. Subsequent requests use the returned bearer. `POST /api/assistant/chat` accepts `{text,requestId}` with a new UUID per user turn and yields newline-delimited source, delta and completion events. The server retrieves sources from its local index and owns a bounded history. Disconnects, explicit stops, expiry and resets cancel active work. The response stream holds incomplete words and candidate credential sequences until screening permits release.

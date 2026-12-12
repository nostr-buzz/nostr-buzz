# Nostr AI voice worker

The worker accepts explicit `nostr-ai` dispatches for the API’s anonymous rooms. Before it subscribes to a microphone, it must redeem the job’s private lease through the assistant API and find the authorized participant. Each model turn first reserves budget and retrieves reference excerpts. Text history is held by the API for the session, including the part of a spoken reply that finished playing before an interruption.

## Configure

| Variable | Purpose |
| --- | --- |
| `ASSISTANT_VOICE_ENABLED` | Set `true` on the API and worker after configuration and testing. |
| `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | Worker connection to the same LiveKit instance that issues the visitor grants. Supports a dedicated self-hosted project or LiveKit Cloud. Keep the worker’s network access and credentials private. |
| `ASSISTANT_AGENT_NAME` | Explicit dispatch name. Defaults to `nostr-ai` and must match the API. |
| `ASSISTANT_API_URL`, `ASSISTANT_WORKER_SECRET` | Internal API origin and dedicated high-entropy bridge credential shared with the API. Use TLS across host boundaries. |
| `ASSISTANT_STT_PROVIDER`, `ASSISTANT_STT_MODEL`, `ASSISTANT_STT_API_KEY` | Streaming recognition using `openai` (Realtime transcription protocol) or `deepgram`. For private servers offering only the OpenAI `/audio/transcriptions` interface, `openai-segmented` transcribes each completed utterance after local voice activity detection. Use `ASSISTANT_TURN_DETECTOR=vad` with this mode. Select a model that supports the visitor languages you advertise. |
| `ASSISTANT_STT_LANGUAGE`, `ASSISTANT_STT_BASE_URL` | Optional language and provider endpoint. The Deepgram adapter defaults to multilingual mode and expects its full listen URL. OpenAI uses its API base URL and language detection by default. |
| `ASSISTANT_VOSK_LANGUAGE_MODELS` | Optional JSON mapping from visitor language tags to absolute, read-only Vosk model directories inside the worker. The worker checks the selected tag and then its primary subtag. The configured remote or segmented recognizer handles unmapped or unspecified languages. Each idle job process preloads the configured models, so size worker memory for concurrent rooms and the idle process. |
| `ASSISTANT_VOICE_MODE` | `pipeline` combines STT, a streaming language model and TTS. `realtime` uses streaming STT alongside a speech-to-speech provider with agent-controlled turn taking. The separate recognizer enables live captions and retrieval before each reply. |
| `ASSISTANT_LLM_MODEL`, `ASSISTANT_LLM_API_KEY`, `ASSISTANT_LLM_BASE_URL` | Pipeline chat-completions endpoint. Ollama can serve this interface at `http://ollama:11434/v1`. Use a local placeholder key if the endpoint is deliberately unauthenticated on a private network. |
| `ASSISTANT_LLM_TOKEN_FIELD` | Set to the completion-limit field enforced by the model endpoint. The default is `max_completion_tokens`. Use `max_tokens` for Ollama. |
| `ASSISTANT_VOICE_MAX_OUTPUT_TOKENS` | Optional voice-only generation ceiling, bounded by the API's per-turn allowance. For brief spoken answers use a value such as `64`. |
| `ASSISTANT_TTS_MODEL`, `ASSISTANT_TTS_VOICE`, `ASSISTANT_TTS_API_KEY`, `ASSISTANT_TTS_BASE_URL` | Pipeline speech synthesis using the OpenAI-compatible audio speech API. |
| `ASSISTANT_TTS_LANGUAGE_VOICES` | Optional JSON object mapping ISO 639-1 language codes to `[model, voice]` for pipeline synthesis. The worker detects the language of each spoken sentence offline. Other languages use the default TTS model and voice. For example, with an English default and the corresponding Persian model installed on Speaches, use `{"fa":["speaches-ai/piper-fa_IR-amir-medium","amir"]}`. |
| `ASSISTANT_REALTIME_MODEL`, `ASSISTANT_REALTIME_VOICE`, `ASSISTANT_REALTIME_API_KEY`, `ASSISTANT_REALTIME_BASE_URL` | Native speech using an OpenAI Realtime-compatible WebSocket provider. Choose a model supporting manual turns, audio responses, context updates and output token caps. |
| `ASSISTANT_TURN_DETECTOR` | `local` (default) uses the packaged LiveKit multilingual turn detector and Silero VAD. `vad` uses speech pauses. `stt` uses a recognizer with end-of-utterance events. |
| `ASSISTANT_VOICE_LLM_TIMEOUT_SECONDS` | Optional pipeline LLM transport timeout (1–120 seconds). Setting this makes one request per turn, so a slower private model can finish processing its prompt without duplicate attempts. For a CPU runner, start with `45` and measure time to first audio. Unset uses the LiveKit connection defaults. |

Explicitly configure provider prices, supported languages, session limits, privacy notice and emergency switch on the API. Model access keys are server-only. When using cloud speech recognition or native realtime mode, the configured provider receives microphone audio before its contents can be screened. The browser warns visitors before capture. Configure providers’ retention controls according to your privacy notice. LiveKit session recording, transcript logging, remote session control and tracing are disabled by the worker. The packaged local detector initializes offline and uses approximately 450 MB of memory per process depending on platform.

For an admitted pipeline turn, the API can supply an exact reviewed answer for a matched source. The worker sends those words directly to speech synthesis. Visitors can interrupt normally, and the session keeps only the words played. Model-generated turns continue to use the configured provider.

For offline streaming recognition, build the worker with `docker compose --profile voice build --build-arg WITH_VOSK=true worker`. Download the licensed models from the [Vosk model catalog](https://alphacephei.com/vosk/models), mount their extracted directories read-only, and set, for example, `ASSISTANT_VOSK_LANGUAGE_MODELS={"fa":"/models/vosk-model-small-fa-0.42","en":"/models/vosk-model-small-en-us-0.15"}`. Select local `vad` turn detection. The worker streams interim and final words while microphone audio stays inside the job process.

## Operate and test

Use the deployment Compose services and instructions in the [assistant operations guide](../README.md). The SDK health endpoint at `http://127.0.0.1:8081/` returns `200` when registered. `503` indicates it is still starting or disconnected. Keep port 8081 internal. For a healthy worker with no response, verify matching dispatch names, the private bridge URL/secret, the publishing grant, microphone permissions, the provider model capabilities and the API’s remaining voice budget.

```sh
cd assistant/voice
python3.12 -m venv /tmp/nostr-ai-voice
/tmp/nostr-ai-voice/bin/pip install -r requirements.lock
/tmp/nostr-ai-voice/bin/python -m unittest discover -v
```

Set `LIVEKIT_TEST_BINARY` to an official `livekit-server` executable (tested with v1.13.11) to include both WebRTC tests. They use Node 24+, the installed `assistant/api` dependencies, ephemeral loopback services, generated audio and synthetic provider responses. They exercise both provider modes with real grants, a registered agent, decoded audio, transcripts and text history. They do not measure speech recognition accuracy or validate a production provider account. The unit suite also covers screening, room admission, denied turns, interruption, timeouts and retained conversation context.

[LiveKit Agents](https://docs.livekit.io/agents/) · [Pipeline hooks](https://docs.livekit.io/agents/logic/nodes/) · [Turn detection](https://docs.livekit.io/agents/logic/turns/turn-detector/) · [Transcription protocol](https://docs.livekit.io/agents/multimodality/text/)

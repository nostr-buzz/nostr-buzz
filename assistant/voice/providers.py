"""Server-selected voice providers. Only instantiate them for an authorized voice room."""
import json
import os

from py3langid.langid import classify

from livekit.plugins import deepgram, openai

from local_stt import LocalSTT, language_models


def required(name: str) -> str:
    value = os.environ.get(name, '').strip()
    if not value:
        raise ValueError(f'Missing {name}')
    return value


def endpoint(slot: str) -> dict:
    prefix = f'ASSISTANT_{slot}_'
    config = {'model': required(prefix + 'MODEL'), 'api_key': required(prefix + 'API_KEY')}
    if base_url := os.getenv(prefix + 'BASE_URL'):
        config['base_url'] = base_url
    return config


class LanguageRoutedTTS(openai.TTS):
    """Select a configured monolingual voice for each spoken sentence."""

    def __init__(self, *, model, voice, routes, **kwargs):
        if not isinstance(routes, dict) or not all(
            isinstance(language, str) and len(language) == 2
            and language.isascii() and language.isalpha() and language.islower()
            and isinstance(pair, list) and len(pair) == 2
            and all(isinstance(value, str) and value.strip() for value in pair)
            for language, pair in routes.items()
        ):
            raise ValueError('Invalid ASSISTANT_TTS_LANGUAGE_VOICES')
        super().__init__(model=model, voice=voice, **kwargs)
        self._routes = routes
        self._default_voice = (model, voice)
        self._selected_voice = self._default_voice

    def synthesize(self, text, **kwargs):
        if any(character.isalpha() for character in text):
            language, _ = classify(text)
            self._selected_voice = self._routes.get(language, self._default_voice)
        model, voice = self._selected_voice
        # The SDK snapshots these options synchronously when it creates the chunked stream.
        self.update_options(model=model, voice=voice)
        return super().synthesize(text, **kwargs)


def recognizer(selected_language):
    language = selected_language or os.getenv('ASSISTANT_STT_LANGUAGE')
    if language:
        paths = language_models()
        key = language.lower()
        if path := paths.get(key) or paths.get(key.split('-')[0]):
            return LocalSTT(language, path)
    stt_config = endpoint('STT')
    stt_provider = os.getenv('ASSISTANT_STT_PROVIDER', 'openai')
    if stt_provider == 'openai-segmented':
        # LiveKit's STT node pairs non-streaming models with the session's local VAD.
        stt = openai.STT(**stt_config, language=language or '', detect_language=not language,
                         use_realtime=False)
    elif stt_provider == 'openai':
        stt = openai.STT(**stt_config, language=language or '', detect_language=not language,
                         use_realtime=True, noise_reduction_type='near_field')
    elif stt_provider == 'deepgram':
        stt = deepgram.STT(**stt_config, language=language or 'multi', mip_opt_out=True)
    else:
        raise ValueError('Unknown ASSISTANT_STT_PROVIDER')
    return stt


def build_models(max_tokens: int, selected_language: str | None = None) -> dict:
    if value := os.getenv('ASSISTANT_VOICE_MAX_OUTPUT_TOKENS'):
        limit = int(value)
        if not 1 <= limit <= 4096:
            raise ValueError('ASSISTANT_VOICE_MAX_OUTPUT_TOKENS must be between 1 and 4096')
        max_tokens = min(max_tokens, limit)
    stt = recognizer(selected_language)
    mode = os.getenv('ASSISTANT_VOICE_MODE', 'pipeline')
    if mode == 'realtime':
        # The agent, after STT and retrieval, authorizes each reply. The realtime provider
        # still receives microphone audio, as disclosed before the microphone is opened.
        model = openai.realtime.RealtimeModel(**endpoint('REALTIME'), voice=required('ASSISTANT_REALTIME_VOICE'),
                                              turn_detection=None, input_audio_transcription=None,
                                              input_audio_noise_reduction='near_field', tracing=None)
        model.update_options(max_response_output_tokens=max_tokens)
        return {'llm': model, 'stt': stt}
    if mode != 'pipeline':
        raise ValueError('Unknown ASSISTANT_VOICE_MODE')
    field = os.getenv('ASSISTANT_LLM_TOKEN_FIELD', 'max_completion_tokens')
    if field not in ('max_tokens', 'max_completion_tokens'):
        raise ValueError('Unknown ASSISTANT_LLM_TOKEN_FIELD')
    llm = openai.LLM(**endpoint('LLM'), extra_body={field: max_tokens}, store=False, max_retries=0)
    tts_options = {**endpoint('TTS'), 'voice': required('ASSISTANT_TTS_VOICE')}
    if routes := os.getenv('ASSISTANT_TTS_LANGUAGE_VOICES'):
        tts = LanguageRoutedTTS(**tts_options, routes=json.loads(routes))
    else:
        tts = openai.TTS(**tts_options)
    return {'llm': llm, 'stt': stt, 'tts': tts}

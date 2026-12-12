"""Server-selected voice providers. Only instantiate them for an authorized voice room."""
import os

from livekit.plugins import deepgram, openai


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


def build_models(max_tokens: int) -> dict:
    stt_config = endpoint('STT')
    language = os.getenv('ASSISTANT_STT_LANGUAGE')
    stt_provider = os.getenv('ASSISTANT_STT_PROVIDER', 'openai')
    if stt_provider == 'openai':
        stt = openai.STT(**stt_config, language=language or '', detect_language=not language,
                         use_realtime=True, noise_reduction_type='near_field')
    elif stt_provider == 'deepgram':
        stt = deepgram.STT(**stt_config, language=language or 'multi', mip_opt_out=True)
    else:
        raise ValueError('Unknown ASSISTANT_STT_PROVIDER')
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
    llm = openai.LLM(**endpoint('LLM'), max_completion_tokens=max_tokens, store=False, max_retries=0)
    tts = openai.TTS(**endpoint('TTS'), voice=required('ASSISTANT_TTS_VOICE'))
    return {'llm': llm, 'stt': stt, 'tts': tts}

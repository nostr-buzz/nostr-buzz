"""Offline streaming Vosk recognition for operator-configured language models."""
import asyncio
from functools import lru_cache
import json
import os
from pathlib import Path

from livekit import rtc
from livekit.agents import stt
from livekit.agents.types import DEFAULT_API_CONNECT_OPTIONS, NOT_GIVEN

RATE = 16000
BLOCK_BYTES = RATE // 5 * 2  # 200 ms of mono int16 PCM


def language_models():
    paths = json.loads(os.getenv('ASSISTANT_VOSK_LANGUAGE_MODELS') or '{}')
    if not isinstance(paths, dict) or not all(isinstance(v, str) and Path(v).is_absolute() for v in paths.values()):
        raise ValueError('ASSISTANT_VOSK_LANGUAGE_MODELS must map languages to absolute model paths')
    return {key.lower(): value for key, value in paths.items()}


@lru_cache(maxsize=None)
def load_model(path):
    # The native package is needed only in deployments using local recognition.
    from vosk import Model, SetLogLevel
    SetLogLevel(-1)
    return Model(path)


def prewarm_models(_process):
    for path in language_models().values():
        load_model(path)


class LocalSTT(stt.STT):
    def __init__(self, language, model_path):
        super().__init__(capabilities=stt.STTCapabilities(streaming=True, interim_results=True,
                                                        offline_recognize=False, manual_flush=True))
        self.language = language
        self.model_path = model_path

    @property
    def provider(self):
        return 'vosk'

    @property
    def model(self):
        return Path(self.model_path).name

    async def _recognize_impl(self, buffer, *, language=NOT_GIVEN, conn_options=DEFAULT_API_CONNECT_OPTIONS):
        raise NotImplementedError('Use streaming recognition')

    def stream(self, *, language=NOT_GIVEN, conn_options=DEFAULT_API_CONNECT_OPTIONS):
        return LocalStream(stt=self, conn_options=conn_options, sample_rate=RATE)


class LocalStream(stt.SpeechStream):
    async def _run(self):
        from vosk import KaldiRecognizer
        backend = self._stt
        model = await asyncio.to_thread(load_model, backend.model_path)
        recognizer = await asyncio.to_thread(KaldiRecognizer, model, RATE)
        buffer = bytearray()
        last_partial = ''
        speaking = False

        def decode(pcm, flush):
            finalized = recognizer.AcceptWaveform(pcm) if pcm else False
            if flush:
                result = recognizer.Result() if finalized else recognizer.FinalResult()
                recognizer.Reset()
                return True, json.loads(result).get('text', '')
            if finalized:
                return True, json.loads(recognizer.Result()).get('text', '')
            return False, json.loads(recognizer.PartialResult()).get('partial', '')

        async for item in self._input_ch:
            flush = isinstance(item, self._FlushSentinel)
            if isinstance(item, rtc.AudioFrame):
                buffer.extend(item.data.cast('B'))
            if len(buffer) < BLOCK_BYTES and not flush:
                continue
            final, text = await asyncio.to_thread(decode, bytes(buffer), flush)
            buffer.clear()
            if text and not speaking:
                self._event_ch.send_nowait(stt.SpeechEvent(type=stt.SpeechEventType.START_OF_SPEECH))
                speaking = True
            if text and (final or text != last_partial):
                self._event_ch.send_nowait(stt.SpeechEvent(
                    type=stt.SpeechEventType.FINAL_TRANSCRIPT if final else stt.SpeechEventType.INTERIM_TRANSCRIPT,
                    alternatives=[stt.SpeechData(language=backend.language, text=text)]))
            if final and speaking:
                self._event_ch.send_nowait(stt.SpeechEvent(type=stt.SpeechEventType.END_OF_SPEECH))
                speaking = False
            last_partial = '' if final else text

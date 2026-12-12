"""A real dispatch + WebRTC media round trip; only the three AI providers are synthetic.
Run with LIVEKIT_TEST_BINARY pointing to the production-compatible livekit-server executable.
"""
import asyncio
import base64
import io
import json
import math
import os
from pathlib import Path
import secrets
import signal
import socket
import struct
import sys
import tempfile
import unittest
import uuid
import wave

import aiohttp
from aiohttp import web
from livekit import rtc


HERE = Path(__file__).resolve().parent
QUESTION = 'What is a Nostr relay?'
ANSWER = 'A relay carries signed events.'
REFERENCE = {'id': 'nip-01', 'title': 'NIP-01', 'url': 'https://github.com/nostr-protocol/nips/blob/master/01.md', 'version': 'test', 'text': 'A relay carries signed events.', 'updatedAt': '2026-01-01'}


def free_port(kind=socket.SOCK_STREAM):
    with socket.socket(type=kind) as sock:
        sock.bind(('127.0.0.1', 0))
        return sock.getsockname()[1]


def samples(n):
    return b''.join(struct.pack('<h', int(5000 * math.sin(i * 0.1))) for i in range(n))


@unittest.skipUnless(os.getenv('LIVEKIT_TEST_BINARY'), 'requires disposable local livekit-server')
class LiveVoiceTest(unittest.IsolatedAsyncioTestCase):
    async def test_text_to_voice_to_text(self):
        await self.exercise('pipeline')

    async def test_native_realtime_voice_with_grounding(self):
        await self.exercise('realtime')

    async def exercise(self, mode):
        with tempfile.TemporaryDirectory() as directory:
            self.addAsyncCleanup(self.stop_processes)
            self.processes = []
            self.logs = []
            api_port, sfu_port, worker_port, tcp_port = [free_port() for _ in range(4)]
            secret = secrets.token_urlsafe(36)
            http_api = f'http://127.0.0.1:{api_port}'
            sdk_url = f'ws://127.0.0.1:{sfu_port}'
            logs_dir = Path(directory)
            config = logs_dir / 'livekit.yaml'
            config.write_text(f'''port: {sfu_port}
bind_addresses: [127.0.0.1]
keys: {{smokekey: {secret}}}
rtc:
  tcp_port: {tcp_port}
  udp_port: {free_port(socket.SOCK_DGRAM)}
  node_ip: 127.0.0.1
  enable_loopback_candidate: true
  interfaces: {{includes: [lo, lo0]}}
logging: {{level: error}}
''')
            try:
                async with asyncio.timeout(100), aiohttp.ClientSession() as client:
                    self.prompts = []
                    self.sent_audio = asyncio.Event()
                    self.question = QUESTION
                    self.tts_requests = 0
                    self.realtime_events = []
                    fixtures = web.Application()
                    fixtures.router.add_get('/listen', self.transcribe)
                    fixtures.router.add_get('/v1/realtime', self.realtime)
                    fixtures.router.add_post('/v1/chat/completions', self.respond)
                    fixtures.router.add_post('/v1/audio/speech', self.synthesize)
                    runner = web.AppRunner(fixtures, access_log=None)
                    await runner.setup()
                    self.addAsyncCleanup(runner.cleanup)
                    fixture_port = free_port()
                    await web.TCPSite(runner, '127.0.0.1', fixture_port).start()
                    fx = f'http://127.0.0.1:{fixture_port}'
                    env = {**os.environ, 'LIVEKIT_URL': sdk_url, 'LIVEKIT_API_KEY': 'smokekey', 'LIVEKIT_API_SECRET': secret,
                        'ASSISTANT_API_URL': http_api, 'ASSISTANT_ENABLED': 'true', 'ASSISTANT_VOICE_ENABLED': 'true',
                        'ASSISTANT_LIVEKIT_URL': sdk_url, 'ASSISTANT_LIVEKIT_API_KEY': 'smokekey', 'ASSISTANT_LIVEKIT_API_SECRET': secret,
                        'ASSISTANT_HOST': '127.0.0.1', 'ASSISTANT_PORT': str(api_port), 'ASSISTANT_WIDGET_ORIGIN': http_api,
                        'ASSISTANT_VOICE_MICRO_USD_PER_MINUTE': '0', 'ASSISTANT_WORKER_SECRET': secrets.token_urlsafe(36), 'ASSISTANT_ADMIN_SECRET': secrets.token_urlsafe(36),
                        'ASSISTANT_STATE_DB': str(logs_dir / 'stats.sqlite'), 'ASSISTANT_WORKER_BIND': '127.0.0.1',
                        'ASSISTANT_WORKER_PORT': str(worker_port), 'ASSISTANT_LLM_MODEL': 'fixture', 'ASSISTANT_TTS_VOICE': 'fixture',
                        'ASSISTANT_STT_PROVIDER': 'deepgram', 'ASSISTANT_STT_MODEL': 'nova-3', 'ASSISTANT_STT_BASE_URL': fx + '/listen',
                        'ASSISTANT_STT_API_KEY': 'fixture', 'ASSISTANT_TURN_DETECTOR': 'stt', 'ASSISTANT_TTS_MODEL': 'fixture',
                        'ASSISTANT_TTS_BASE_URL': fx + '/v1', 'ASSISTANT_TTS_API_KEY': 'fixture', 'ASSISTANT_LLM_BASE_URL': fx + '/v1',
                        'ASSISTANT_REALTIME_MODEL':'gpt-realtime', 'ASSISTANT_REALTIME_VOICE':'fixture', 'ASSISTANT_REALTIME_API_KEY':'fixture',
                        'ASSISTANT_REALTIME_BASE_URL':fx + '/v1', 'ASSISTANT_LLM_API_KEY': 'fixture', 'ASSISTANT_VOICE_MODE': mode, 'LIVEKIT_AGENTS_PRELOAD_LOCAL_INFERENCE': '0',
                        'OTEL_SDK_DISABLED': 'true', 'OMP_NUM_THREADS': '1', 'NO_PROXY': '127.0.0.1,localhost'}
                    await self.spawn(logs_dir, env, os.environ['LIVEKIT_TEST_BINARY'], '--config', str(config))
                    await self.ready(client, f'http://127.0.0.1:{sfu_port}/')
                    # Only substitute the corpus; API routing, leases, grants, sessions, budgets,
                    # provider clients, agent registration and live media are production code.
                    node = "import {configFrom} from './config.mjs'; import {createAssistant} from './server.mjs'; const config=configFrom(); const app=createAssistant({config,retrieve:()=>[" + json.dumps(REFERENCE) + "]}); app.server.listen(config.port,config.host);"
                    await self.spawn(logs_dir, env, 'node', '--input-type=module', '-e', node, cwd=HERE.parent / 'api')
                    await self.ready(client, http_api + '/healthz')
                    await self.spawn(logs_dir, env, sys.executable, 'worker.py', 'start', cwd=HERE)
                    await self.ready(client, f'http://127.0.0.1:{worker_port}/')
                    headers = {'Origin': http_api}
                    async def post(path, data):
                        async with client.post(http_api + '/api/assistant/' + path, json=data, headers=headers) as resp:
                            self.assertLess(resp.status, 300, f'{path}: {resp.status}')
                            return await resp.text()
                    headers['Authorization'] = 'Bearer ' + json.loads(await post('sessions', {}))['token']
                    await post('chat', {'text': 'Please explain the protocol.', 'requestId':str(uuid.uuid4())})
                    grant = json.loads(await post('voice', {}))
                    room = rtc.Room()
                    self.addAsyncCleanup(room.disconnect)
                    received_audio = asyncio.Event()
                    refs = []
                    collector_tasks = set()
                    async def hear(track):
                        stream = rtc.AudioStream(track)
                        try:
                            async for event in stream:
                                if max(event.frame.data, default=0) > 100:
                                    received_audio.set()
                                    return
                        finally:
                            await stream.aclose()
                    def watch(coro):
                        task = asyncio.create_task(coro)
                        collector_tasks.add(task)
                        task.add_done_callback(collector_tasks.discard)
                    @room.on('track_subscribed')
                    def audio(track, _, person):
                        if person.identity == grant['agentIdentity'] and track.kind == rtc.TrackKind.KIND_AUDIO:
                            watch(hear(track))
                    async def read_refs(reader):
                        refs.extend(json.loads(await reader.read_all())['sources'])
                    room.register_text_stream_handler('nostr-ai.sources', lambda reader, _: watch(read_refs(reader)))
                    transcriptions = []
                    async def read_transcription(reader, identity):
                        transcriptions.append((identity, await reader.read_all()))
                    room.register_text_stream_handler('lk.transcription', lambda reader, identity: watch(read_transcription(reader, identity)))
                    await room.connect(grant['url'], grant['token'])
                    source = rtc.AudioSource(48000, 1)
                    self.addAsyncCleanup(source.aclose)
                    track = rtc.LocalAudioTrack.create_audio_track('microphone', source)
                    await room.local_participant.publish_track(track, rtc.TrackPublishOptions(source=rtc.TrackSource.SOURCE_MICROPHONE))
                    frame = rtc.AudioFrame(samples(960), 48000, 1, 960)
                    while not self.sent_audio.is_set():
                        await source.capture_frame(frame)
                    # Keep the real input flowing through end-of-utterance and playout.
                    silent = rtc.AudioFrame.create(48000, 1, 960)
                    while not received_audio.is_set():
                        await source.capture_frame(silent)
                    while True:
                        async with client.get(http_api + '/api/assistant/history', headers=headers) as response:
                            history = (await response.json())['messages']
                        if any(item['role'] == 'user' and QUESTION in item['content'] for item in history):
                            break
                        await asyncio.sleep(.1)
                    self.assertEqual(history[-1]['content'], ANSWER)
                    self.assertTrue(any(ref['url'] == REFERENCE['url'] for ref in refs))
                    self.assertTrue(any(QUESTION in content for _,content in transcriptions))
                    self.assertTrue(any(ANSWER in content for _,content in transcriptions))
                    if mode == 'realtime':
                        self.assertTrue(any(e['type'] == 'input_audio_buffer.append' for e in self.realtime_events))
                        records = [e['item'] for e in self.realtime_events if e['type'] == 'conversation.item.create']
                        reference = next(item for item in records if REFERENCE['url'] in json.dumps(item))
                        self.assertEqual(reference['role'], 'user')
                        self.assertIn('Please explain the protocol.', json.dumps(records))
                        self.assertEqual(sum(e['type']=='response.create' for e in self.realtime_events), 1)
                        settings = [e['session'] for e in self.realtime_events if e['type'] == 'session.update']
                        self.assertTrue(any(isinstance(e.get('max_output_tokens'),int) for e in settings))
                    else:
                        self.assertEqual(self.tts_requests, 1)
                        self.assertIn('Please explain the protocol.', self.prompts[1])
                        self.assertIn(REFERENCE['url'], self.prompts[1])
                        # Resume the RTC transport and interrupt an audible second reply through
                        # the real public API. The microphone-only visitor cannot publish data.
                        resumed = asyncio.Event()
                        room.on('reconnected', resumed.set)
                        await room.simulate_scenario(rtc.SimulateScenarioKind.SIMULATE_SIGNAL_RECONNECT)
                        await asyncio.wait_for(resumed.wait(), 15)
                        self.question = 'Please give a longer answer.'
                        self.sent_audio.clear()
                        while not self.sent_audio.is_set():
                            await source.capture_frame(frame)
                        peer = room.remote_participants[grant['agentIdentity']]
                        while peer.attributes.get('lk.agent.state') != 'speaking':
                            await source.capture_frame(silent)
                        await post('interrupt', {})
                        async with asyncio.timeout(4):
                            while peer.attributes.get('lk.agent.state') == 'speaking':
                                await asyncio.sleep(.03)
                    await room.disconnect()
                    async with client.delete(http_api + '/api/assistant/voice', headers=headers) as resp:
                        self.assertEqual(resp.status, 204)
                    await post('chat', {'text':'Continue from the voice answer.', 'requestId':str(uuid.uuid4())})
                    self.assertIn(QUESTION, self.prompts[-1])
            finally:
                await self.stop_processes()

    async def stop_processes(self):
        for p in reversed(self.processes):
            if p.returncode is None:
                try:
                    os.killpg(p.pid, signal.SIGTERM)
                    await asyncio.wait_for(p.wait(), 4)
                except TimeoutError:
                    os.killpg(p.pid, signal.SIGKILL)
                    await p.wait()
                except ProcessLookupError:
                    pass
        self.processes.clear()
        for f in self.logs:
            f.close()
        self.logs.clear()

    async def spawn(self, directory, env, *args, cwd=None):
        log_dir = Path(os.getenv('ASSISTANT_TEST_LOG_DIR', str(directory)))
        logfile = open(log_dir / f'process-{len(self.logs)}.log', 'w+')
        self.logs.append(logfile)
        proc = await asyncio.create_subprocess_exec(*args, cwd=cwd, env=env, start_new_session=True, stdout=logfile, stderr=logfile)
        self.processes.append(proc)

    async def ready(self, client, url):
        while True:
            for proc in self.processes:
                self.assertIsNone(proc.returncode, 'Local integration process exited')
            try:
                async with client.get(url, timeout=aiohttp.ClientTimeout(total=1)) as r:
                    if r.status == 200:
                        return
            except (aiohttp.ClientError, TimeoutError):
                pass
            await asyncio.sleep(.2)

    async def transcribe(self, req):
        ws = web.WebSocketResponse()
        await ws.prepare(req)
        async for msg in ws:
            if msg.type == aiohttp.WSMsgType.BINARY and not self.sent_audio.is_set():
                if max(memoryview(msg.data).cast('h'), default=0) < 100:
                    continue
                self.sent_audio.set()
                await ws.send_json({'type':'SpeechStarted'})
                await ws.send_json({'type':'Results','metadata':{'request_id':'fixture'},'is_final':True,'speech_final':True,
                    'channel':{'alternatives':[{'transcript':self.question,'confidence':1.0,'words':[]}]}})
        return ws

    async def respond(self, req):
        data = await req.json()
        self.prompts.append(json.dumps(data['messages']))
        chunk = {'id':'fixture','object':'chat.completion.chunk','created':1,'model':'fixture','choices':[{'index':0,'delta':{'role':'assistant','content':ANSWER},'finish_reason':None}]}
        return web.Response(text='data: ' + json.dumps(chunk) + '\n\ndata: [DONE]\n\n', content_type='text/event-stream')

    async def synthesize(self, req):
        self.tts_requests += 1
        audio = io.BytesIO()
        with wave.open(audio, 'wb') as f:
            f.setnchannels(1)
            f.setsampwidth(2)
            f.setframerate(24000)
            f.writeframes(samples(24000 * (10 if self.tts_requests > 1 else 1)))
        return web.Response(body=audio.getvalue(), content_type='audio/wav')

    async def realtime(self, req):
        ws = web.WebSocketResponse()
        await ws.prepare(req)
        async def send(kind, **fields):
            await ws.send_json({'type':kind,'event_id':str(uuid.uuid4()),**fields})
        async for msg in ws:
            if msg.type != aiohttp.WSMsgType.TEXT:
                continue
            e = msg.json()
            # The test observes packet types, user-role references, generation caps and
            # text history. Audio frames are consumed without retaining their payload.
            self.realtime_events.append(e if e['type'] != 'input_audio_buffer.append' else {'type':e['type']})
            if e['type'] == 'conversation.item.create':
                await send('conversation.item.added',item=e['item'],previous_item_id=e.get('previous_item_id'))
            elif e['type'] == 'conversation.item.delete':
                await send('conversation.item.deleted',item_id=e['item_id'])
            elif e['type'] == 'input_audio_buffer.commit':
                item = {'type':'message','id':'audio-'+str(uuid.uuid4()),'role':'user','content':[{'type':'input_audio','transcript':None}]}
                await send('input_audio_buffer.committed',item_id=item['id'],previous_item_id=None)
                await send('conversation.item.added',item=item,previous_item_id=None)
            elif e['type'] == 'response.create':
                await self.realtime_reply(send, e['response'].get('metadata',{}))
        return ws

    async def realtime_reply(self, send, metadata):
        response_id = 'response-' + str(uuid.uuid4())
        item_id = 'reply-' + str(uuid.uuid4())
        response = {'id':response_id,'metadata':metadata,'status':'in_progress','object':'realtime.response','output':[]}
        item = {'id':item_id,'type':'message','role':'assistant','status':'in_progress','content':[]}
        part = {'type':'audio','transcript':''}
        ids = {'response_id':response_id,'item_id':item_id,'content_index':0,'output_index':0}
        await send('response.created',response=response)
        await send('response.output_item.added',response_id=response_id,output_index=0,item=item)
        await send('conversation.item.added',item=item,previous_item_id=None)
        await send('response.content_part.added', **ids, part=part)
        await send('response.output_audio_transcript.delta', **ids, delta=ANSWER)
        await send('response.output_audio.delta', **ids, delta=base64.b64encode(samples(24000)).decode())
        await send('response.output_audio.done', **ids)
        part['transcript'] = ANSWER
        item.update(status='completed',content=[part])
        response.update(status='completed',output=[item])
        await send('response.content_part.done', **ids, part=part)
        await send('response.output_item.done',response_id=response_id,output_index=0,item=item)
        await send('response.done',response=response)

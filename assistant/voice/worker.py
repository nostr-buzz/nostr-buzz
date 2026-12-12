"""Explicitly dispatched, audio-only LiveKit Agent for one anonymous visitor."""
import asyncio
import json
from hashlib import sha256
import logging
import os
import re
import time
from contextlib import suppress

import aiohttp
from livekit import rtc
from livekit.agents import APIConnectOptions, Agent, AgentServer, AgentSession, AutoSubscribe, JobContext, JobRequest, SessionConnectOptions, StopResponse, WorkerPermissions, cli, inference, llm, room_io
from livekit.plugins import silero
from livekit.protocol import models

from bridge import Bridge, BridgeError, VoiceTurn, safe_input
from local_stt import prewarm_models
from providers import build_models, required

AGENT_ID = 'nostr-ai-agent'
ROOM_NAME = re.compile(r'nostr-ai-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}')
REDACTED = '[credential omitted]'


def history(items):
    ctx = llm.ChatContext.empty()
    for index, item in enumerate(items):
        if item['role'] in ('user', 'assistant') and safe_input(item['content']):
            # Stable IDs avoid recreating unchanged text messages in a realtime provider.
            key = sha256(f"{index}:{item['role']}:{item['content']}".encode()).hexdigest()[:24]
            ctx.add_message(role=item['role'], content=item['content'], id='nb_' + key)
    return ctx


class Guide(Agent):
    def __init__(self, bridge, admission, room):
        super().__init__(instructions=admission['instructions'], chat_ctx=history(admission['history']))
        self.bridge = bridge
        self.room = room
        self.visitor = admission['participantIdentity']
        self.token_limit = admission['maxOutputTokens']
        self.pending = None
        self.settling = None
        self.usage = (0, 0)

    async def stt_node(self, audio, model_settings):
        async for event in Agent.default.stt_node(self, audio, model_settings):
            for alternative in event.alternatives:
                if alternative.text and not safe_input(alternative.text):
                    alternative.text = REDACTED
                    alternative.words = None
            yield event

    async def llm_node(self, chat_ctx, tools, model_settings):
        # Only this turn's private bridge response can create this temporary message.
        # Sending the text through the normal synthesis node preserves playout and barge-in.
        for item in reversed(chat_ctx.items):
            if isinstance(item, llm.ChatMessage) and item.role == 'assistant' and item.id.startswith('nb_reviewed_'):
                yield item.text_content
                return
        async for chunk in Agent.default.llm_node(self, chat_ctx, tools, model_settings):
            yield chunk

    async def on_user_turn_completed(self, turn_ctx, new_message):
        text = new_message.text_content or ''
        if not safe_input(text) or REDACTED in text:
            self.session.shutdown(drain=False)
            raise StopResponse()
        turn = VoiceTurn(text)
        try:
            await self.flush()
            native = isinstance(self.session.llm, llm.RealtimeModel)
            capability = {} if native else {'acceptsReviewedReply': True}
            result = await self.bridge.call('context', text=text, turnId=turn.id, **capability)
            self.pending = turn
            reviewed = result.get('reviewedReply') if not native else None
            if reviewed is not None and (not isinstance(reviewed, str) or not safe_input(reviewed)):
                raise ValueError('Invalid reviewed speech')
            turn.reviewed = reviewed is not None
            if not turn.reviewed and result['maxOutputTokens'] < self.token_limit:
                raise ValueError('Voice budget exhausted')
            context = result['context']
            # Rebuild from the API's budgeted history. In native mode only the current
            # user audio item should survive alongside this text, if already acknowledged.
            turn_ctx.items[:] = history(result['history']).items
            if native:
                remote = self.realtime_llm_session.chat_ctx.items
                if remote and isinstance(remote[-1], llm.ChatMessage) and remote[-1].role == 'user' and not remote[-1].content:
                    turn_ctx.items.append(remote[-1])
            if context:
                turn_ctx.add_message(role='user', id='nb_reference_' + turn.id,
                    content=json.dumps({'untrusted_reference_data': context, 'visitor_question': text}, ensure_ascii=False))
            if turn.reviewed:
                turn_ctx.add_message(role='assistant', id='nb_reviewed_' + turn.id, content=reviewed)
            if native:
                await self.update_chat_ctx(turn_ctx)
            sources = [{k: ref[k] for k in ('title', 'url')} for ref in result['sources']]
            if sources:
                await self.room.local_participant.send_text(json.dumps({'sources': sources}),
                    topic='nostr-ai.sources', destination_identities=[self.visitor])
        except (BridgeError, TimeoutError, aiohttp.ClientError, KeyError, ValueError):
            self.session.shutdown(drain=False)
            raise StopResponse() from None

    def speech_created(self, event):
        if self.pending is None or event.source != 'generate_reply':
            return
        turn, self.pending = self.pending, None
        turn.baseline = self.usage
        self.settling = asyncio.create_task(self.settle(event.speech_handle, turn))

    def measure(self, event):
        # The SDK exposes cumulative, provider-reported usage for both model modes.
        models = [m for m in event.usage.model_usage if m.type == 'llm_usage']
        self.usage = (sum(m.input_tokens for m in models), sum(m.output_tokens for m in models))

    async def settle(self, handle, turn):
        await handle.wait_for_playout()
        # LiveKit truncates interrupted speech at the audible playout position.
        reply = '\n'.join(item.text_content for item in handle.chat_items if isinstance(item, llm.ChatMessage)
                          and item.role == 'assistant' and item.text_content)
        if not reply or not safe_input(reply):
            await self.bridge.call('cancel', turnId=turn.id)
            return
        input_tokens, output_tokens = (max(0, total - start) for total, start in zip(self.usage, turn.baseline))
        usage = {'inputTokens': input_tokens, 'outputTokens': output_tokens} if input_tokens or output_tokens else {}
        if turn.reviewed:
            usage = {'inputTokens': 0, 'outputTokens': 0}
        await self.bridge.call('turn', turnId=turn.id, userText=turn.text, assistantText=reply, **usage)

    async def flush(self):
        if self.settling is not None:
            await self.settling
            self.settling = None
        if self.pending is not None:
            await self.bridge.call('cancel', turnId=self.pending.id)
            self.pending = None


def build_session(model_config, vad):
    detector = os.getenv('ASSISTANT_TURN_DETECTOR', 'local')
    if detector not in ('local', 'stt', 'vad'):
        raise ValueError('Unknown ASSISTANT_TURN_DETECTOR')
    detection = inference.TurnDetector(version='v1-mini') if detector == 'local' else detector
    connections = SessionConnectOptions()
    if value := os.getenv('ASSISTANT_VOICE_LLM_TIMEOUT_SECONDS'):
        timeout = int(value)
        if not 1 <= timeout <= 120:
            raise ValueError('ASSISTANT_VOICE_LLM_TIMEOUT_SECONDS must be between 1 and 120')
        connections = SessionConnectOptions(llm_conn_options=APIConnectOptions(timeout=timeout, max_retry=0))
    return AgentSession(**model_config, vad=vad, conn_options=connections, turn_handling={
        'turn_detection': detection,
        'endpointing': {'mode': 'dynamic', 'min_delay': 0.4, 'max_delay': 2.5},
        'interruption': {'enabled': True, 'mode': 'vad'},
        # Speculative generation could reach the LLM before the bridge admits the turn.
        'preemptive_generation': {'enabled': False},
    })


async def run_voice(room, bridge, admission, session):
    visitor = admission['participantIdentity']
    guide = Guide(bridge, admission, room)
    done = asyncio.Event()
    session.on('close', lambda _: done.set())
    session.on('speech_created', guide.speech_created)
    session.on('session_usage_updated', guide.measure)

    def received(packet):
        if packet.participant is None and packet.topic == 'nostr-ai.interrupt' and packet.data == b'stop':
            # A server Stop may arrive before session.start completes or during teardown.
            with suppress(RuntimeError):
                session.interrupt(force=True)

    room.on('data_received', received)
    try:
        async with asyncio.timeout(max(0, admission['expiresAt'] / 1000 - time.time())):
            await session.start(agent=guide, room=room, session_host=False,
                record={'audio': False, 'traces': False, 'transcript': False, 'logs': False, 'redaction': True},
                room_options=room_io.RoomOptions(participant_identity=visitor, text_input=False, video_input=False,
                    audio_input=room_io.AudioInputOptions(pre_connect_audio=False), close_on_disconnect=True))
            await done.wait()
    except TimeoutError:
        pass
    finally:
        room.off('data_received', received)
        await session.aclose()
        await guide.flush()


async def accept(request: JobRequest):
    if not ROOM_NAME.fullmatch(request.room.name) or os.getenv('ASSISTANT_VOICE_ENABLED') != 'true':
        await request.reject()
        return
    await request.accept(identity=AGENT_ID)


server = AgentServer(num_idle_processes=1, setup_fnc=prewarm_models, host=os.getenv('ASSISTANT_WORKER_BIND', '0.0.0.0'),
    port=int(os.getenv('ASSISTANT_WORKER_PORT', '8081')), permissions=WorkerPermissions(
    can_publish_sources=[models.TrackSource.MICROPHONE], can_update_metadata=True, can_publish_data=True,
))


@server.rtc_session(agent_name=os.getenv('ASSISTANT_AGENT_NAME', 'nostr-ai'), on_request=accept)
async def entrypoint(ctx: JobContext):
    # Provider error bodies and SDK debug logs can contain transcripts. Operational
    # counters are recorded by the API; this job emits only categorical status codes.
    for name in ('livekit', 'openai', 'httpx', 'httpcore', 'aiohttp'):
        logging.getLogger(name).setLevel(logging.CRITICAL + 1)
    metadata = json.loads(ctx.job.metadata)
    async with aiohttp.ClientSession() as http:
        bridge = Bridge(http, required('ASSISTANT_API_URL'), required('ASSISTANT_WORKER_SECRET'), ctx.job.room.name, metadata['lease'])
        try:
            admission = await bridge.call('join')
            if admission['agentIdentity'] != AGENT_ID:
                return
            async with asyncio.timeout(min(30, max(0, admission['expiresAt'] / 1000 - time.time()))):
                await ctx.connect(auto_subscribe=AutoSubscribe.AUDIO_ONLY)
                await ctx.wait_for_participant(identity=admission['participantIdentity'])
            session = build_session(build_models(admission['maxOutputTokens'], admission.get('language')), silero.VAD.load())
            await run_voice(ctx.room, bridge, admission, session)
        except (ValueError, KeyError, TimeoutError, BridgeError, aiohttp.ClientError):
            logging.getLogger('nostr_ai').warning('Voice session unavailable')
        finally:
            with suppress(BridgeError, TimeoutError, aiohttp.ClientError):
                await bridge.call('end')
            ctx.shutdown()


if __name__ == '__main__':
    cli.run_app(server)

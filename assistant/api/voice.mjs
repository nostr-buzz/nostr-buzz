import { AccessToken, DataPacket_Kind, RoomAgentDispatch, RoomServiceClient, TrackSource } from 'livekit-server-sdk';

export function voiceBackend(config) {
  const host = config.lkInternal || config.lkUrl.replace(/^ws/u, 'http');
  const rooms = new RoomServiceClient(host, config.lkKey, config.lkSecret, { requestTimeout: 6 });
  return {
    async create({ room, lease, participantIdentity, expiresAt }) {
      // Dispatch credentials only go over the server channel. A visitor's JWT is readable by the visitor.
      await rooms.createRoom({
        name: room,
        maxParticipants: 2,
        emptyTimeout: 30,
        departureTimeout: 10,
        agents: [new RoomAgentDispatch({ agentName: config.agentName, metadata: JSON.stringify({ lease }) })],
      });
      const grant = new AccessToken(config.lkKey, config.lkSecret, {
        identity: participantIdentity,
        ttl: Math.max(1, Math.min(60, Math.ceil((expiresAt - Date.now()) / 1000))),
      });
      grant.addGrant({
        roomJoin: true,
        room,
        canSubscribe: true,
        canPublish: true,
        canPublishSources: [TrackSource.MICROPHONE],
        canPublishData: false,
        canUpdateOwnMetadata: false,
        canSubscribeMetrics: false,
      });
      return {
        url: config.lkUrl,
        token: await grant.toJwt(),
        expiresAt,
        participantIdentity,
        agentIdentity: 'nostr-ai-agent',
      };
    },
    async interrupt(room) {
      await rooms.sendData(room, Buffer.from('stop'), DataPacket_Kind.RELIABLE, { topic: 'nostr-ai.interrupt' });
    },
    async close(room) {
      await rooms.deleteRoom(room);
    },
  };
}

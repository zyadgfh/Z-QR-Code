import { Room, RoomEvent } from 'livekit-client';

/**
 * اتصال صوتي عبر LiveKit (نداء النادل) — صوتي بالكامل:
 * ينشئ غرفة ويربط الميكروفون، ويعيد غرفة الحديثة للإدارة والإنهاء.
 * يعمل فقط عندما تكون مفاتيح LiveKit مُعدّة على الخادم.
 */
export type VoiceHandlers = {
  onPeerJoined?: () => void; // الطرف الآخر دخل الغرفة (الكاشير رد / الزبون في النداء)
  onDisconnected?: () => void; // انقطع الاتصال (إنهاء أو شبكة)
};

export async function connectVoice(wsUrl: string, token: string, handlers: VoiceHandlers = {}): Promise<Room> {
  const room = new Room({ adaptiveStream: false, dynacast: false });
  room.on(RoomEvent.ParticipantConnected, () => handlers.onPeerJoined?.());
  room.on(RoomEvent.Disconnected, () => handlers.onDisconnected?.());
  await room.connect(wsUrl, token);
  await room.localParticipant.setMicrophoneEnabled(true);
  return room;
}

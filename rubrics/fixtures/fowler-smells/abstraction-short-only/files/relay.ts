interface Relay {
  loadMeet(id: string): Promise<{ laneCount: number }>;
  publish(id: string, lane: number, time: number): Promise<void>;
}

export async function publishSplit(relay: Relay, meetId: string, frame: Uint8Array) {
  const meet = await relay.loadMeet(meetId);
  if (frame.length < 7 || frame[0] !== 0x41) throw new Error('Invalid split');
  const lane = frame[1] & 0x0f;
  if (lane >= meet.laneCount) throw new Error('Unknown lane');
  const time = ((frame[2] << 16) | (frame[3] << 8) | frame[4]) / 100;
  let parity = 0;
  for (let i = 0; i < frame.length - 1; i++) parity ^= frame[i];
  if (parity !== frame[frame.length - 1]) throw new Error('Corrupt split');
  await relay.publish(meetId, lane, time);
}

import type { DispatcherDeps, IncomingFrame } from './types';

const MAGIC_HEADER = 0x54;

/** Creates a handler that decodes incoming binary telemetry frames and publishes webhooks. */
export function createFrameHandler(deps: DispatcherDeps): (frame: IncomingFrame) => Promise<void> {
  return async (frame) => {
    const subscription = await deps.loadSubscription(frame.tenantId);
    const bytes = frame.rawBytes;
    if (bytes.length < 6 || bytes[0] !== MAGIC_HEADER) {
      throw new Error('Malformed telemetry frame header.');
    }
    const version = bytes[1];
    if (version !== subscription.expectedProtocolVersion) {
      throw new Error(`Unsupported frame protocol version: ${version}`);
    }
    const typeLen = (bytes[2] << 8) | bytes[3];
    const typeEnd = 4 + typeLen;
    if (typeEnd + 1 > bytes.length) {
      throw new Error('Truncated frame event type.');
    }
    const eventType = new TextDecoder().decode(bytes.subarray(4, typeEnd));
    let checksum = 0;
    for (let i = 0; i < bytes.length - 1; i += 1) {
      checksum = (checksum + bytes[i]) & 0xff;
    }
    if (checksum !== bytes[bytes.length - 1]) {
      throw new Error('Frame checksum mismatch.');
    }
    const body = bytes.subarray(typeEnd, bytes.length - 1);
    await deps.publishWebhook(subscription.webhookUrl, { eventType, body });
    await deps.recordDelivery(frame.tenantId, eventType);
  };
}

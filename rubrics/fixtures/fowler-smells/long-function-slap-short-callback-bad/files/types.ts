export interface IncomingFrame {
  readonly tenantId: string;
  readonly rawBytes: Uint8Array;
}

export interface SubscriptionRecord {
  readonly tenantId: string;
  readonly expectedProtocolVersion: number;
  readonly webhookUrl: string;
}

export interface FramePayload {
  readonly eventType: string;
  readonly body: Uint8Array;
}

export interface DispatcherDeps {
  loadSubscription(tenantId: string): Promise<SubscriptionRecord>;
  publishWebhook(url: string, payload: FramePayload): Promise<void>;
  recordDelivery(tenantId: string, eventType: string): Promise<void>;
}

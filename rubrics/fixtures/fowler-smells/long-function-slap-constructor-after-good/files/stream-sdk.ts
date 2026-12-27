export interface StreamScope {
  readonly cluster: string;
  readonly region: string;
  readonly storage: string;
  readonly topic: string;
}

export interface StreamSpec extends StreamScope {
  readonly query: string;
}

export interface StreamClient {
  readonly __brand: 'stream-client';
  readonly endpoint: string;
}

export interface StreamHooks {
  readonly beforeCreate?: ReadonlyArray<() => Promise<void>>;
  readonly beforeUpdate?: ReadonlyArray<() => Promise<void>>;
}

export interface StreamOptions {
  readonly client: StreamClient;
  readonly hooks?: StreamHooks;
}

export function isStreamClient(value: unknown): value is StreamClient {
  return typeof value === 'object' && value !== null && (value as StreamClient).__brand === 'stream-client';
}

export abstract class ManagedStreamBase {
  readonly logicalName: string;
  readonly spec: StreamSpec;
  readonly options: StreamOptions;

  constructor(logicalName: string, spec: StreamSpec, options: StreamOptions) {
    this.logicalName = logicalName;
    this.spec = spec;
    this.options = options;
  }

  static serializeSpec(logicalName: string, spec: StreamSpec): Promise<Record<string, unknown>> {
    return Promise.resolve({ logicalName, ...spec });
  }
}

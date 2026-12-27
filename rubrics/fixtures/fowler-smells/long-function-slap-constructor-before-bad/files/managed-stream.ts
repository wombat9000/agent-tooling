import {
  isStreamClient,
  ManagedStreamBase,
  type StreamClient,
  type StreamOptions,
  type StreamScope,
  type StreamSpec,
} from './stream-sdk';

const SLUG_RE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const tokenSymbol = Symbol('StreamAccessToken');
const activeTokens = new WeakSet<StreamAccessToken>();

export interface StreamAccessToken {
  readonly [tokenSymbol]: true;
  readonly kind: 'stream-read';
  readonly source: ManagedStream;
  readonly logicalName: string;
  readonly scope: Readonly<StreamScope>;
  readonly client: StreamClient;
}

function requireNonBlank(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error('Expected a known, nonblank stream scope and query.');
  }
  return value;
}

/** A managed stream resource that issues scoped read tokens for its declared routing. */
export class ManagedStream extends ManagedStreamBase {
  readonly grantRead: () => StreamAccessToken;

  constructor(logicalName: string, spec: StreamSpec, opts: StreamOptions) {
    if (typeof logicalName !== 'string' || !SLUG_RE.test(logicalName)) {
      throw new Error('Invalid stream logical name.');
    }
    const client = opts?.client;
    if (!isStreamClient(client)) {
      throw new Error('An explicit stream client is required.');
    }
    const scope = Object.freeze({
      cluster: requireNonBlank(spec.cluster),
      region: requireNonBlank(spec.region),
      storage: requireNonBlank(spec.storage),
      topic: requireNonBlank(spec.topic),
    });
    const definition: StreamSpec = { ...scope, query: requireNonBlank(spec.query) };
    const verifyInputs = async () => {
      const serialized = await ManagedStreamBase.serializeSpec(logicalName, definition);
      for (const field of Object.keys(definition)) {
        requireNonBlank(serialized[field]);
      }
    };
    super(logicalName, definition, {
      ...opts,
      hooks: {
        ...opts.hooks,
        beforeCreate: [verifyInputs, ...(opts.hooks?.beforeCreate ?? [])],
        beforeUpdate: [verifyInputs, ...(opts.hooks?.beforeUpdate ?? [])],
      },
    });

    this.grantRead = () => {
      const token = Object.freeze({
        [tokenSymbol]: true,
        kind: 'stream-read',
        source: this,
        logicalName,
        scope,
        client,
      } as const);
      activeTokens.add(token);
      return token;
    };
  }

  static isAccessToken(value: unknown): value is StreamAccessToken {
    return activeTokens.has(value as StreamAccessToken);
  }
}

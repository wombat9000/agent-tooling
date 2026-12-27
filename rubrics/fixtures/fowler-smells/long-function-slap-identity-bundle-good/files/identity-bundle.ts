import {
  LifecycleHook,
  PrincipalAccount,
  PrincipalAdminBinding,
  PrincipalCredential,
  ResourceBundle,
  STREAM_READER_ROLE,
  StreamAccessBinding,
  type PrincipalAccountArgs,
  type PrincipalAdminBindingArgs,
  type ProvisionOptions,
  type RegionClient,
  type StreamTargetScope,
} from './primitives';

export interface IdentityBundleArgs {
  readonly account: Pick<PrincipalAccountArgs, 'project' | 'handle' | 'displayName'>;
  readonly keyAdmin: Pick<PrincipalAdminBindingArgs, 'member' | 'role'>;
  readonly credentials: readonly {
    readonly fingerprint: string;
    readonly publicKeyPem: string;
    readonly verifyCurrent: () => void;
  }[];
  readonly targets: readonly {
    readonly suffix: string;
    readonly scope: StreamTargetScope;
    readonly resource: unknown;
    readonly client: RegionClient;
    readonly verifyScope: () => Promise<void>;
  }[];
}

/** Provisions a principal account, admin binding, credentials, and scoped stream read bindings. */
export class IdentityBundle extends ResourceBundle {
  readonly credentials: PrincipalCredential[];
  readonly accessBindings: StreamAccessBinding[];
  readonly adminAccess: PrincipalAdminBinding;

  constructor(name: string, args: IdentityBundleArgs, opts?: ProvisionOptions) {
    super('acme:identities:IdentityBundle', name, opts);
    const { credentials, targets } = args;
    const account = new PrincipalAccount(`${name}-account`, args.account, {
      parent: this,
    });
    this.adminAccess = PrincipalAdminBinding.register(
      `${name}-key-admin`,
      {
        ...args.keyAdmin,
        principalId: account.principalId,
      },
      { parent: this },
    );

    this.credentials = credentials.map(({ fingerprint, publicKeyPem, verifyCurrent }) => {
      const credentialName = `${name}-cred-${fingerprint}`;
      const currentCheck = new LifecycleHook(`${credentialName}-current`, verifyCurrent, {
        runOnPreview: true,
      });
      return new PrincipalCredential(
        credentialName,
        {
          principalId: account.principalId,
          publicKeyPem,
        },
        {
          parent: this,
          dependsOn: [this.adminAccess, ...targets.map((target) => target.resource)],
          hooks: { beforeCreate: [currentCheck, ...targets.map((target) => target.verifyScope)] },
        },
      );
    });

    this.accessBindings = targets.map(
      ({ suffix, scope, resource, client, verifyScope }) =>
        new StreamAccessBinding(
          `${name}-${suffix}-stream-read`,
          {
            ...scope,
            role: STREAM_READER_ROLE,
            member: account.memberAddress,
          },
          {
            parent: this,
            client,
            dependsOn: [resource, ...this.credentials],
            hooks: { beforeCreate: [verifyScope], beforeUpdate: [verifyScope] },
          },
        ),
    );
    this.finalize();
  }
}

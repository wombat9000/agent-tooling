export const STREAM_READER_ROLE = 'roles/streams.reader';

export interface RegionClient {
  readonly region: string;
}

export interface StreamTargetScope {
  readonly project: string;
  readonly region: string;
  readonly bucket: string;
  readonly streamName: string;
}

export interface ProvisionOptions {
  readonly parent?: ResourceBundle;
  readonly client?: RegionClient;
  readonly dependsOn?: readonly unknown[];
  readonly hooks?: {
    readonly beforeCreate?: ReadonlyArray<LifecycleHook | (() => Promise<void>)>;
    readonly beforeUpdate?: ReadonlyArray<LifecycleHook | (() => Promise<void>)>;
  };
}

export class LifecycleHook {
  constructor(
    readonly name: string,
    readonly run: () => void,
    readonly options: { readonly runOnPreview: boolean },
  ) {}
}

export abstract class ResourceBundle {
  constructor(readonly kind: string, readonly name: string, readonly opts?: ProvisionOptions) {}
  protected finalize(): void {}
}

export interface PrincipalAccountArgs {
  readonly project: string;
  readonly handle: string;
  readonly displayName: string;
}

export class PrincipalAccount {
  readonly principalId: string;
  readonly memberAddress: string;
  constructor(readonly name: string, readonly args: PrincipalAccountArgs, readonly opts: ProvisionOptions) {
    this.principalId = `${args.project}/${args.handle}`;
    this.memberAddress = `principal:${args.handle}@${args.project}`;
  }
}

export interface PrincipalAdminBindingArgs {
  readonly member: string;
  readonly role: string;
  readonly principalId: string;
}

export class PrincipalAdminBinding {
  static register(name: string, args: PrincipalAdminBindingArgs, opts: ProvisionOptions): PrincipalAdminBinding {
    return new PrincipalAdminBinding(name, args, opts);
  }
  constructor(readonly name: string, readonly args: PrincipalAdminBindingArgs, readonly opts: ProvisionOptions) {}
}

export class PrincipalCredential {
  constructor(
    readonly name: string,
    readonly args: { readonly principalId: string; readonly publicKeyPem: string },
    readonly opts: ProvisionOptions,
  ) {}
}

export class StreamAccessBinding {
  constructor(
    readonly name: string,
    readonly args: StreamTargetScope & { readonly role: string; readonly member: string },
    readonly opts: ProvisionOptions,
  ) {}
}

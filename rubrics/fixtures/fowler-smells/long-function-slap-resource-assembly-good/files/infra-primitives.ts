export interface ResourceOptions {
  readonly parent?: ComponentGroup;
  readonly dependsOn?: readonly unknown[];
}

export abstract class ComponentGroup {
  readonly typeToken: string;
  readonly name: string;

  constructor(typeToken: string, name: string) {
    this.typeToken = typeToken;
    this.name = name;
  }

  protected finalize(): void {}
}

export class QueueResource {
  readonly queueUrl: string;
  constructor(
    readonly name: string,
    readonly args: { readonly visibilityTimeoutSeconds: number; readonly deadLetterQueue?: string },
    readonly opts: ResourceOptions,
  ) {
    this.queueUrl = `https://queues.internal/${name}`;
  }
}

export class WorkerDeployment {
  readonly endpointUrl: string;
  constructor(
    readonly name: string,
    readonly args: { readonly image: string; readonly replicas: number; readonly queueUrl: string; readonly env: Record<string, string> },
    readonly opts: ResourceOptions,
  ) {
    this.endpointUrl = `https://workers.internal/${name}`;
  }
}

export class AlertRule {
  constructor(
    readonly name: string,
    readonly args: { readonly targetUrl: string; readonly metric: string; readonly threshold: number },
    readonly opts: ResourceOptions,
  ) {}
}

import { AlertRule, ComponentGroup, QueueResource, WorkerDeployment } from './infra-primitives';

export interface IngestionStackArgs {
  readonly environment: string;
  readonly image: string;
  readonly replicas: number;
  readonly visibilityTimeoutSeconds: number;
  readonly errorAlertThreshold: number;
}

/** Declares a queue, dead-letter queue, worker deployment, and alert rule as one cohesive component. */
export class IngestionStack extends ComponentGroup {
  readonly deadLetterQueue: QueueResource;
  readonly workQueue: QueueResource;
  readonly worker: WorkerDeployment;
  readonly errorAlert: AlertRule;

  constructor(name: string, args: IngestionStackArgs) {
    super('acme:platform:IngestionStack', name);

    this.deadLetterQueue = new QueueResource(
      `${name}-dlq`,
      { visibilityTimeoutSeconds: args.visibilityTimeoutSeconds * 2 },
      { parent: this },
    );

    this.workQueue = new QueueResource(
      `${name}-queue`,
      {
        visibilityTimeoutSeconds: args.visibilityTimeoutSeconds,
        deadLetterQueue: this.deadLetterQueue.queueUrl,
      },
      { parent: this, dependsOn: [this.deadLetterQueue] },
    );

    this.worker = new WorkerDeployment(
      `${name}-worker`,
      {
        image: args.image,
        replicas: args.replicas,
        queueUrl: this.workQueue.queueUrl,
        env: {
          APP_ENV: args.environment,
          QUEUE_URL: this.workQueue.queueUrl,
        },
      },
      { parent: this, dependsOn: [this.workQueue] },
    );

    this.errorAlert = new AlertRule(
      `${name}-error-alert`,
      {
        targetUrl: this.worker.endpointUrl,
        metric: 'worker.errors.rate',
        threshold: args.errorAlertThreshold,
      },
      { parent: this, dependsOn: [this.worker] },
    );

    this.finalize();
  }
}

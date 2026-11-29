export type TaskProgress =
  | { readonly id: string; readonly status: 'running' }
  | { readonly id: string; readonly status: 'ready'; readonly summary: string }
  | { readonly id: string; readonly status: 'failed'; readonly reason: string };

export interface TaskSource {
  readonly id: string;
  readonly payload: string;
}

export interface CacheWatcher {
  waitFor(id: string, signal: AbortSignal): Promise<string | null>;
  close(): void;
}

export interface RunnerContext {
  readonly tenantId: string;
  watchCaches(sources: readonly TaskSource[]): CacheWatcher;
  computeSummary(source: TaskSource, signal: AbortSignal): Promise<string>;
}

type ProgressReporter = (progress: TaskProgress) => void;

type TaskRun = {
  context: RunnerContext;
  callerSignal: AbortSignal;
  deadlineSignal: AbortSignal;
  signal: AbortSignal;
  watcher: CacheWatcher;
  emit: ProgressReporter;
};

const RUN_DEADLINE_MS = 60_000;

export async function runTasks(
  context: RunnerContext,
  sources: readonly TaskSource[],
  callerSignal: AbortSignal,
  emit: ProgressReporter = () => {},
): Promise<void> {
  if (!sources.length) return;
  const deadlineSignal = AbortSignal.timeout(RUN_DEADLINE_MS);
  const signal = AbortSignal.any([callerSignal, deadlineSignal]);
  const watcher = context.watchCaches(sources);
  const run: TaskRun = {
    context,
    callerSignal,
    deadlineSignal,
    signal,
    watcher,
    emit,
  };

  try {
    await Promise.all(sources.map((source) => processSource(run, source)));
  } finally {
    watcher.close();
  }
}

async function processSource(run: TaskRun, source: TaskSource): Promise<void> {
  const { context, signal, watcher, emit } = run;
  emit({ id: source.id, status: 'running' });
  try {
    const cached = await watcher.waitFor(source.id, signal);
    const summary = cached ?? (await context.computeSummary(source, signal));
    emit({ id: source.id, status: 'ready', summary });
  } catch (error) {
    if (run.callerSignal.aborted) return;
    const reason = error instanceof Error ? error.message : 'processing_failed';
    emit({ id: source.id, status: 'failed', reason });
  }
}

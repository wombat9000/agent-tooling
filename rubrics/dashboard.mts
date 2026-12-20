#!/usr/bin/env node
/**
 * Static offline HTML dashboard generator (`pnpm rubrics:dashboard`).
 * Reads snapshot JSONs from <data>/runs/*.json and authoritative rubrics/*.json
 * to build a single-file interactive HTML dashboard with inline SVG charts,
 * linter-style punch-list overviews, and Feature / Module Architecture breakdowns.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { formatThreshold } from '../skills/judge-code/scripts/cli/format-summary.mts';
import { DEFAULT_PASS_SCORE } from '../skills/judge-code/scripts/engine/types.mts';
import type { JudgeMode } from '../skills/judge-code/scripts/rubrics/types.mts';
import {
  REPO_ROOT,
  classifyCheckFailure,
  compareCodepoint,
  countChecksFindings,
  countSummaryFindings,
  diffRubricHashes,
  equalStringRecords,
  escapeHtml,
  loadRubricCatalog,
  loadSnapshotsFromDir,
  normalizeMaxScore,
  normalizeMeanScore,
  normalizeMinScore,
  normalizeScore,
  normalizeThreshold,
  safeJsonForScript,
  sumFindingCounts,
  type CatalogCheckInfo,
  type FindingCounts,
  type FixtureCheckSnapshot,
  type InstalledSkillInfo,
  type LoadedSnapshotRecord,
  type ModuleSkipReason,
  type RepoSnapshot,
  type RubricCatalog,
  type RubricFixturesSnapshot,
  type SnapshotCheckSummary,
  type SnapshotFileCheckScore,
  type SnapshotFileEntry,
} from './snapshot.mts';
import { AUTHORITATIVE_RUBRICS_DIR } from './sync.mts';

const USAGE = `Usage: node rubrics/dashboard.mts --data <dir> [--out <file.html>]

Build a self-contained offline HTML dashboard from rubric scanner snapshots.

  --data DIR     Private data directory containing runs/*.json (required)
  --out FILE     Output HTML path (default: <data>/index.html)
  --help, -h     Show this help
`;

export interface DashboardModuleCheckFinding {
  check_id: string;
  rubric_slug: string | null;
  scope: string | null;
  severity: 'hard' | 'borderline';
  score: number | null;
  threshold: number;
}

export interface DashboardModuleView {
  name: string;
  path: string;
  status: 'scored' | 'skipped' | 'error';
  skip_reason?: ModuleSkipReason;
  error?: string;
  file_count: number;
  bytes?: number;
  failed_count: number;
  hard_fail_count: number;
  borderline_count: number;
  passed_count: number;
  total_checks: number;
  min_score: number | null;
  failing_checks: DashboardModuleCheckFinding[];
}

export interface RepoModuleArchitecture {
  timestamp: string;
  commit_short: string;
  total_modules: number;
  scored_modules: number;
  skipped_modules: number;
  errored_modules: number;
  modules_with_findings: number;
  findings: FindingCounts;
  modules: DashboardModuleView[];
}

export interface RepoRuleFindingSummary {
  check_id: string;
  mode: JudgeMode;
  rubric_slug: string | null;
  failed: number;
  hard: number;
  borderline: number;
  total: number;
  min_score: number | null;
  threshold: number;
}

export interface RepoHotspotSummary {
  path: string;
  failed_count: number;
  hard_fail_count: number;
  borderline_count: number;
  min_score: number | null;
  failing_checks: string[];
}

export interface TrendPoint {
  id: string;
  file: string;
  timestamp: string;
  commit: string;
  commit_short: string;
  branch: string | null;
  dirty: boolean;
  file_count: number;
  target_count: number;
  check_count: number;
  findings: FindingCounts;
  affected_targets: number;
  scored_targets: number;
  clean_targets: number;
  errors_per_100: number;
  clean_target_rate: number;
  delta_findings: number | null;
  delta_hard_fails: number | null;
  calibrated_pass_rate: number;
  raw_pass_rate: number;
  all_files_pass_rate: number | null;
  mean_score: number | null;
  cost_usd: number | null;
  elapsed_ms: number;
  model: string;
  returned_model: string | null;
  judge_version: string;
  rubrics_digest: string;
  rubric_hashes: Record<string, string>;
  version_changed: boolean;
  change_reasons: string[];
  delta_calibrated: number | null;
  delta_raw: number | null;
  delta_mean_score: number | null;
  checks: Record<string, SnapshotCheckSummary>;
  files: SnapshotFileEntry[];
  modules: DashboardModuleView[];
  modules_scored: number;
  modules_skipped: number;
  modules_errored: number;
}

export interface RepoModeSeries {
  repo: string;
  mode: JudgeMode;
  points: TrendPoint[];
  latest: TrendPoint;
  previous: TrendPoint | null;
  version_change_count: number;
  installed_judge_code: InstalledSkillInfo | null;
}

export interface RepoSummary {
  name: string;
  modes: JudgeMode[];
  installed_judge_code: InstalledSkillInfo | null;
  installed_status: 'current' | 'outdated' | 'unknown';
  latest_commit: string;
  latest_commit_short: string;
  latest_branch: string | null;
  latest_dirty: boolean;
  latest_timestamp: string;
  total_runs: number;
  total_cost_usd: number;
  total_findings: FindingCounts;
  file_findings: FindingCounts | null;
  structure_findings: FindingCounts | null;
  module_findings: FindingCounts | null;
  worst_rules: RepoRuleFindingSummary[];
  top_hotspots: RepoHotspotSummary[];
  module_architecture: RepoModuleArchitecture | null;
  by_mode: Partial<Record<JudgeMode, RepoModeSeries>>;
}

export interface HeatmapRow {
  check_id: string;
  rubric_slug: string | null;
  threshold: number;
  scope: string | null;
  instructions: string;
  pass_criteria: string;
  fail_criteria: string;
  by_repo: Record<string, {
    pass_rate: number;
    raw_pass_rate: number;
    passed: number;
    total: number;
    failed: number;
    hard_failed: number;
    borderline_failed: number;
    mean_score: number | null;
    min_score: number | null;
    threshold: number;
  }>;
  total_findings: number;
  total_hard_fails: number;
  worst_pass_rate: number;
}

export interface FixtureTrendPoint {
  file: string;
  timestamp: string;
  judge_version: string;
  combined_hash: string;
  status: 'passed' | 'failed';
  fixtures_passed: number;
  fixtures_total: number;
  fixture_pass_rate: number;
  checks_passed: number;
  checks_total: number;
  check_pass_rate: number;
  min_margin: number | null;
  mean_margin: number | null;
  max_jitter: number | null;
  mean_jitter: number | null;
  repeats: number;
  cost_usd: number | null;
  elapsed_ms: number;
  version_changed: boolean;
  change_reasons: string[];
  checks: FixtureCheckSnapshot[];
}

export interface DashboardModel {
  generated_at: string;
  catalog: RubricCatalog;
  warnings: string[];
  repos: RepoSummary[];
  modes_present: JudgeMode[];
  heatmaps: Partial<Record<JudgeMode, { repos: string[]; rows: HeatmapRow[] }>>;
  fixtures: {
    points: FixtureTrendPoint[];
    latest: FixtureTrendPoint | null;
  };
  totals: {
    repo_count: number;
    repo_runs: number;
    fixture_runs: number;
    total_cost_usd: number;
    total_findings: FindingCounts;
    file_findings: FindingCounts;
    structure_findings: FindingCounts;
    module_findings: FindingCounts;
    modules_scanned: number;
    modules_with_findings: number;
    modules_skipped: number;
    modules_errored: number;
    latest_calibrated_mean: number | null;
    latest_raw_mean: number | null;
    outdated_repos: number;
  };
}

function summarizeVersionChange(
  prev: { judge_version: string; rubric_hashes: Record<string, string>; scan?: { sources?: string[] } },
  curr: { judge_version: string; rubric_hashes: Record<string, string>; scan?: { sources?: string[] } },
): string[] {
  const reasons: string[] = [];
  if (prev.judge_version !== curr.judge_version) {
    reasons.push(`judge_version: ${prev.judge_version} -> ${curr.judge_version}`);
  }
  if (!equalStringRecords(prev.rubric_hashes, curr.rubric_hashes)) {
    const diff = diffRubricHashes(prev.rubric_hashes, curr.rubric_hashes);
    const parts: string[] = [];
    if (diff.modified.length > 0) parts.push(`updated ${diff.modified.join(', ')}`);
    if (diff.added.length > 0) parts.push(`added ${diff.added.join(', ')}`);
    if (diff.removed.length > 0) parts.push(`removed ${diff.removed.join(', ')}`);
    reasons.push(`rubrics: ${parts.join('; ')}`);
  }
  if (Array.isArray(prev.scan?.sources) && Array.isArray(curr.scan?.sources)) {
    const prevSources = [...prev.scan.sources].sort(compareCodepoint);
    const currSources = [...curr.scan.sources].sort(compareCodepoint);
    if (prevSources.join('\0') !== currSources.join('\0')) {
      reasons.push(`sources: ${prevSources.join(', ') || '(none)'} -> ${currSources.join(', ') || '(none)'}`);
    }
  }
  return reasons;
}

function normalizeCheckScoreRecord(
  checks: Record<string, SnapshotFileCheckScore> | undefined,
): Record<string, SnapshotFileCheckScore> {
  const out: Record<string, SnapshotFileCheckScore> = {};
  for (const [id, c] of Object.entries(checks ?? {})) {
    const score = normalizeScore(c);
    const kind = classifyCheckFailure(c);
    out[id] = {
      choice: c.choice,
      ...(kind === 'hard' ? { severity: 'error' as const } : kind === 'borderline' ? { severity: 'warning' as const } : {}),
      ...(c.model_choice !== undefined ? { model_choice: c.model_choice } : {}),
      score,
    };
  }
  return out;
}

function normalizeFileEntries(files: SnapshotFileEntry[] | undefined): SnapshotFileEntry[] {
  return (files ?? []).map((f) => ({
    path: f.path,
    pass_rate: f.pass_rate,
    raw_pass_rate: f.raw_pass_rate,
    mean_score: normalizeMeanScore(f),
    min_score: normalizeMinScore(f),
    failed_count: f.failed_count,
    checks: normalizeCheckScoreRecord(f.checks),
  }));
}

function normalizeCheckSummaries(
  snap: RepoSnapshot,
  normalizedFiles: SnapshotFileEntry[],
): Record<string, SnapshotCheckSummary> {
  const detailedTargets: Array<Record<string, SnapshotFileCheckScore>> = Array.isArray(snap.modules) && snap.modules.length > 0
    ? snap.modules.filter((m) => m.status === 'scored').map((m) => normalizeCheckScoreRecord(m.checks))
    : normalizedFiles.map((f) => f.checks);

  const out: Record<string, SnapshotCheckSummary> = {};
  for (const [id, summary] of Object.entries(snap.checks ?? {})) {
    const perTarget = detailedTargets
      .map((checks) => checks[id])
      .filter((c): c is SnapshotFileCheckScore => c !== undefined);
    const hasExactPerTarget = perTarget.length === summary.total && summary.total > 0;
    const rawPassed = hasExactPerTarget
      ? perTarget.filter((c) => classifyCheckFailure(c) !== 'hard').length
      : summary.raw_passed;
    const rawPassRate = hasExactPerTarget
      ? rawPassed / summary.total
      : summary.raw_pass_rate;
    out[id] = {
      threshold: normalizeThreshold(summary.threshold) ?? DEFAULT_PASS_SCORE,
      rubric_group: summary.rubric_group,
      passed: summary.passed,
      raw_passed: rawPassed,
      total: summary.total,
      pass_rate: summary.pass_rate,
      raw_pass_rate: rawPassRate,
      mean_score: normalizeMeanScore(summary),
      min_score: normalizeMinScore(summary),
    };
  }
  return out;
}

function sortHotspotFiles(files: SnapshotFileEntry[]): SnapshotFileEntry[] {
  return [...files].sort((a, b) => {
    const ca = countChecksFindings(a.checks);
    const cb = countChecksFindings(b.checks);
    return (cb.hard - ca.hard)
      || (cb.total - ca.total)
      || (b.failed_count - a.failed_count)
      || ((a.min_score ?? 100) - (b.min_score ?? 100))
      || (a.pass_rate - b.pass_rate)
      || compareCodepoint(a.path, b.path);
  });
}

function buildFailingModuleChecks(
  checks: Record<string, SnapshotFileCheckScore>,
  snapChecks: Record<string, SnapshotCheckSummary>,
  catalog: RubricCatalog,
): DashboardModuleCheckFinding[] {
  const findings: DashboardModuleCheckFinding[] = [];
  for (const [checkId, scoreEntry] of Object.entries(checks)) {
    const severity = classifyCheckFailure(scoreEntry);
    if (!severity) continue;
    const cat = catalog.checks_by_id[checkId];
    const summary = snapChecks[checkId];
    findings.push({
      check_id: checkId,
      rubric_slug: cat?.rubric_slug ?? summary?.rubric_group ?? null,
      scope: cat?.scope ?? null,
      severity,
      score: normalizeScore(scoreEntry),
      threshold: normalizeThreshold(summary?.threshold ?? cat?.pass_threshold) ?? DEFAULT_PASS_SCORE,
    });
  }
  findings.sort((a, b) =>
    (Number(b.severity === 'hard') - Number(a.severity === 'hard'))
    || ((a.score ?? 0) - (b.score ?? 0))
    || compareCodepoint(a.check_id, b.check_id),
  );
  return findings;
}

function moduleSortTier(mod: DashboardModuleView): number {
  if (mod.status === 'scored' && mod.failed_count > 0) return 0;
  if (mod.status === 'error') return 1;
  if (mod.status === 'skipped') return 2;
  return 3;
}

function sortModuleViews(modules: DashboardModuleView[]): DashboardModuleView[] {
  return [...modules].sort((a, b) => {
    const tierDiff = moduleSortTier(a) - moduleSortTier(b);
    if (tierDiff !== 0) return tierDiff;
    if (a.status === 'scored' && b.status === 'scored') {
      return (b.hard_fail_count - a.hard_fail_count)
        || (b.failed_count - a.failed_count)
        || ((a.min_score ?? 100) - (b.min_score ?? 100))
        || compareCodepoint(a.name, b.name)
        || compareCodepoint(a.path, b.path);
    }
    return compareCodepoint(a.name, b.name) || compareCodepoint(a.path, b.path);
  });
}

function buildModuleViewsForSnapshot(
  snap: RepoSnapshot,
  normalizedChecks: Record<string, SnapshotCheckSummary>,
  normalizedFiles: SnapshotFileEntry[],
  catalog: RubricCatalog,
): DashboardModuleView[] {
  if (Array.isArray(snap.modules)) {
    return sortModuleViews(
      snap.modules.map((m) => {
        const checks = normalizeCheckScoreRecord(m.checks);
        const failing = buildFailingModuleChecks(checks, normalizedChecks, catalog);
        const totalChecks = Object.keys(checks).length;
        const hardCount = failing.filter((c) => c.severity === 'hard').length;
        const borderlineCount = failing.filter((c) => c.severity === 'borderline').length;
        return {
          name: m.name,
          path: m.path,
          status: m.status,
          ...(m.skip_reason ? { skip_reason: m.skip_reason } : {}),
          ...(m.error ? { error: m.error } : {}),
          file_count: m.file_count,
          ...(m.bytes !== undefined ? { bytes: m.bytes } : {}),
          failed_count: m.status === 'scored' ? failing.length : 0,
          hard_fail_count: m.status === 'scored' ? hardCount : 0,
          borderline_count: m.status === 'scored' ? borderlineCount : 0,
          passed_count: m.status === 'scored' ? Math.max(0, totalChecks - failing.length) : 0,
          total_checks: totalChecks,
          min_score: normalizeMinScore(m),
          failing_checks: failing,
        };
      }),
    );
  }

  // Backwards-compatible fallback for legacy mode === 'code' snapshots without `modules`.
  if (snap.scan.mode === 'code' && normalizedFiles.length > 0) {
    return sortModuleViews(
      normalizedFiles.map((f) => {
        const failing = buildFailingModuleChecks(f.checks, normalizedChecks, catalog);
        const totalChecks = Object.keys(f.checks).length;
        const hardCount = failing.filter((c) => c.severity === 'hard').length;
        const borderlineCount = failing.filter((c) => c.severity === 'borderline').length;
        return {
          name: f.path === '.' ? snap.repo.name : f.path,
          path: f.path,
          status: 'scored' as const,
          file_count: normalizedFiles.length === 1 ? snap.metrics.file_count : 0,
          failed_count: failing.length,
          hard_fail_count: hardCount,
          borderline_count: borderlineCount,
          passed_count: Math.max(0, totalChecks - failing.length),
          total_checks: totalChecks,
          min_score: normalizeMinScore(f),
          failing_checks: failing,
        };
      }),
    );
  }

  return [];
}

function computeSnapshotFindings(
  snap: RepoSnapshot,
  normalizedChecks: Record<string, SnapshotCheckSummary>,
  normalizedFiles: SnapshotFileEntry[],
): FindingCounts {
  const checkSummaries = Object.values(normalizedChecks);
  if (checkSummaries.length > 0) {
    return sumFindingCounts(checkSummaries.map(countSummaryFindings));
  }
  if (Array.isArray(snap.modules) && snap.modules.length > 0) {
    return sumFindingCounts(
      snap.modules
        .filter((m) => m.status === 'scored')
        .map((m) => countChecksFindings(normalizeCheckScoreRecord(m.checks))),
    );
  }
  return sumFindingCounts(normalizedFiles.map((f) => countChecksFindings(f.checks)));
}

function classifyInstalledStatus(
  installed: InstalledSkillInfo | null,
  latestTag: string | null,
): 'current' | 'outdated' | 'unknown' {
  if (!installed?.ref || !latestTag) return 'unknown';
  return installed.ref === latestTag ? 'current' : 'outdated';
}

export function buildDashboardModel(options: {
  repoSnapshots: LoadedSnapshotRecord<RepoSnapshot>[];
  fixtureSnapshots: LoadedSnapshotRecord<RubricFixturesSnapshot>[];
  warnings?: string[];
  catalog: RubricCatalog;
  generatedAt?: string;
}): DashboardModel {
  const { repoSnapshots, fixtureSnapshots, catalog } = options;
  const warnings = options.warnings ?? [];
  const generatedAt = options.generatedAt ?? new Date().toISOString();

  // Group repo snapshots by repo name -> mode
  const grouped = new Map<string, Map<JudgeMode, LoadedSnapshotRecord<RepoSnapshot>[]>>();
  for (const record of repoSnapshots) {
    const repoName = record.snapshot.repo.name;
    const mode = record.snapshot.scan.mode;
    let byMode = grouped.get(repoName);
    if (!byMode) {
      byMode = new Map();
      grouped.set(repoName, byMode);
    }
    let list = byMode.get(mode);
    if (!list) {
      list = [];
      byMode.set(mode, list);
    }
    list.push(record);
  }

  const modeOrder: JudgeMode[] = ['file', 'structure', 'code'];
  const modesPresentSet = new Set<JudgeMode>();
  const repos: RepoSummary[] = [];

  for (const repoName of [...grouped.keys()].sort(compareCodepoint)) {
    const byModeMap = grouped.get(repoName)!;
    const modes = modeOrder.filter((m) => byModeMap.has(m));
    const byMode: Partial<Record<JudgeMode, RepoModeSeries>> = {};

    let latestOverall: RepoSnapshot | null = null;
    let totalRuns = 0;
    let totalCost = 0;

    for (const mode of modes) {
      modesPresentSet.add(mode);
      const records = byModeMap.get(mode)!;
      totalRuns += records.length;

      const points: TrendPoint[] = [];
      for (let idx = 0; idx < records.length; idx += 1) {
        const rec = records[idx];
        const snap = rec.snapshot;
        if (!latestOverall || compareCodepoint(snap.timestamp, latestOverall.timestamp) >= 0) {
          latestOverall = snap;
        }
        if (typeof snap.metrics.cost_usd === 'number' && Number.isFinite(snap.metrics.cost_usd)) {
          totalCost += snap.metrics.cost_usd;
        }
        const prevSnap = idx > 0 ? records[idx - 1].snapshot : null;
        const prevPoint = idx > 0 ? points[idx - 1] : null;
        const changeReasons = prevSnap ? summarizeVersionChange(prevSnap, snap) : [];
        const versionChanged = changeReasons.length > 0;
        const normalizedFiles = normalizeFileEntries(snap.files);
        const normalizedChecks = normalizeCheckSummaries(snap, normalizedFiles);
        const findings = computeSnapshotFindings(snap, normalizedChecks, normalizedFiles);
        const meanScore = normalizeMeanScore(snap.metrics);
        const deltaFindings = prevPoint ? findings.total - prevPoint.findings.total : null;
        const deltaHardFails = prevPoint ? findings.hard - prevPoint.findings.hard : null;
        const deltaCalibrated = prevPoint
          ? snap.metrics.calibrated_pass_rate - prevPoint.calibrated_pass_rate
          : null;
        const deltaRaw = prevPoint
          ? snap.metrics.raw_pass_rate - prevPoint.raw_pass_rate
          : null;
        const deltaMeanScore = prevPoint
          && typeof meanScore === 'number'
          && typeof prevPoint.mean_score === 'number'
          ? Number((meanScore - prevPoint.mean_score).toFixed(1))
          : null;

        const modules = buildModuleViewsForSnapshot(snap, normalizedChecks, normalizedFiles, catalog);
        const sortedFiles = sortHotspotFiles(normalizedFiles);
        const affectedTargets = modules.length > 0
          ? modules.filter((m) => m.status === 'scored' && m.failed_count > 0).length
          : sortedFiles.filter((f) => f.failed_count > 0).length;
        const modulesScored = modules.filter((m) => m.status === 'scored').length;
        const modulesSkipped = modules.filter((m) => m.status === 'skipped').length;
        const modulesErrored = modules.filter((m) => m.status === 'error').length;
        const histMetrics = computeHistoryPointMetrics({
          mode,
          hard_fails: findings.hard,
          target_count: snap.metrics.target_count,
          file_count: snap.metrics.file_count,
          files: sortedFiles,
          modules,
          checks: normalizedChecks,
          raw_pass_rate: snap.metrics.raw_pass_rate,
        });

        points.push({
          id: `${repoName}::${mode}::${idx}`,
          file: rec.file,
          timestamp: snap.timestamp,
          commit: snap.repo.commit,
          commit_short: snap.repo.commit_short,
          branch: snap.repo.branch,
          dirty: snap.repo.dirty,
          file_count: snap.metrics.file_count,
          target_count: snap.metrics.target_count,
          check_count: snap.metrics.check_count,
          findings,
          affected_targets: affectedTargets,
          scored_targets: histMetrics.scored_targets,
          clean_targets: histMetrics.clean_targets,
          errors_per_100: histMetrics.errors_per_100,
          clean_target_rate: histMetrics.clean_target_rate,
          delta_findings: deltaFindings,
          delta_hard_fails: deltaHardFails,
          calibrated_pass_rate: snap.metrics.calibrated_pass_rate,
          raw_pass_rate: snap.metrics.raw_pass_rate,
          all_files_pass_rate: snap.metrics.all_files_pass_rate ?? null,
          mean_score: meanScore,
          cost_usd: snap.metrics.cost_usd,
          elapsed_ms: snap.metrics.elapsed_ms,
          model: snap.scan.model,
          returned_model: snap.scan.returned_model,
          judge_version: snap.judge_version,
          rubrics_digest: snap.rubrics_digest,
          rubric_hashes: snap.rubric_hashes,
          version_changed: versionChanged,
          change_reasons: changeReasons,
          delta_calibrated: deltaCalibrated,
          delta_raw: deltaRaw,
          delta_mean_score: deltaMeanScore,
          checks: normalizedChecks,
          files: sortedFiles,
          modules,
          modules_scored: modulesScored,
          modules_skipped: modulesSkipped,
          modules_errored: modulesErrored,
        });
      }

      const latest = points[points.length - 1];
      const previous = points.length >= 2 ? points[points.length - 2] : null;
      const latestSnap = records[records.length - 1].snapshot;
      byMode[mode] = {
        repo: repoName,
        mode,
        points,
        latest,
        previous,
        version_change_count: points.filter((p) => p.version_changed).length,
        installed_judge_code: latestSnap.repo.installed_judge_code,
      };
    }

    const fileFindings = byMode.file?.latest.findings ?? null;
    const structureFindings = byMode.structure?.latest.findings ?? null;
    const moduleFindings = byMode.code?.latest.findings ?? null;
    const totalFindings = sumFindingCounts(
      [fileFindings, structureFindings, moduleFindings].filter((f): f is FindingCounts => f !== null),
    );

    const worstRules: RepoRuleFindingSummary[] = [];
    for (const mode of modes) {
      const latestPoint = byMode[mode]!.latest;
      for (const [checkId, summary] of Object.entries(latestPoint.checks)) {
        const fc = countSummaryFindings(summary);
        if (fc.total === 0) continue;
        worstRules.push({
          check_id: checkId,
          mode,
          rubric_slug: catalog.checks_by_id[checkId]?.rubric_slug ?? summary.rubric_group,
          failed: fc.total,
          hard: fc.hard,
          borderline: fc.borderline,
          total: summary.total,
          min_score: normalizeMinScore(summary),
          threshold: normalizeThreshold(summary.threshold) ?? DEFAULT_PASS_SCORE,
        });
      }
    }
    worstRules.sort((a, b) =>
      (b.hard - a.hard)
      || (b.failed - a.failed)
      || ((a.min_score ?? 100) - (b.min_score ?? 100))
      || compareCodepoint(a.check_id, b.check_id),
    );

    const topHotspots: RepoHotspotSummary[] = (byMode.file?.latest.files ?? [])
      .filter((f) => f.failed_count > 0)
      .slice(0, 6)
      .map((f) => {
        const fc = countChecksFindings(f.checks);
        const failingIds = Object.entries(f.checks)
          .filter(([, s]) => s.choice === 'fail')
          .sort((a, b) =>
            (Number(classifyCheckFailure(b[1]) === 'hard') - Number(classifyCheckFailure(a[1]) === 'hard'))
            || ((normalizeScore(a[1]) ?? 0) - (normalizeScore(b[1]) ?? 0))
            || compareCodepoint(a[0], b[0]),
          )
          .map(([cid]) => cid);
        return {
          path: f.path,
          failed_count: fc.total,
          hard_fail_count: fc.hard,
          borderline_count: fc.borderline,
          min_score: normalizeMinScore(f),
          failing_checks: failingIds,
        };
      });

    const latestCode = byMode.code?.latest ?? null;
    const moduleArchitecture: RepoModuleArchitecture | null = latestCode && latestCode.modules.length > 0
      ? {
        timestamp: latestCode.timestamp,
        commit_short: latestCode.commit_short,
        total_modules: latestCode.modules.length,
        scored_modules: latestCode.modules_scored,
        skipped_modules: latestCode.modules_skipped,
        errored_modules: latestCode.modules_errored,
        modules_with_findings: latestCode.modules.filter((m) => m.status === 'scored' && m.failed_count > 0).length,
        findings: latestCode.findings,
        modules: latestCode.modules,
      }
      : null;

    const latestRef = latestOverall!;
    const installed = latestRef.repo.installed_judge_code;
    repos.push({
      name: repoName,
      modes,
      installed_judge_code: installed,
      installed_status: classifyInstalledStatus(installed, catalog.agent_tooling.latest_tag),
      latest_commit: latestRef.repo.commit,
      latest_commit_short: latestRef.repo.commit_short,
      latest_branch: latestRef.repo.branch,
      latest_dirty: latestRef.repo.dirty,
      latest_timestamp: latestRef.timestamp,
      total_runs: totalRuns,
      total_cost_usd: totalCost,
      total_findings: totalFindings,
      file_findings: fileFindings,
      structure_findings: structureFindings,
      module_findings: moduleFindings,
      worst_rules: worstRules.slice(0, 10),
      top_hotspots: topHotspots,
      module_architecture: moduleArchitecture,
      by_mode: byMode,
    });
  }

  // Sort repos worst-first by hard fails -> total findings -> repo name
  repos.sort((a, b) =>
    (b.total_findings.hard - a.total_findings.hard)
    || (b.total_findings.total - a.total_findings.total)
    || compareCodepoint(a.name, b.name),
  );

  const modesPresent = modeOrder.filter((m) => modesPresentSet.has(m));

  // Build per-mode cross-repo check heatmaps from the latest run of each repo
  const heatmaps: Partial<Record<JudgeMode, { repos: string[]; rows: HeatmapRow[] }>> = {};
  for (const mode of modesPresent) {
    const modeRepos = repos.filter((r) => r.by_mode[mode] !== undefined).map((r) => r.name);
    const checkIds = new Set<string>();
    for (const rName of modeRepos) {
      const latest = repos.find((r) => r.name === rName)!.by_mode[mode]!.latest;
      for (const cid of Object.keys(latest.checks)) checkIds.add(cid);
    }
    const rows: HeatmapRow[] = [...checkIds].map((checkId) => {
      const catalogInfo: CatalogCheckInfo | undefined = catalog.checks_by_id[checkId];
      const byRepo: HeatmapRow['by_repo'] = {};
      let worst = 1;
      let totalFindingsForCheck = 0;
      let totalHardFailsForCheck = 0;
      let fallbackThreshold = DEFAULT_PASS_SCORE;
      let fallbackGroup: string | null = null;
      for (const rName of modeRepos) {
        const check = repos.find((r) => r.name === rName)!.by_mode[mode]!.latest.checks[checkId];
        if (!check || check.total === 0) continue;
        fallbackThreshold = normalizeThreshold(check.threshold) ?? DEFAULT_PASS_SCORE;
        if (check.rubric_group) fallbackGroup = check.rubric_group;
        const fc = countSummaryFindings(check);
        totalFindingsForCheck += fc.total;
        totalHardFailsForCheck += fc.hard;
        byRepo[rName] = {
          pass_rate: check.pass_rate,
          raw_pass_rate: check.raw_pass_rate,
          passed: check.passed,
          total: check.total,
          failed: fc.total,
          hard_failed: fc.hard,
          borderline_failed: fc.borderline,
          mean_score: normalizeMeanScore(check),
          min_score: normalizeMinScore(check),
          threshold: fallbackThreshold,
        };
        if (check.pass_rate < worst) worst = check.pass_rate;
      }
      return {
        check_id: checkId,
        rubric_slug: catalogInfo?.rubric_slug ?? fallbackGroup,
        threshold: normalizeThreshold(catalogInfo?.pass_threshold) ?? fallbackThreshold,
        scope: catalogInfo?.scope ?? null,
        instructions: catalogInfo?.instructions ?? '',
        pass_criteria: catalogInfo?.criteria.pass ?? '',
        fail_criteria: catalogInfo?.criteria.fail ?? '',
        by_repo: byRepo,
        total_findings: totalFindingsForCheck,
        total_hard_fails: totalHardFailsForCheck,
        worst_pass_rate: worst,
      };
    });
    rows.sort((a, b) =>
      (b.total_hard_fails - a.total_hard_fails)
      || (b.total_findings - a.total_findings)
      || (a.worst_pass_rate - b.worst_pass_rate)
      || compareCodepoint(a.check_id, b.check_id),
    );
    heatmaps[mode] = { repos: modeRepos, rows };
  }

  // Build fixture trend series (normalizing legacy 0..1 snapshots onto the 0-100 scale)
  let fixtureCost = 0;
  const fixturePoints: FixtureTrendPoint[] = fixtureSnapshots.map((rec, idx) => {
    const snap = rec.snapshot;
    if (typeof snap.metrics.cost_usd === 'number' && Number.isFinite(snap.metrics.cost_usd)) {
      fixtureCost += snap.metrics.cost_usd;
    }
    const prev = idx > 0 ? fixtureSnapshots[idx - 1].snapshot : null;
    const changeReasons = prev ? summarizeVersionChange(prev, snap) : [];
    if (prev && !equalStringRecords(prev.fixture_hashes, snap.fixture_hashes)) {
      const fDiff = diffRubricHashes(prev.fixture_hashes, snap.fixture_hashes);
      const changedCount = fDiff.added.length + fDiff.removed.length + fDiff.modified.length;
      if (changedCount > 0) changeReasons.push(`fixtures: ${changedCount} file(s) changed`);
    }
    const isLegacyFixtureScale = snap.checks.some(
      (c) => (c.min_score === undefined && c.min_pass_probability !== undefined)
        || (typeof c.pass_threshold === 'number' && c.pass_threshold > 0 && c.pass_threshold <= 1),
    );
    const scalePoints = (val: number | null | undefined): number | null => {
      if (typeof val !== 'number' || !Number.isFinite(val)) return null;
      return isLegacyFixtureScale ? Number((val * 100).toFixed(1)) : Number(val.toFixed(1));
    };
    const normalizedChecks: FixtureCheckSnapshot[] = snap.checks.map((c) => ({
      fixture_id: c.fixture_id,
      mode: c.mode,
      rubric: c.rubric,
      check_id: c.check_id,
      expected: c.expected,
      passed: c.passed,
      matches: c.matches,
      repeats: c.repeats,
      pass_threshold: normalizeThreshold(c.pass_threshold),
      min_score: normalizeMinScore(c),
      max_score: normalizeMaxScore(c),
      mean_score: normalizeMeanScore(c),
      margin: scalePoints(c.margin),
      jitter: scalePoints(c.jitter),
    }));
    return {
      file: rec.file,
      timestamp: snap.timestamp,
      judge_version: snap.judge_version,
      combined_hash: snap.combined_hash,
      status: snap.metrics.status,
      fixtures_passed: snap.metrics.fixtures_passed,
      fixtures_total: snap.metrics.fixtures_total,
      fixture_pass_rate: snap.metrics.fixture_pass_rate,
      checks_passed: snap.metrics.checks_passed,
      checks_total: snap.metrics.checks_total,
      check_pass_rate: snap.metrics.check_pass_rate,
      min_margin: scalePoints(snap.metrics.min_margin),
      mean_margin: scalePoints(snap.metrics.mean_margin),
      max_jitter: scalePoints(snap.metrics.max_jitter),
      mean_jitter: scalePoints(snap.metrics.mean_jitter),
      repeats: snap.scan.repeats,
      cost_usd: snap.metrics.cost_usd,
      elapsed_ms: snap.metrics.elapsed_ms,
      version_changed: changeReasons.length > 0,
      change_reasons: changeReasons,
      checks: normalizedChecks,
    };
  });

  // Aggregate latest calibrated/raw means (kept for backwards compatibility) and punch-list totals
  const latestPrimaries = repos
    .map((r) => r.by_mode.file?.latest ?? r.by_mode.structure?.latest ?? r.by_mode.code?.latest)
    .filter((p): p is TrendPoint => p !== undefined);
  const latestCalibratedMean = latestPrimaries.length > 0
    ? latestPrimaries.reduce((sum, p) => sum + p.calibrated_pass_rate, 0) / latestPrimaries.length
    : null;
  const latestRawMean = latestPrimaries.length > 0
    ? latestPrimaries.reduce((sum, p) => sum + p.raw_pass_rate, 0) / latestPrimaries.length
    : null;

  const totalFindings = sumFindingCounts(repos.map((r) => r.total_findings));
  const totalFileFindings = sumFindingCounts(
    repos.map((r) => r.file_findings).filter((f): f is FindingCounts => f !== null),
  );
  const totalStructureFindings = sumFindingCounts(
    repos.map((r) => r.structure_findings).filter((f): f is FindingCounts => f !== null),
  );
  const totalModuleFindings = sumFindingCounts(
    repos.map((r) => r.module_findings).filter((f): f is FindingCounts => f !== null),
  );
  const modulesScanned = repos.reduce((sum, r) => sum + (r.module_architecture?.total_modules ?? 0), 0);
  const modulesWithFindings = repos.reduce((sum, r) => sum + (r.module_architecture?.modules_with_findings ?? 0), 0);
  const modulesSkipped = repos.reduce((sum, r) => sum + (r.module_architecture?.skipped_modules ?? 0), 0);
  const modulesErrored = repos.reduce((sum, r) => sum + (r.module_architecture?.errored_modules ?? 0), 0);
  const totalCostUsd = repos.reduce((sum, r) => sum + r.total_cost_usd, 0) + fixtureCost;

  return {
    generated_at: generatedAt,
    catalog,
    warnings,
    repos,
    modes_present: modesPresent,
    heatmaps,
    fixtures: {
      points: fixturePoints,
      latest: fixturePoints.length > 0 ? fixturePoints[fixturePoints.length - 1] : null,
    },
    totals: {
      repo_count: repos.length,
      repo_runs: repoSnapshots.length,
      fixture_runs: fixtureSnapshots.length,
      total_cost_usd: totalCostUsd,
      total_findings: totalFindings,
      file_findings: totalFileFindings,
      structure_findings: totalStructureFindings,
      module_findings: totalModuleFindings,
      modules_scanned: modulesScanned,
      modules_with_findings: modulesWithFindings,
      modules_skipped: modulesSkipped,
      modules_errored: modulesErrored,
      latest_calibrated_mean: latestCalibratedMean,
      latest_raw_mean: latestRawMean,
      outdated_repos: repos.filter((r) => r.installed_status === 'outdated').length,
    },
  };
}

function fmtUsd(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  if (value === 0) return '$0.00';
  if (value < 0.01) return `$${value.toFixed(4)}`;
  return `$${value.toFixed(3)}`;
}

function fmtScoreVal(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  const r = Number(value.toFixed(1));
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
}

function parseSemverTag(tag: string): [number, number, number, boolean] | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(-.+)?$/.exec(tag.trim());
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3]), Boolean(m[4])];
}

export function formatToolingVersion(judgeVersion: string, latestTag: string | null): string {
  if (!latestTag || judgeVersion === latestTag) return judgeVersion;
  const curr = parseSemverTag(judgeVersion);
  const latest = parseSemverTag(latestTag);
  if (curr && latest) {
    for (let i = 0; i < 3; i += 1) {
      if (latest[i] !== curr[i]) {
        return latest[i] > curr[i]
          ? `${judgeVersion} · update available: ${latestTag}`
          : `${judgeVersion} · latest tag: ${latestTag}`;
      }
    }
    if (!latest[3] && curr[3]) {
      return `${judgeVersion} · latest tag: ${latestTag}`;
    }
  }
  return `${judgeVersion} · latest tag: ${latestTag}`;
}

export function computeNiceAxisTicks(maxVal: number): { max: number; ticks: number[] } {
  const safeMax = Number.isFinite(maxVal) && maxVal > 0 ? maxVal : 4;
  const rawStep = safeMax / 3;
  const mag = 10 ** Math.floor(Math.log10(rawStep));
  const norm = rawStep / mag;
  const niceMult = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10;
  const step = Math.max(1, niceMult * mag);
  const top = Math.max(step, Math.ceil(safeMax / step) * step);
  const ticks: number[] = [];
  for (let v = 0; v <= top; v += step) {
    ticks.push(v);
  }
  return { max: top, ticks };
}

export interface HistoryPointMetrics {
  scored_targets: number;
  clean_targets: number;
  errors_per_100: number;
  clean_target_rate: number;
}

export function computeHistoryPointMetrics(input: {
  mode: JudgeMode;
  hard_fails: number;
  target_count: number;
  file_count: number;
  files: readonly SnapshotFileEntry[];
  modules: readonly DashboardModuleView[];
  checks: Record<string, SnapshotCheckSummary>;
  raw_pass_rate: number;
}): HistoryPointMetrics {
  const { mode, hard_fails, target_count, file_count, files, modules, checks, raw_pass_rate } = input;
  if (mode === 'code' && modules.length > 0) {
    const scored = modules.filter((m) => m.status === 'scored');
    const denom = scored.length > 0 ? scored.length : Math.max(0, target_count);
    const clean = scored.filter((m) => m.hard_fail_count === 0).length;
    return {
      scored_targets: denom,
      clean_targets: clean,
      errors_per_100: denom > 0 ? Number(((hard_fails / denom) * 100).toFixed(2)) : 0,
      clean_target_rate: scored.length > 0 ? clean / scored.length : Math.max(0, Math.min(1, raw_pass_rate)),
    };
  }
  if (files.length > 0) {
    const denom = files.length;
    const clean = files.filter((f) => countChecksFindings(f.checks ?? {}).hard === 0).length;
    return {
      scored_targets: denom,
      clean_targets: clean,
      errors_per_100: Number(((hard_fails / denom) * 100).toFixed(2)),
      clean_target_rate: clean / denom,
    };
  }
  const checkValues = Object.values(checks ?? {});
  const checkTotal = checkValues.reduce((sum, c) => sum + c.total, 0);
  const checkRawPassed = checkValues.reduce((sum, c) => sum + c.raw_passed, 0);
  const denom = target_count > 0 ? target_count : (file_count > 0 ? file_count : checkTotal);
  return {
    scored_targets: denom,
    clean_targets: checkTotal > 0 ? checkRawPassed : 0,
    errors_per_100: denom > 0 ? Number(((hard_fails / denom) * 100).toFixed(2)) : 0,
    clean_target_rate: checkTotal > 0 ? checkRawPassed / checkTotal : Math.max(0, Math.min(1, raw_pass_rate)),
  };
}

export function formatVersionDeltaLabel(prevVersion: string | null, currVersion: string): string {
  const shorten = (v: string): string => {
    const clean = v.replace(/-\d+-g[0-9a-f]+$/i, '');
    const m = /^(v?\d+\.\d+)\.0$/.exec(clean);
    return m ? m[1] : clean;
  };
  if (prevVersion && prevVersion !== currVersion) {
    const p = shorten(prevVersion);
    const c = shorten(currVersion);
    return p !== c ? `${p} → ${c}` : `${prevVersion} → ${currVersion}`;
  }
  return 'rubric Δ';
}

export function stripSharedPathPrefix(paths: readonly string[]): string {
  if (paths.length < 2) return '';
  const dirLists = paths.map((p) => {
    const parts = p.split('/');
    return parts.length > 1 ? parts.slice(0, -1) : [];
  });
  let common = dirLists[0];
  for (let i = 1; i < dirLists.length && common.length > 0; i += 1) {
    const next = dirLists[i];
    let k = 0;
    while (k < common.length && k < next.length && common[k] === next[k]) k += 1;
    common = common.slice(0, k);
  }
  return common.length > 0 ? `${common.join('/')}/` : '';
}

/** Near-threshold margin floor in 0-100 score points. */
export const FIXTURE_NEAR_THRESHOLD_MARGIN = 5;

export interface FixtureHealthSummary {
  status: 'failed' | 'near_threshold' | 'healthy';
  near_threshold_checks: FixtureCheckSnapshot[];
  tightest: FixtureCheckSnapshot | null;
}

export function analyzeFixtureHealth(latest: FixtureTrendPoint): FixtureHealthSummary {
  const allPassed = latest.status === 'passed' && latest.checks_passed === latest.checks_total;
  if (!allPassed) {
    return { status: 'failed', near_threshold_checks: [], tightest: null };
  }
  const jitterFloor = typeof latest.max_jitter === 'number' && Number.isFinite(latest.max_jitter)
    ? latest.max_jitter
    : null;
  const near = latest.checks
    .filter((c) => c.passed && typeof c.margin === 'number' && Number.isFinite(c.margin)
      && (c.margin < FIXTURE_NEAR_THRESHOLD_MARGIN || (jitterFloor !== null && c.margin < jitterFloor)))
    .sort((a, b) =>
      ((a.margin ?? 100) - (b.margin ?? 100))
      || compareCodepoint(a.fixture_id, b.fixture_id)
      || compareCodepoint(a.check_id, b.check_id),
    );
  const aggregateTight = typeof latest.min_margin === 'number' && Number.isFinite(latest.min_margin)
    && (latest.min_margin < FIXTURE_NEAR_THRESHOLD_MARGIN || (jitterFloor !== null && latest.min_margin < jitterFloor));
  if (near.length > 0 || aggregateTight) {
    return {
      status: 'near_threshold',
      near_threshold_checks: near,
      tightest: near[0] ?? null,
    };
  }
  return { status: 'healthy', near_threshold_checks: [], tightest: null };
}

function errorsTone(counts: FindingCounts): string {
  if (counts.hard > 0) return ' tone-bad';
  return ' tone-good';
}

function renderCatalogPanel(catalog: RubricCatalog): string {
  const rows = catalog.rubrics.map((r) => {
    const customThresholds = r.checks
      .filter((c) => Math.abs((normalizeThreshold(c.pass_threshold) ?? DEFAULT_PASS_SCORE) - DEFAULT_PASS_SCORE) > 1e-9)
      .map((c) => `${c.id} (&ge;${formatThreshold(c.pass_threshold)})`);
    return `<tr>
      <td><code>${escapeHtml(r.slug)}</code></td>
      <td><code>${escapeHtml(r.id)}</code></td>
      <td><span class="pill target-${escapeHtml(r.target)}">${escapeHtml(r.target)}</span></td>
      <td class="numeric">${r.checks.length}</td>
      <td>${customThresholds.length > 0 ? escapeHtml(customThresholds.join(', ')) : `<span class="muted">all &ge;${DEFAULT_PASS_SCORE}</span>`}</td>
      <td><code>${escapeHtml(r.sha256.slice(0, 12))}</code></td>
    </tr>`;
  }).join('');

  const versionLabel = formatToolingVersion(catalog.agent_tooling.judge_version, catalog.agent_tooling.latest_tag);
  return `<details class="panel catalog-panel">
    <summary class="panel-summary">
      <span><strong>Authoritative rubric catalog</strong> (${catalog.rubrics.length} rubrics in <code>rubrics/*.json</code>)</span>
      <span class="muted numeric">agent-tooling ${escapeHtml(versionLabel)}</span>
    </summary>
    <div class="table-scroll" style="margin-top:12px">
      <table>
        <thead><tr><th>Slug</th><th>Rubric ID</th><th>Target</th><th>Checks</th><th>Custom thresholds</th><th>SHA-256</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="6" class="muted">No authoritative rubrics found.</td></tr>'}</tbody>
      </table>
    </div>
  </details>`;
}

const STYLE = `
:root{color-scheme:light;--ink:#142136;--muted:#5b677a;--line:#dce3ed;--bg:#f4f6fa;--surface:#ffffff;--surface-alt:#f8fafd;--blue:#2563eb;--blue-soft:#eff6ff;--teal:#0d9488;--purple:#7c3aed;--green:#15803d;--green-bg:#dcfce7;--amber:#9a3412;--amber-bg:#ffedd5;--red:#b91c1c;--red-bg:#fee2e2}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
main{max-width:1440px;margin:0 auto;padding:20px 24px 160px;min-width:0}
header{border-top:3px solid var(--blue);padding:12px 0 16px}
.title-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
h1{font-size:1.55rem;line-height:1.2;letter-spacing:-.03em;margin:0}
h2{font-size:1.12rem;letter-spacing:-.015em;margin:0}
h3{font-size:.94rem;letter-spacing:-.01em;margin:0}
p{margin:6px 0}
code{font:500 .83em/1.4 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;background:#f1f5f9;padding:1px 5px;border-radius:4px}
.muted{color:var(--muted)}
.numeric{font-variant-numeric:tabular-nums;white-space:nowrap}
.meta-bar{display:flex;flex-wrap:wrap;gap:6px 18px;margin-top:8px;font-size:.82rem;color:var(--muted)}
.meta-bar strong{color:var(--ink);font-weight:600}
:focus-visible{outline:2px solid var(--blue);outline-offset:2px;border-radius:4px}
.kpi-bar{display:grid;grid-template-columns:minmax(0,1.55fr) minmax(0,1fr);gap:14px;margin-bottom:18px;align-items:stretch}
.kpi-group,.panel{background:var(--surface);border:1px solid var(--line);border-radius:12px;min-width:0}
.kpi-group{display:flex;flex-direction:column;overflow:hidden}
.kpi-group-tooling{background:var(--surface-alt)}
.kpi-group-eyebrow{font-size:.69rem;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);padding:7px 14px 5px;border-bottom:1px solid var(--line);background:#f1f5f9}
.kpi-grid{display:grid;grid-template-columns:repeat(var(--kpi-cols,2),minmax(0,1fr));flex:1}
.kpi{padding:14px 16px;border-right:1px solid var(--line);min-width:0}
.kpi:last-child{border-right:0}
.kpi-danger{background:#fef2f2}
.kpi-alert{background:#fff8f1}
.kpi-label{color:var(--muted);font-size:.72rem;font-weight:700;text-transform:uppercase;letter-spacing:.04em}
.kpi-value{font-size:1.55rem;font-weight:700;letter-spacing:-.03em;line-height:1.2;margin:4px 0 3px;font-variant-numeric:tabular-nums}
.kpi-value-sm{font-size:1.25rem}
.kpi-sub{font-size:.79rem;color:var(--muted);line-height:1.35;font-variant-numeric:tabular-nums}
.tone-good{color:var(--green)}
.tone-warn{color:var(--amber)}
.tone-bad{color:var(--red)}
.panel{padding:18px 20px;margin-bottom:18px}
.panel-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:12px}
.panel-summary{display:flex;align-items:center;justify-content:flex-start;gap:10px;cursor:pointer;list-style:none;flex-wrap:wrap}
.panel-summary>:last-child:not(:first-child){margin-left:auto}
.panel-summary::-webkit-details-marker{display:none}
.panel-summary::before{content:'+ ';color:var(--blue);font-weight:700}
details[open]>.panel-summary::before{content:'− '}
.pill{display:inline-flex;align-items:center;gap:4px;border-radius:5px;padding:2px 7px;font-size:.72rem;font-weight:600;line-height:1.35;white-space:nowrap}
.pill-header{padding:3px 9px;border-radius:999px;font-size:.7rem;font-weight:700;letter-spacing:.05em;text-transform:uppercase;background:#e0e7ff;color:#1e40af}
.pass{color:var(--green);background:var(--green-bg)}
.warn{color:var(--amber);background:var(--amber-bg)}
.fail{color:var(--red);background:var(--red-bg)}
.neutral{color:var(--muted);background:#eef1f6}
.target-production_code{background:#e0e7ff;color:#1e40af}
.target-project_structure{background:#f3e8ff;color:#6b21a8}
.target-test_code{background:#dcfce7;color:#166534}
.target-review{background:#fef3c7;color:#92400e}
.table-scroll{overflow-x:auto;max-width:100%}
table{width:100%;border-collapse:collapse;text-align:left}
th{font-size:.75rem;color:var(--muted);font-weight:600;white-space:nowrap;border-bottom:1px solid var(--line)}
th,td{padding:8px 10px;border-bottom:1px solid var(--line);vertical-align:middle}
th:first-child,td:first-child{padding-left:0}
tbody tr:last-child td{border-bottom:0}
table.rules-table{table-layout:auto;font-size:.82rem}
table.rules-table th,table.rules-table td{padding:7px 6px}
table.rules-table th:first-child,table.rules-table td:first-child{padding-left:0}
table.rules-table th:last-child,table.rules-table td:last-child{padding-right:2px}
table.rules-table th.num-col,table.rules-table td.num-col{text-align:right}
.rule-name-cell{min-width:150px;overflow-wrap:anywhere}
.rule-slug-sub{display:block;font-size:.71rem;color:var(--muted);line-height:1.25;margin-top:1px}
.tabs{display:inline-flex;background:#f1f5f9;border:1px solid var(--line);border-radius:8px;padding:2px;gap:2px;flex-wrap:wrap}
.tab-btn{border:0;background:transparent;color:var(--muted);font:inherit;font-size:.8rem;font-weight:600;padding:5px 11px;border-radius:6px;cursor:pointer;font-variant-numeric:tabular-nums}
.tab-btn:hover{color:var(--ink);background:rgba(255,255,255,.65)}
.tab-btn.active{background:#fff;color:var(--ink);box-shadow:0 1px 2px rgba(15,23,42,.08)}
.tab-btn.tab-muted{opacity:.68}
.mode-control{display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap}
.control-label{font-size:.73rem;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:var(--muted)}
.controls{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:12px}
input[type=search],select{font:inherit;font-size:.82rem;color:var(--ink);background:#fff;border:1px solid #b8c5d8;border-radius:7px;padding:5px 10px;min-height:32px;max-width:100%}
input[type=search]{min-width:180px;width:220px}
label.toggle{display:inline-flex;align-items:center;gap:6px;font-size:.8rem;color:var(--muted);cursor:pointer;user-select:none}
.heat-repo-th{vertical-align:top;padding:6px 8px;min-width:155px;white-space:normal}
.repo-col-btn{display:flex;flex-direction:column;align-items:flex-end;gap:3px;width:100%;border:1px solid transparent;border-radius:8px;background:transparent;padding:7px 9px;text-align:right;cursor:pointer;font:inherit;color:var(--ink);transition:background .12s,border-color .12s}
.repo-col-btn:hover{background:#f8fafc;border-color:#cbd5e1}
.repo-col-btn.selected{background:var(--blue-soft);border-color:#93c5fd;box-shadow:inset 0 2px 0 var(--blue)}
.repo-col-title{display:flex;align-items:baseline;justify-content:flex-end;gap:7px;flex-wrap:wrap;width:100%}
.repo-col-name{font-size:.86rem;font-weight:700;color:var(--ink)}
.repo-col-meta{font-size:.71rem;color:var(--muted);line-height:1.35;font-weight:400}
.heat-cell-btn{display:inline-flex;flex-direction:column;align-items:flex-end;gap:1px;padding:5px 9px;border-radius:6px;min-width:98px;border:1px solid transparent;cursor:pointer;font:inherit;font-variant-numeric:tabular-nums;text-align:right;transition:transform .08s,box-shadow .12s}
.heat-cell-btn:hover{box-shadow:0 0 0 1px rgba(37,99,235,.45)}
.heat-cell-btn.heat-cell-active{box-shadow:0 0 0 2px var(--blue);border-color:var(--blue)}
.heat-cell-btn strong{font-size:.82rem;line-height:1.2}
.heat-cell-btn span{font-size:.7rem;opacity:.86;line-height:1.2}
.heat-col-selected{background:#f8fbff}
.thr-custom{display:inline-flex;align-items:center;gap:5px;color:var(--muted);cursor:help;font-variant-numeric:tabular-nums}
.thr-dot{width:6px;height:6px;border-radius:999px;background:#64748b;display:inline-block;flex-shrink:0}
.num-err{color:var(--red);font-weight:700;font-variant-numeric:tabular-nums}
.num-ok{color:var(--green);font-weight:600;font-variant-numeric:tabular-nums}
.num-warn{color:var(--amber);font-weight:600;font-variant-numeric:tabular-nums}
.num-sub{color:var(--muted);font-size:.76rem;font-variant-numeric:tabular-nums;margin-left:4px}
.filter-banner{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:8px 12px;border-radius:8px;background:var(--blue-soft);border:1px solid #bfdbfe;color:#1e3a8a;font-size:.82rem;margin-bottom:12px}
.clear-btn,.link-btn{border:1px solid #cbd5e1;background:#fff;color:var(--ink);font:inherit;font-size:.76rem;font-weight:600;padding:3px 9px;border-radius:6px;cursor:pointer}
.clear-btn:hover,.link-btn:hover{background:#f8fafc;border-color:#94a3b8}
.single-run-note,.quiet-note{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:9px 13px;border-radius:8px;background:var(--surface-alt);border:1px solid var(--line);color:var(--muted);font-size:.82rem;margin-bottom:14px}
.quiet-note{margin-top:14px;margin-bottom:0}
.chart-box{border:1px solid var(--line);border-radius:10px;padding:12px 14px;background:var(--surface-alt);margin-bottom:14px}
.history-panel-box{margin-bottom:0}
.history-controls{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.history-legend{display:flex;flex-wrap:wrap;gap:6px 8px;align-items:center;margin-bottom:10px}
.history-legend-btn{display:inline-flex;align-items:center;gap:6px;padding:4px 9px;border-radius:999px;border:1px solid var(--line);background:#fff;color:var(--ink);font:inherit;font-size:.78rem;cursor:pointer;transition:background .12s,border-color .12s,box-shadow .12s}
.history-legend-btn:hover{border-color:#94a3b8;background:#f8fafc}
.history-legend-btn.selected{border-color:var(--blue);background:var(--blue-soft);box-shadow:0 0 0 1px rgba(37,99,235,.22)}
.history-legend-dot{width:9px;height:9px;border-radius:999px;flex-shrink:0}
.history-legend-name{font-weight:600}
.history-legend-val{font-variant-numeric:tabular-nums;color:var(--muted);font-size:.75rem}
.history-legend-delta{font-variant-numeric:tabular-nums;font-size:.73rem;font-weight:600}
.chart-stage{position:relative;width:100%}
.chart-tooltip{position:absolute;z-index:40;pointer-events:none;min-width:210px;max-width:290px;padding:9px 11px;border-radius:9px;background:rgba(20,33,54,.96);color:#f8fafc;box-shadow:0 10px 24px rgba(15,23,42,.24);font-size:.76rem;line-height:1.45}
.chart-tooltip-head{display:flex;align-items:center;gap:6px;font-weight:700;margin-bottom:4px;font-size:.8rem}
.chart-tooltip-meta{color:#cbd5e1;font-size:.72rem;margin-bottom:5px;font-variant-numeric:tabular-nums}
.chart-tooltip-row{display:flex;justify-content:space-between;gap:12px;font-variant-numeric:tabular-nums}
.chart-tooltip-note{margin-top:5px;padding-top:5px;border-top:1px solid rgba(148,163,184,.3);color:#fde68a;font-size:.71rem}
.chart-tooltip-hint{margin-top:4px;color:#94a3b8;font-size:.69rem}
.chart-legend{display:flex;flex-wrap:wrap;gap:12px;align-items:center;font-size:.78rem;color:var(--muted);margin-bottom:8px}
.legend-item{display:inline-flex;align-items:center;gap:6px}
.legend-swatch{display:inline-block;width:16px;height:3px;border-radius:2px}
.legend-swatch.dashed{background:repeating-linear-gradient(90deg,var(--teal) 0 5px,transparent 5px 8px)}
.legend-swatch.dashed-slate{background:repeating-linear-gradient(90deg,#64748b 0 5px,transparent 5px 8px)}
.legend-swatch.dashed-amber{background:repeating-linear-gradient(90deg,#d97706 0 4px,transparent 4px 7px)}
.legend-swatch.dotted{background:repeating-linear-gradient(90deg,var(--purple) 0 2px,transparent 2px 5px)}
.svg-wrap{width:100%;overflow-x:auto}
svg.trend-svg{display:block;width:100%;max-width:100%;height:auto}
.chart-point,.history-series-hit{cursor:pointer}
#repo-detail-panel{min-height:clamp(500px,62vh,760px)}
.hist-run-banner{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:7px 12px;border-radius:8px;background:#f8fafc;border:1px solid var(--line);color:var(--ink);font-size:.8rem;margin-bottom:12px}
.split-grid{display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,1fr);gap:16px;align-items:start}
.sub-card{border:1px solid var(--line);border-radius:10px;padding:14px 16px;background:var(--surface-alt);min-width:0}
.arch-card{border:1px solid #c7d2fe;border-radius:10px;padding:14px 16px;background:#fafbff;margin-bottom:14px;min-width:0}
.rule-pick-row{cursor:pointer}
.rule-pick-row:hover td{background:#f1f5f9}
.rule-pick-row.active-rule-row td{background:var(--blue-soft)}
.rule-tags{display:flex;flex-wrap:wrap;gap:4px;max-width:100%}
.rule-tag{display:inline-flex;align-items:center;gap:4px;padding:2px 7px;border-radius:5px;border:1px solid var(--line);background:#fff;color:var(--ink);font:500 .73rem/1.3 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;cursor:pointer;max-width:100%;overflow-wrap:anywhere;text-align:left}
.rule-tag:hover{border-color:var(--blue);background:var(--blue-soft)}
.rule-tag-hard{border-color:#fca5a5;background:#fff5f5;color:#991b1b}
.rule-tag-borderline{border-color:#e2e8f0;background:#f8fafc;color:var(--muted)}
.rule-tag-active{border-color:var(--blue);background:var(--blue-soft);color:#1e3a8a;font-weight:700}
.rule-tag-more{border-style:dashed;color:var(--blue);background:transparent}
.file-path-cell{overflow-wrap:anywhere;word-break:break-word;min-width:140px}
.file-dir{color:var(--muted);font:400 .78rem/1.35 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.file-name{color:var(--ink);font:600 .8rem/1.35 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.hotspot-footer{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:10px;padding-top:8px;border-top:1px solid var(--line);font-size:.8rem;color:var(--muted)}
.version-banner{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 12px;border-radius:8px;background:#fffbeb;border:1px solid #fde68a;color:#92400e;font-size:.81rem;margin-bottom:12px}
.warn-banner{padding:10px 14px;border-radius:8px;background:#fff7ed;border:1px solid #fed7aa;color:#9a3412;font-size:.82rem;margin-bottom:14px}
.run-row{cursor:pointer}
.run-row:hover td{background:#f1f5f9}
.run-row.active-run td{background:var(--blue-soft)}
.fixture-details{border:1px solid var(--line);border-radius:10px;padding:10px 14px;background:var(--surface-alt)}
.tip-wrap{position:relative;display:inline-flex;align-items:center;max-width:100%}
.tip-trigger{border-bottom:1px dotted #94a3b8;cursor:help;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.82rem}
.tip-card{display:none;position:absolute;left:0;top:calc(100% + 6px);width:min(420px,74vw);padding:10px 12px;background:#fff;border:1px solid #cbd5e1;border-radius:9px;box-shadow:0 10px 24px rgba(15,23,42,.14);z-index:50;white-space:normal;font-weight:400;line-height:1.4;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:var(--ink)}
.tip-wrap:hover .tip-card,.tip-wrap:focus-within .tip-card{display:block}
.tip-pass{background:#f0fdf4;border-left:3px solid #16a34a;padding:5px 8px;border-radius:5px;margin-top:6px;font-size:.77rem}
.tip-fail{background:#fff7ed;border-left:3px solid #ea580c;padding:5px 8px;border-radius:5px;margin-top:5px;font-size:.77rem}
.empty-state{padding:24px 16px;text-align:center;color:var(--muted);border:1px dashed var(--line);border-radius:10px;background:var(--surface-alt)}
footer{font-size:.8rem;color:var(--muted);margin-top:24px}
[hidden]{display:none!important}
@media(max-width:1080px){.kpi-bar{grid-template-columns:1fr}.split-grid{grid-template-columns:minmax(0,1fr)}}
@media(max-width:640px){.kpi-grid{grid-template-columns:1fr}.kpi{border-right:0;border-bottom:1px solid var(--line)}.kpi:last-child{border-bottom:0}main{padding:14px 12px 44px}}
`;

const CLIENT_SCRIPT = `
(function(){
  const rawEl = document.getElementById('dashboard-data');
  if (!rawEl) return;
  const DATA = JSON.parse(rawEl.textContent || '{}');
  const DEFAULT_HOTSPOT_LIMIT = 15;
  const MAX_VISIBLE_RULE_TAGS = 3;
  const FIXTURE_NEAR_THRESHOLD_MARGIN = 5;

  function esc(v) {
    return String(v ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }
  function pct(v, d = 1) {
    return typeof v === 'number' && Number.isFinite(v) ? (v * 100).toFixed(d) + '%' : '—';
  }
  function fmtUsd(v) {
    if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
    if (v === 0) return '$0.00';
    return v < 0.01 ? '$' + v.toFixed(4) : '$' + v.toFixed(3);
  }
  function fmtKiB(bytes) {
    if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return '';
    return (bytes / 1024).toFixed(1) + ' KiB';
  }
  function shortDate(ts) {
    if (!ts) return '—';
    return ts.replace('T', ' ').slice(0, 16) + 'Z';
  }
  function isoDay(ts) {
    return ts ? String(ts).slice(0, 10) : '—';
  }
  function fmtScore(v, thr) {
    if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
    const rounded = Math.round(v);
    const bounds = [60];
    if (typeof thr === 'number' && Number.isFinite(thr)) bounds.push(thr);
    for (const b of bounds) {
      if (v < b && rounded >= b) {
        const floored = Math.floor(v * 10) / 10;
        return Math.min(floored, Number((b - 0.1).toFixed(1))).toFixed(1);
      }
    }
    return String(rounded);
  }
  function fmtScoreVal(v) {
    if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
    const r = Number(v.toFixed(1));
    return Number.isInteger(r) ? String(r) : r.toFixed(1);
  }
  function fmtThr(v) {
    if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
    const s = v > 0 && v <= 1 ? Number((v * 100).toFixed(1)) : Number(v.toFixed(1));
    return Number.isInteger(s) ? String(s) : s.toFixed(1);
  }
  function modeLabel(m) {
    return m === 'code' ? 'module' : m;
  }
  function modeToHash(m) {
    return m === 'code' ? 'module' : m;
  }
  function hashToMode(m) {
    if (m === 'module') return 'code';
    if (m === 'file' || m === 'structure' || m === 'code') return m;
    return null;
  }
  function classifyScore(score) {
    if (!score || score.choice !== 'fail') return null;
    if (score.severity === 'error') return 'hard';
    if (score.severity === 'warning') return 'borderline';
    const val = typeof score.score === 'number'
      ? score.score
      : (typeof score.pass_probability === 'number' ? Number((score.pass_probability * 100).toFixed(1)) : null);
    if (val !== null) return val < 60 ? 'hard' : 'borderline';
    if (score.model_choice === 'fail') return 'hard';
    if (score.model_choice === 'borderline') return 'borderline';
    return 'hard';
  }
  function countFileFindings(checks) {
    let hard = 0, borderline = 0;
    for (const score of Object.values(checks || {})) {
      const k = classifyScore(score);
      if (k === 'hard') hard += 1;
      else if (k === 'borderline') borderline += 1;
    }
    return { total: hard + borderline, hard, borderline };
  }
  function countCheckSummaryFindings(c) {
    const total = Math.max(0, c.total - c.passed);
    const hard = Math.max(0, Math.min(total, c.total - c.raw_passed));
    return { total, hard, borderline: Math.max(0, total - hard) };
  }
  function computeNiceTicks(maxVal) {
    const safeMax = Number.isFinite(maxVal) && maxVal > 0 ? maxVal : 4;
    const rawStep = safeMax / 3;
    const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
    const norm = rawStep / mag;
    const niceMult = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10;
    const step = Math.max(1, niceMult * mag);
    const top = Math.max(step, Math.ceil(safeMax / step) * step);
    const ticks = [];
    for (let v = 0; v <= top; v += step) ticks.push(v);
    return { max: top, ticks };
  }
  function historyUnitLabel(mode) {
    if (mode === 'file') return 'files';
    if (mode === 'code') return 'modules';
    return 'targets';
  }
  function pointDensity(p) {
    if (typeof p.errors_per_100 === 'number' && Number.isFinite(p.errors_per_100)) return p.errors_per_100;
    const denom = p.scored_targets || (p.files && p.files.length) || p.target_count || p.file_count || 0;
    const hard = p.findings ? p.findings.hard : 0;
    return denom > 0 ? (hard / denom) * 100 : 0;
  }
  function pointCleanRate(p) {
    if (typeof p.clean_target_rate === 'number' && Number.isFinite(p.clean_target_rate)) return p.clean_target_rate;
    return typeof p.raw_pass_rate === 'number' && Number.isFinite(p.raw_pass_rate) ? p.raw_pass_rate : 0;
  }
  const REPO_PALETTE = [
    '#2563eb',
    '#0d9488',
    '#d97706',
    '#7c3aed',
    '#dc2626',
    '#059669',
    '#db2777',
    '#475569',
  ];
  function repoColor(name) {
    const idx = (DATA.repos || []).findIndex((r) => r.name === name);
    return REPO_PALETTE[(idx >= 0 ? idx : 0) % REPO_PALETTE.length];
  }
  function preserveViewportAnchor(anchorSelector, fn) {
    const beforeEl = anchorSelector ? document.querySelector(anchorSelector) : null;
    const beforeTop = beforeEl ? beforeEl.getBoundingClientRect().top : null;
    fn();
    if (beforeTop !== null && anchorSelector) {
      const afterEl = document.querySelector(anchorSelector);
      if (afterEl) {
        const delta = afterEl.getBoundingClientRect().top - beforeTop;
        if (Math.abs(delta) > 0.5) {
          window.scrollBy(0, delta);
        }
      }
    }
  }
  function formatVersionLabel(prevVersion, currVersion) {
    const shorten = (v) => {
      const clean = String(v || '').replace(/-\\d+-g[0-9a-f]+$/i, '');
      const m = /^(v?\\d+\\.\\d+)\\.0$/.exec(clean);
      return m ? m[1] : clean;
    };
    if (prevVersion && prevVersion !== currVersion) {
      const p = shorten(prevVersion);
      const c = shorten(currVersion);
      return p !== c ? p + ' → ' + c : prevVersion + ' → ' + currVersion;
    }
    return 'rubric Δ';
  }
  function sharedPathPrefix(paths) {
    if (!paths || paths.length < 2) return '';
    const dirLists = paths.map((p) => {
      const parts = String(p).split('/');
      return parts.length > 1 ? parts.slice(0, -1) : [];
    });
    let common = dirLists[0];
    for (let i = 1; i < dirLists.length && common.length > 0; i += 1) {
      const next = dirLists[i];
      let k = 0;
      while (k < common.length && k < next.length && common[k] === next[k]) k += 1;
      common = common.slice(0, k);
    }
    return common.length > 0 ? common.join('/') + '/' : '';
  }
  function renderShortPath(fullPath, prefix) {
    const rel = prefix && fullPath.startsWith(prefix) ? fullPath.slice(prefix.length) : fullPath;
    const slash = rel.lastIndexOf('/');
    if (slash === -1) {
      return '<span class="file-name" title="' + esc(fullPath) + '">' + esc(rel) + '</span>';
    }
    return '<span title="' + esc(fullPath) + '"><span class="file-dir">' + esc(rel.slice(0, slash + 1)) + '</span><span class="file-name">' + esc(rel.slice(slash + 1)) + '</span></span>';
  }
  function renderThresholdCell(threshold) {
    const norm = typeof threshold === 'number' && threshold > 0 && threshold <= 1 ? threshold * 100 : threshold;
    const isCustom = typeof norm === 'number' && Math.abs(norm - 80) > 1e-9;
    const thrLabel = fmtThr(norm);
    if (!isCustom) return '<span class="muted numeric">&ge;' + thrLabel + '</span>';
    return '<span class="thr-custom" title="Non-default pass threshold &ge;' + thrLabel + ' (default is 80)"><span class="thr-dot" aria-hidden="true"></span>&ge;' + thrLabel + '</span>';
  }
  function renderErrorsInline(fc) {
    if (!fc || fc.total === 0) return '<span class="pill pass">clean</span>';
    if (fc.hard > 0) {
      return '<span class="num-err">' + fc.hard + '</span>' + (fc.borderline > 0 ? '<span class="num-sub">+' + fc.borderline + 'w</span>' : '');
    }
    return '<span class="muted numeric">0</span><span class="num-sub">+' + fc.borderline + 'w</span>';
  }
  function heatCellStyle(c) {
    if (c.hard_failed === 0 && c.borderline_failed === 0) return { bg: '#ecfdf5', fg: '#14532d' };
    if (c.hard_failed === 0) return { bg: '#fffbeb', fg: '#78350f' };
    const hardRate = c.total > 0 ? c.hard_failed / c.total : 1;
    if (hardRate >= 0.35) return { bg: '#fecdd3', fg: '#881337' };
    if (hardRate >= 0.15) return { bg: '#ffe4e6', fg: '#9f1239' };
    return { bg: '#fff1f2', fg: '#991b1b' };
  }
  function checkLabelWithTip(cid) {
    const cat = DATA.catalog && DATA.catalog.checks_by_id ? DATA.catalog.checks_by_id[cid] : null;
    if (!cat) return '<code>' + esc(cid) + '</code>';
    return '<span class="tip-wrap"><span class="tip-trigger" tabindex="0">' + esc(cid) + '</span>'
      + '<div class="tip-card"><strong>' + esc(cat.instructions) + '</strong>'
      + '<div class="tip-pass"><strong>Pass:</strong> ' + esc(cat.criteria.pass) + '</div>'
      + '<div class="tip-fail"><strong>Fail:</strong> ' + esc(cat.criteria.fail) + '</div></div></span>';
  }

  function defaultHistoryMode() {
    const modes = DATA.modes_present || [];
    const repos = DATA.repos || [];
    const withTrend = modes.find((m) => repos.some((r) => r.by_mode && r.by_mode[m] && r.by_mode[m].points.length >= 2));
    return withTrend || modes[0] || 'file';
  }

  let selectedRepo = DATA.repos && DATA.repos.length > 0 ? DATA.repos[0].name : null;
  let selectedMode = null;
  let selectedRunIdx = null;
  let historyMode = defaultHistoryMode();
  let historyMetric = 'density';
  let heatmapMode = DATA.modes_present && DATA.modes_present.length > 0 ? DATA.modes_present[0] : 'file';
  let activeRule = '';
  let fileSearch = '';
  let failingOnly = true;
  let showAllFiles = false;
  let expandedFiles = new Set();
  let moduleSearch = '';
  let moduleFailingOnly = false;
  let heatSearch = '';
  let heatGroup = '';

  function ensureSelection() {
    if (!DATA.repos || DATA.repos.length === 0) return null;
    const repoObj = DATA.repos.find((r) => r.name === selectedRepo) || DATA.repos[0];
    selectedRepo = repoObj.name;
    if (!selectedMode || (selectedMode !== 'code' && !repoObj.by_mode[selectedMode])) {
      selectedMode = repoObj.modes[0] || null;
    }
    const series = selectedMode ? repoObj.by_mode[selectedMode] || null : null;
    if (!series) return { repoObj, series: null, run: null };
    if (selectedRunIdx === null || selectedRunIdx < 0 || selectedRunIdx >= series.points.length) {
      selectedRunIdx = series.points.length - 1;
    }
    return { repoObj, series, run: series.points[selectedRunIdx] };
  }

  function buildHash() {
    const params = new URLSearchParams();
    if (selectedRepo) params.set('repo', selectedRepo);
    if (selectedMode) params.set('mode', modeToHash(selectedMode));
    if (activeRule) params.set('rule', activeRule);
    const s = params.toString();
    return s ? '#' + s : '';
  }

  function syncUrlHash() {
    const next = buildHash();
    if (!next || window.location.hash === next) return;
    try {
      if (window.history && window.history.replaceState) {
        window.history.replaceState(null, '', next);
      }
    } catch (_) {
      // Ignore restricted history environments
    }
  }

  function applyHashState() {
    const raw = (window.location.hash || '').replace(/^#/, '');
    if (!raw) return;
    const params = new URLSearchParams(raw);
    const repoParam = params.get('repo');
    if (repoParam && DATA.repos && DATA.repos.some((r) => r.name === repoParam)) {
      selectedRepo = repoParam;
      selectedRunIdx = null;
      showAllFiles = false;
      expandedFiles = new Set();
    }
    const modeParam = hashToMode(params.get('mode'));
    if (modeParam) {
      selectedMode = modeParam;
      selectedRunIdx = null;
      if (DATA.heatmaps && DATA.heatmaps[modeParam]) {
        heatmapMode = modeParam;
      }
    }
    const ruleParam = (params.get('rule') || '').trim();
    activeRule = ruleParam;
    if (selectedMode === 'code') {
      moduleSearch = ruleParam;
    } else {
      fileSearch = ruleParam;
    }
  }

  function renderVersionMarkers(points, xAt, padT, bottomY) {
    return points.map((p, i) => {
      if (!p.version_changed) return '';
      const x = xAt(i);
      const prev = i > 0 ? points[i - 1] : null;
      const shortLabel = formatVersionLabel(prev ? prev.judge_version : null, p.judge_version);
      const fullTip = esc(p.change_reasons.join(' | '));
      const anchor = x > 700 ? 'end' : x < 120 ? 'start' : 'middle';
      return '<g>'
        + '<line x1="' + x.toFixed(1) + '" y1="' + padT + '" x2="' + x.toFixed(1) + '" y2="' + bottomY + '" stroke="#d97706" stroke-width="1.3" stroke-dasharray="4 3"/>'
        + '<text x="' + x.toFixed(1) + '" y="' + (padT - 6) + '" text-anchor="' + anchor + '" font-size="10" font-weight="600" fill="#b45309">' + esc(shortLabel) + '<title>Rubric / judge change: ' + fullTip + '</title></text>'
        + '</g>';
    }).join('');
  }

  function isRubricOrVersionBoundary(prev, curr) {
    if (!prev || !curr) return false;
    if (curr.version_changed) return true;
    if (prev.judge_version !== curr.judge_version) return true;
    if (prev.rubrics_digest !== curr.rubrics_digest) return true;
    return false;
  }

  function renderMultiRepoHistorySvg(seriesList, metric) {
    const W = 1160, H = 200, padL = 54, padR = 72, padT = 24, padB = 30;
    const innerPadX = 24;
    const xMin = padL + innerPadX;
    const xMax = W - padR - innerPadX;
    const plotH = H - padT - padB;
    const unit = historyUnitLabel(historyMode);

    const allPoints = [];
    for (const s of seriesList) {
      for (const p of s.points) allPoints.push(p);
    }

    const timestamps = allPoints.map((p) => Date.parse(p.timestamp)).filter((t) => Number.isFinite(t));
    const minT = timestamps.length > 0 ? Math.min(...timestamps) : NaN;
    const maxT = timestamps.length > 0 ? Math.max(...timestamps) : NaN;
    const hasTimeSpan = Number.isFinite(minT) && Number.isFinite(maxT) && maxT > minT;

    const xFor = (p, idx, len) => {
      const t = Date.parse(p.timestamp);
      if (hasTimeSpan && Number.isFinite(t)) {
        return xMin + ((t - minT) / (maxT - minT)) * (xMax - xMin);
      }
      if (len > 1) return xMin + (idx / (len - 1)) * (xMax - xMin);
      return (xMin + xMax) / 2;
    };

    let yTicks;
    let yAt;
    let formatTick;
    let valOf;
    let formatEndVal;
    let ariaVal;
    if (metric === 'clean') {
      yTicks = [0, 0.25, 0.5, 0.75, 1];
      yAt = (v) => padT + (1 - Math.max(0, Math.min(1, v))) * plotH;
      formatTick = (g) => Math.round(g * 100) + '%';
      valOf = (p) => pointCleanRate(p);
      formatEndVal = (v) => pct(v, 1);
      ariaVal = (v) => pct(v, 1) + ' clean';
    } else if (metric === 'density') {
      const maxDensity = Math.max(...allPoints.map((p) => pointDensity(p)), 1);
      const axis = computeNiceTicks(maxDensity);
      yTicks = axis.ticks;
      yAt = (v) => padT + (1 - Math.max(0, Math.min(1, v / axis.max))) * plotH;
      formatTick = (g) => String(g);
      valOf = (p) => pointDensity(p);
      formatEndVal = (v) => v.toFixed(1);
      ariaVal = (v) => v.toFixed(1) + ' errors per 100 ' + unit;
    } else {
      const maxErr = Math.max(...allPoints.map((p) => p.findings ? p.findings.hard : 0), 1);
      const axis = computeNiceTicks(maxErr);
      yTicks = axis.ticks;
      yAt = (v) => padT + (1 - Math.max(0, Math.min(1, v / axis.max))) * plotH;
      formatTick = (g) => String(g);
      valOf = (p) => p.findings ? p.findings.hard : 0;
      formatEndVal = (v) => String(v);
      ariaVal = (v) => v + ' errors';
    }

    const gridLines = yTicks.map((g, idx) => {
      const y = yAt(g).toFixed(1);
      const stroke = idx === 0 ? '#cbd5e1' : '#e2e8f0';
      return '<line x1="' + padL + '" y1="' + y + '" x2="' + (W - padR) + '" y2="' + y + '" stroke="' + stroke + '" stroke-width="1"/>'
        + '<text x="' + (padL - 9) + '" y="' + (Number(y) + 4) + '" text-anchor="end" font-size="11" fill="#64748b">' + esc(formatTick(g)) + '</text>';
    }).join('');

    // Deduplicate version-change markers across repos when timestamps fall in the same scan batch
    const rawMarkers = [];
    for (const s of seriesList) {
      s.points.forEach((p, i) => {
        if (!p.version_changed) return;
        const prev = i > 0 ? s.points[i - 1] : null;
        rawMarkers.push({
          x: xFor(p, i, s.points.length),
          label: formatVersionLabel(prev ? prev.judge_version : null, p.judge_version),
          reasons: p.change_reasons || [],
        });
      });
    }
    rawMarkers.sort((a, b) => a.x - b.x);
    const mergedMarkers = [];
    for (const m of rawMarkers) {
      const last = mergedMarkers[mergedMarkers.length - 1];
      if (last && Math.abs(m.x - last.x) <= 36) {
        if (!last.labels.includes(m.label)) last.labels.push(m.label);
        for (const r of m.reasons) {
          if (!last.reasons.includes(r)) last.reasons.push(r);
        }
      } else {
        mergedMarkers.push({ x: m.x, labels: [m.label], reasons: [...m.reasons] });
      }
    }
    const versionLines = mergedMarkers.map((m) => {
      const x = m.x;
      const anchor = x > W - padR - 95 ? 'end' : x < padL + 95 ? 'start' : 'middle';
      const shortLabel = m.labels[0] + (m.labels.length > 1 ? ' (+' + (m.labels.length - 1) + ')' : '');
      const fullTip = esc(m.reasons.join(' | ') || shortLabel);
      return '<g>'
        + '<line x1="' + x.toFixed(1) + '" y1="' + padT + '" x2="' + x.toFixed(1) + '" y2="' + (H - padB) + '" stroke="#d97706" stroke-width="1.4" stroke-dasharray="4 3"/>'
        + '<text x="' + x.toFixed(1) + '" y="' + (padT - 8) + '" text-anchor="' + anchor + '" font-size="10.5" font-weight="600" fill="#b45309">' + esc(shortLabel) + '<title>Rubric / judge change: ' + fullTip + '</title></text>'
        + '</g>';
    }).join('');

    // Render non-selected repos first so the selected repo sits cleanly on top
    const orderedSeries = [
      ...seriesList.filter((s) => s.repo !== selectedRepo),
      ...seriesList.filter((s) => s.repo === selectedRepo),
    ];

    const endLabels = [];
    const seriesMarkup = orderedSeries.map((s) => {
      const isSelected = s.repo === selectedRepo;
      const coords = s.points.map((p, i) => ({
        x: xFor(p, i, s.points.length),
        y: yAt(valOf(p)),
        p,
        i,
      }));
      const lineOpacity = isSelected ? '1' : '0.82';
      const strokeW = isSelected ? '2.8' : '2';
      const lineParts = [];
      if (coords.length >= 2) {
        let seg = [coords[0]];
        const flushSolid = () => {
          if (seg.length < 2) return;
          const pts = seg.map((pt) => pt.x.toFixed(1) + ',' + pt.y.toFixed(1)).join(' ');
          lineParts.push(
            '<polyline class="history-series-hit" data-history-repo="' + esc(s.repo) + '" fill="none" stroke="transparent" stroke-width="12" points="' + pts + '"/>'
            + '<polyline data-comparable-segment="true" fill="none" stroke="' + s.color + '" stroke-opacity="' + lineOpacity + '" stroke-width="' + strokeW + '" stroke-linecap="round" stroke-linejoin="round" points="' + pts + '"/>'
          );
        };
        for (let idx = 1; idx < coords.length; idx += 1) {
          const prevPt = coords[idx - 1];
          const currPt = coords[idx];
          if (isRubricOrVersionBoundary(prevPt.p, currPt.p)) {
            flushSolid();
            const bridgeTip = esc(s.repo + ': rubric / judge change between snapshots — not directly comparable');
            lineParts.push(
              '<line class="history-series-hit" data-history-repo="' + esc(s.repo) + '" x1="' + prevPt.x.toFixed(1) + '" y1="' + prevPt.y.toFixed(1) + '" x2="' + currPt.x.toFixed(1) + '" y2="' + currPt.y.toFixed(1) + '" stroke="transparent" stroke-width="12"><title>' + bridgeTip + '</title></line>'
              + '<line data-boundary-crossing="true" x1="' + prevPt.x.toFixed(1) + '" y1="' + prevPt.y.toFixed(1) + '" x2="' + currPt.x.toFixed(1) + '" y2="' + currPt.y.toFixed(1) + '" stroke="#94a3b8" stroke-opacity="0.7" stroke-width="1.5" stroke-dasharray="4 4"><title>' + bridgeTip + '</title></line>'
            );
            seg = [currPt];
          } else {
            seg.push(currPt);
          }
        }
        flushSolid();
      }
      const lines = lineParts.join('');

      if (coords.length > 0) {
        const last = coords[coords.length - 1];
        endLabels.push({
          repo: s.repo,
          color: s.color,
          isSelected,
          x: last.x + 10,
          y: last.y,
          text: formatEndVal(valOf(last.p)),
        });
      }

      const dots = coords.map((pt) => {
        const isInspected = isSelected && historyMode === selectedMode && pt.i === selectedRunIdx;
        const r = isInspected ? 5.8 : (isSelected ? 5 : 4.2);
        const densityVal = pointDensity(pt.p);
        const cleanVal = pointCleanRate(pt.p);
        const targetDenom = pt.p.scored_targets || pt.p.target_count || pt.p.file_count || 0;
        const tip = esc(
          s.repo + ' · ' + shortDate(pt.p.timestamp) + ' · ' + pt.p.commit_short + (pt.p.dirty ? ' (dirty)' : '')
          + '\\nErrors / 100 ' + unit + ': ' + densityVal.toFixed(1) + ' (' + pt.p.findings.hard + ' across ' + targetDenom + ' ' + unit + ')'
          + '\\nErrors (<60): ' + pt.p.findings.hard + ' (+' + pt.p.findings.borderline + ' borderline)'
          + '\\nClean ' + unit + ': ' + pct(cleanVal) + (targetDenom > 0 ? ' (' + pt.p.clean_targets + '/' + targetDenom + ')' : '')
          + (pt.p.version_changed ? '\\nChange: ' + pt.p.change_reasons.join('; ') : '')
        );
        return '<g class="chart-point" role="button" tabindex="0" data-history-point="1" data-history-repo="' + esc(s.repo) + '" data-history-run-idx="' + pt.i + '" aria-label="' + esc(s.repo + ' ' + isoDay(pt.p.timestamp) + ' ' + ariaVal(valOf(pt.p))) + '">'
          + '<circle cx="' + pt.x.toFixed(1) + '" cy="' + pt.y.toFixed(1) + '" r="11" fill="transparent"><title>' + tip + '</title></circle>'
          + (isInspected ? '<circle cx="' + pt.x.toFixed(1) + '" cy="' + pt.y.toFixed(1) + '" r="8.5" fill="none" stroke="' + s.color + '" stroke-opacity="0.32" stroke-width="2"/>' : '')
          + '<circle cx="' + pt.x.toFixed(1) + '" cy="' + pt.y.toFixed(1) + '" r="' + r + '" fill="' + s.color + '" stroke="#fff" stroke-width="1.6"><title>' + tip + '</title></circle>'
          + '</g>';
      }).join('');

      return '<g>' + lines + dots + '</g>';
    }).join('');

    // Avoid vertical collisions among right-end value labels
    endLabels.sort((a, b) => a.y - b.y);
    for (let i = 1; i < endLabels.length; i += 1) {
      if (endLabels[i].y - endLabels[i - 1].y < 13) {
        endLabels[i].y = Math.min(H - padB - 2, endLabels[i - 1].y + 13);
      }
    }
    const endLabelSvg = endLabels.map((lbl) =>
      '<text x="' + Math.min(W - 4, lbl.x).toFixed(1) + '" y="' + (lbl.y + 3.5).toFixed(1) + '" text-anchor="start" font-size="10.5" font-weight="' + (lbl.isSelected ? '700' : '600') + '" fill="' + lbl.color + '">' + esc(lbl.text) + '</text>'
    ).join('');

    // Build clean, non-overlapping X-axis date ticks across all repos
    const rawTicks = [];
    for (const s of seriesList) {
      s.points.forEach((p, i) => {
        rawTicks.push({ x: xFor(p, i, s.points.length), timestamp: p.timestamp });
      });
    }
    rawTicks.sort((a, b) => a.x - b.x);
    const clusters = [];
    for (const tk of rawTicks) {
      const last = clusters[clusters.length - 1];
      if (last && Math.abs(tk.x - last.x) <= 40) continue;
      clusters.push({ x: tk.x, timestamp: tk.timestamp });
    }
    const chosenTicks = [];
    if (clusters.length <= 6) {
      for (const c of clusters) {
        if (chosenTicks.length === 0 || c.x - chosenTicks[chosenTicks.length - 1].x >= 92) {
          chosenTicks.push(c);
        }
      }
      if (clusters.length >= 2 && chosenTicks[chosenTicks.length - 1] !== clusters[clusters.length - 1]) {
        const lastCluster = clusters[clusters.length - 1];
        if (chosenTicks.length > 1 && lastCluster.x - chosenTicks[chosenTicks.length - 1].x < 92) {
          chosenTicks[chosenTicks.length - 1] = lastCluster;
        } else if (lastCluster.x - chosenTicks[0].x >= 70) {
          chosenTicks.push(lastCluster);
        }
      }
    } else {
      const step = Math.ceil((clusters.length - 1) / 5);
      for (let i = 0; i < clusters.length; i += step) {
        chosenTicks.push(clusters[i]);
      }
      const lastCluster = clusters[clusters.length - 1];
      if (chosenTicks[chosenTicks.length - 1] !== lastCluster) {
        if (lastCluster.x - chosenTicks[chosenTicks.length - 1].x < 92) {
          chosenTicks[chosenTicks.length - 1] = lastCluster;
        } else {
          chosenTicks.push(lastCluster);
        }
      }
    }
    const dayCounts = {};
    for (const tk of chosenTicks) {
      const d = isoDay(tk.timestamp);
      dayCounts[d] = (dayCounts[d] || 0) + 1;
    }
    const hasSameDay = Object.values(dayCounts).some((n) => n > 1);
    const xLabels = chosenTicks.map((tk, idx) => {
      const labelText = hasSameDay ? tk.timestamp.replace('T', ' ').slice(5, 16) : isoDay(tk.timestamp);
      const anchor = idx === 0 && tk.x < padL + 60
        ? 'start'
        : (idx === chosenTicks.length - 1 && tk.x > W - padR - 60 ? 'end' : 'middle');
      return '<text x="' + tk.x.toFixed(1) + '" y="' + (H - 10) + '" text-anchor="' + anchor + '" font-size="10.5" fill="#64748b">' + esc(labelText) + '</text>';
    }).join('');

    return {
      hasVersionChanges: mergedMarkers.length > 0,
      svg: '<svg class="trend-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Score history chart across repositories">'
        + gridLines + versionLines + seriesMarkup + endLabelSvg + xLabels + '</svg>',
    };
  }

  function showHistoryTooltip(pointEl) {
    const stage = document.getElementById('history-chart-stage');
    const tipEl = document.getElementById('history-tooltip');
    if (!stage || !tipEl || !pointEl) return;
    const repoName = pointEl.dataset.historyRepo;
    const runIdx = Number(pointEl.dataset.historyRunIdx);
    const repoObj = (DATA.repos || []).find((r) => r.name === repoName);
    const series = repoObj && repoObj.by_mode ? repoObj.by_mode[historyMode] : null;
    const pt = series && series.points ? series.points[runIdx] : null;
    if (!pt) return;
    const color = repoColor(repoName);
    const unit = historyUnitLabel(historyMode);
    const densityVal = pointDensity(pt);
    const cleanVal = pointCleanRate(pt);
    const targetDenom = pt.scored_targets || pt.target_count || pt.file_count || 0;
    const changeHtml = pt.version_changed
      ? '<div class="chart-tooltip-note">Change: ' + esc(pt.change_reasons.join(' · ')) + '</div>'
      : '';
    tipEl.innerHTML =
      '<div class="chart-tooltip-head"><span class="history-legend-dot" style="background:' + color + '"></span><span>' + esc(repoName) + '</span></div>'
      + '<div class="chart-tooltip-meta">' + esc(shortDate(pt.timestamp)) + ' · ' + esc(pt.commit_short) + (pt.dirty ? ' (dirty)' : '') + ' · ' + esc(pt.judge_version) + '</div>'
      + '<div class="chart-tooltip-row"><span>Errors / 100 ' + esc(unit) + '</span><strong>' + densityVal.toFixed(1) + '</strong></div>'
      + '<div class="chart-tooltip-row"><span>Errors (&lt;60)</span><strong>' + pt.findings.hard + ' (+' + pt.findings.borderline + 'w)</strong></div>'
      + '<div class="chart-tooltip-row"><span>Clean ' + esc(unit) + '</span><strong>' + pct(cleanVal) + (targetDenom > 0 ? ' (' + pt.clean_targets + '/' + targetDenom + ')' : '') + '</strong></div>'
      + changeHtml
      + '<div class="chart-tooltip-hint">Click point to inspect this snapshot</div>';
    tipEl.hidden = false;

    const stageRect = stage.getBoundingClientRect();
    const ptRect = pointEl.getBoundingClientRect();
    const centerX = ptRect.left - stageRect.left + ptRect.width / 2;
    const topY = ptRect.top - stageRect.top;
    const tipW = tipEl.offsetWidth || 230;
    const tipH = tipEl.offsetHeight || 110;
    let left = centerX + 14;
    if (left + tipW > stageRect.width - 8) {
      left = Math.max(8, centerX - tipW - 14);
    }
    let top = topY - tipH / 2;
    top = Math.max(6, Math.min(Math.max(6, stageRect.height - tipH - 6), top));
    tipEl.style.left = left.toFixed(0) + 'px';
    tipEl.style.top = top.toFixed(0) + 'px';
  }

  function hideHistoryTooltip() {
    const tipEl = document.getElementById('history-tooltip');
    if (tipEl) tipEl.hidden = true;
  }

  function renderHistory() {
    const container = document.getElementById('history-root');
    if (!container) return;
    const repos = DATA.repos || [];
    const modes = DATA.modes_present || [];
    if (repos.length === 0 || modes.length === 0) {
      container.innerHTML = '<div class="empty-state">No repository snapshots found in <code>runs/*.json</code>.</div>';
      return;
    }
    if (!modes.includes(historyMode)) historyMode = defaultHistoryMode();

    const seriesList = repos
      .map((r) => {
        const s = r.by_mode && r.by_mode[historyMode];
        return s && s.points && s.points.length > 0
          ? { repo: r.name, color: repoColor(r.name), points: s.points, latest: s.latest, previous: s.previous }
          : null;
      })
      .filter(Boolean);

    const hasTrend = seriesList.some((s) => s.points.length >= 2);
    const unit = historyUnitLabel(historyMode);
    const densitySub = historyMode === 'structure'
      ? 'All tracked repos · Errors / 100 (lower is better)'
      : 'All tracked repos · Errors / 100 ' + unit + ' (lower is better)';
    const subtitle = historyMetric === 'density'
      ? densitySub
      : (historyMetric === 'clean'
        ? 'All tracked repos · Clean ' + unit + ' with 0 errors (higher is better)'
        : 'All tracked repos · Open errors (<60, lower is better)');

    const metricTabs =
      '<div class="tabs" role="tablist" aria-label="History metric">'
      + '<button type="button" role="tab" aria-selected="' + (historyMetric === 'density' ? 'true' : 'false') + '" class="tab-btn' + (historyMetric === 'density' ? ' active' : '') + '" data-history-metric="density">Errors / 100</button>'
      + '<button type="button" role="tab" aria-selected="' + (historyMetric === 'errors' ? 'true' : 'false') + '" class="tab-btn' + (historyMetric === 'errors' ? ' active' : '') + '" data-history-metric="errors">Errors</button>'
      + '<button type="button" role="tab" aria-selected="' + (historyMetric === 'clean' ? 'true' : 'false') + '" class="tab-btn' + (historyMetric === 'clean' ? ' active' : '') + '" data-history-metric="clean">Clean %</button>'
      + '</div>';

    const modeTabs =
      '<div class="tabs" role="tablist" aria-label="History mode">'
      + modes.map((m) =>
        '<button type="button" role="tab" aria-selected="' + (m === historyMode ? 'true' : 'false') + '" class="tab-btn' + (m === historyMode ? ' active' : '') + '" data-history-mode="' + esc(m) + '">' + esc(modeLabel(m)) + '</button>'
      ).join('')
      + '</div>';

    const header =
      '<div class="panel-head" id="history-panel-head">'
      + '<div><h2>Score history</h2><div class="muted" style="font-size:.8rem">' + esc(subtitle) + '</div></div>'
      + '<div class="history-controls">'
      + metricTabs
      + '<div class="mode-control"><span class="control-label">Mode</span>' + modeTabs + '</div>'
      + '</div>'
      + '</div>';

    if (!hasTrend) {
      const timestamps = seriesList.map((s) => s.latest.timestamp).sort();
      const firstDay = timestamps.length > 0 ? isoDay(timestamps[0]) : '—';
      const rightMeta = seriesList.length > 0
        ? seriesList.length + ' repo' + (seriesList.length === 1 ? '' : 's') + ' · 1 snapshot each'
        : 'No snapshots in ' + modeLabel(historyMode) + ' mode';
      container.innerHTML = header
        + '<div class="single-run-note" id="history-single-run-note" style="margin-bottom:0">'
        + '<span>First snapshot ' + esc(firstDay) + ' · trend appears after the next run</span>'
        + '<span class="muted numeric">' + esc(rightMeta) + '</span>'
        + '</div>';
      return;
    }

    const chart = renderMultiRepoHistorySvg(seriesList, historyMetric);

    const legendButtons = seriesList.map((s) => {
      const isSelected = s.repo === selectedRepo;
      const crossedBoundary = Boolean(s.previous && isRubricOrVersionBoundary(s.previous, s.latest));
      let valText;
      let deltaHtml = '';
      if (historyMetric === 'density') {
        const curr = pointDensity(s.latest);
        valText = curr.toFixed(1) + '/100';
        if (s.previous && !crossedBoundary) {
          const dd = curr - pointDensity(s.previous);
          const cls = dd < -0.05 ? 'tone-good' : dd > 0.05 ? 'tone-bad' : 'muted';
          const text = Math.abs(dd) < 0.05 ? '±0.0' : (dd > 0 ? '+' + dd.toFixed(1) : dd.toFixed(1));
          deltaHtml = '<span class="history-legend-delta ' + cls + '">' + text + '</span>';
        }
      } else if (historyMetric === 'clean') {
        const curr = pointCleanRate(s.latest);
        valText = pct(curr);
        if (s.previous && !crossedBoundary) {
          const dp = (curr - pointCleanRate(s.previous)) * 100;
          const cls = dp > 0.05 ? 'tone-good' : dp < -0.05 ? 'tone-bad' : 'muted';
          const text = Math.abs(dp) < 0.05 ? '±0.0pp' : (dp > 0 ? '+' : '') + dp.toFixed(1) + 'pp';
          deltaHtml = '<span class="history-legend-delta ' + cls + '">' + text + '</span>';
        }
      } else {
        valText = s.latest.findings.hard + ' err';
        if (s.previous && !crossedBoundary) {
          const dh = s.latest.findings.hard - s.previous.findings.hard;
          const cls = dh < 0 ? 'tone-good' : dh > 0 ? 'tone-bad' : 'muted';
          deltaHtml = '<span class="history-legend-delta ' + cls + '">' + (dh > 0 ? '+' + dh : dh === 0 ? '±0' : String(dh)) + '</span>';
        }
      }
      if (crossedBoundary) {
        const reasonTip = s.latest.change_reasons && s.latest.change_reasons.length > 0
          ? s.latest.change_reasons.join('; ')
          : 'Rubric or judge version changed since previous run';
        deltaHtml = '<span class="history-legend-delta muted" data-rubric-delta="true" title="' + esc(reasonTip) + '">— rubric Δ</span>';
      }
      return '<button type="button" class="history-legend-btn' + (isSelected ? ' selected' : '') + '" data-history-repo="' + esc(s.repo) + '" aria-pressed="' + (isSelected ? 'true' : 'false') + '">'
        + '<span class="history-legend-dot" style="background:' + s.color + '"></span>'
        + '<span class="history-legend-name">' + esc(s.repo) + '</span>'
        + '<span class="history-legend-val">' + esc(valText) + '</span>'
        + deltaHtml
        + '</button>';
    }).join('');

    const versionHint = chart.hasVersionChanges
      ? '<span class="legend-item muted" style="margin-left:auto;font-size:.75rem"><span class="legend-swatch dashed-amber"></span>Version / rubric change</span>'
      : '<span class="muted" style="margin-left:auto;font-size:.75rem">Click a repo or point to inspect</span>';

    container.innerHTML = header
      + '<div class="chart-box history-panel-box">'
      + '<div class="history-legend">' + legendButtons + versionHint + '</div>'
      + '<div class="chart-stage" id="history-chart-stage">'
      + '<div class="svg-wrap">' + chart.svg + '</div>'
      + '<div class="chart-tooltip" id="history-tooltip" hidden></div>'
      + '</div>'
      + '</div>';
  }

  function renderFixtureTrendSvg(points) {
    const W = 820, H = 190, padL = 50, padR = 24, padT = 24, padB = 32;
    const innerPadX = 18;
    const xMin = padL + innerPadX;
    const xMax = W - padR - innerPadX;
    const plotH = H - padT - padB;
    const xAt = (i) => points.length <= 1 ? (xMin + xMax) / 2 : xMin + (i / (points.length - 1)) * (xMax - xMin);
    const yAt = (v) => padT + (1 - Math.max(0, Math.min(1, v))) * plotH;

    const grid = [0, 0.5, 1].map((g) => {
      const y = yAt(g).toFixed(1);
      return '<line x1="' + padL + '" y1="' + y + '" x2="' + (W - padR) + '" y2="' + y + '" stroke="#e2e8f0" stroke-width="1"/>'
        + '<text x="' + (padL - 8) + '" y="' + (Number(y) + 4) + '" text-anchor="end" font-size="11" fill="#64748b">' + Math.round(g * 100) + '%</text>';
    }).join('');

    const versionLines = renderVersionMarkers(points, xAt, padT, H - padB);

    const coords = points.map((p, i) => xAt(i).toFixed(1) + ',' + yAt(p.check_pass_rate).toFixed(1));
    const line = coords.length >= 2
      ? '<polyline fill="none" stroke="#15803d" stroke-width="2.2" points="' + coords.join(' ') + '"/>'
      : '';

    const dots = points.map((p, i) => {
      const x = xAt(i).toFixed(1);
      const yPass = yAt(p.check_pass_rate).toFixed(1);
      const tip = esc(
        shortDate(p.timestamp) + ' · ' + p.judge_version
        + '\\nChecks passed: ' + p.checks_passed + '/' + p.checks_total + ' (' + pct(p.check_pass_rate) + ')'
        + '\\nMin margin: ' + (p.min_margin !== null ? fmtScoreVal(p.min_margin) : '—')
        + ' | Max jitter: ' + (p.max_jitter !== null ? fmtScoreVal(p.max_jitter) : '—')
      );
      return '<circle cx="' + x + '" cy="' + yPass + '" r="4.5" fill="#15803d" stroke="#fff" stroke-width="1.5"><title>' + tip + '</title></circle>';
    }).join('');

    const step = Math.max(1, Math.ceil(points.length / 6));
    const labels = points.map((p, i) => {
      if (i !== 0 && i !== points.length - 1 && i % step !== 0) return '';
      const x = xAt(i);
      const anchor = i === 0 ? 'start' : (i === points.length - 1 ? 'end' : 'middle');
      const shortVer = String(p.judge_version || '').replace(/-\\d+-g[0-9a-f]+$/i, '');
      return '<text x="' + x.toFixed(1) + '" y="' + (H - 10) + '" text-anchor="' + anchor + '" font-size="10.5" fill="#64748b">' + esc(isoDay(p.timestamp) + (shortVer ? ' · ' + shortVer : '')) + '</text>';
    }).join('');

    return '<svg class="trend-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Rubric fixture pass rate trend">'
      + grid + versionLines + line + dots + labels + '</svg>';
  }

  function renderHeatmap() {
    const container = document.getElementById('heatmap-root');
    if (!container) return;
    const repos = DATA.repos || [];
    const modes = DATA.modes_present || [];
    if (repos.length === 0 || modes.length === 0) {
      container.innerHTML = '<div class="empty-state">No repository snapshots found in <code>runs/*.json</code>.</div>';
      return;
    }
    if (!DATA.heatmaps[heatmapMode]) heatmapMode = modes[0];
    const map = DATA.heatmaps[heatmapMode];
    const latestTag = DATA.catalog && DATA.catalog.agent_tooling ? DATA.catalog.agent_tooling.latest_tag : null;
    const groups = [...new Set(map.rows.map((r) => r.rubric_slug).filter(Boolean))].sort();
    const visibleRows = map.rows.filter((r) => {
      if (heatGroup && r.rubric_slug !== heatGroup) return false;
      if (heatSearch) {
        const q = heatSearch.toLowerCase();
        return r.check_id.toLowerCase().includes(q) || (r.rubric_slug || '').toLowerCase().includes(q);
      }
      return true;
    });

    const modeTabs = modes.map((m) =>
      '<button type="button" role="tab" aria-selected="' + (m === heatmapMode ? 'true' : 'false') + '" class="tab-btn' + (m === heatmapMode ? ' active' : '') + '" data-heat-mode="' + esc(m) + '">' + esc(modeLabel(m)) + '</button>'
    ).join('');
    const groupOptions = '<option value="">All rubrics</option>' + groups.map((g) =>
      '<option value="' + esc(g) + '"' + (g === heatGroup ? ' selected' : '') + '>' + esc(g) + '</option>'
    ).join('');

    const headerCols = repos.map((repo) => {
      const isSelected = repo.name === selectedRepo;
      const errSummary = repo.total_findings.total === 0
        ? '<span class="pill pass">clean</span>'
        : (repo.total_findings.hard > 0
          ? '<span class="num-err">' + repo.total_findings.hard + ' err</span>' + (repo.total_findings.borderline > 0 ? '<span class="num-sub">+' + repo.total_findings.borderline + 'w</span>' : '')
          : '<span class="muted numeric">0 err</span><span class="num-sub">+' + repo.total_findings.borderline + 'w</span>');
      const modeCoverage = repo.modes.length + ' ' + (repo.modes.length === 1 ? 'mode' : 'modes') + ' · last run ' + isoDay(repo.latest_timestamp);
      const outdatedBadge = repo.installed_status === 'outdated' && repo.installed_judge_code
        ? '<div><span class="pill warn" title="Installed judge-code skill is outdated">judge-code ' + esc(repo.installed_judge_code.ref || 'outdated') + (latestTag ? ' → ' + esc(latestTag) : '') + '</span></div>'
        : '';
      return '<th class="heat-repo-th' + (isSelected ? ' heat-col-selected' : '') + '">'
        + '<button type="button" class="repo-col-btn' + (isSelected ? ' selected' : '') + '" data-pick-repo="' + esc(repo.name) + '" aria-pressed="' + (isSelected ? 'true' : 'false') + '">'
        + '<div class="repo-col-title"><span class="repo-col-name">' + esc(repo.name) + '</span><span>' + errSummary + '</span></div>'
        + '<div class="repo-col-meta"><code>' + esc(repo.latest_commit_short) + '</code>' + (repo.latest_dirty ? ' <span class="pill warn">dirty</span>' : '') + ' · ' + esc(modeCoverage) + '</div>'
        + outdatedBadge
        + '</button></th>';
    }).join('');

    const bodyRows = visibleRows.map((row) => {
      const label = row.instructions
        ? '<span class="tip-wrap"><span class="tip-trigger" tabindex="0">' + esc(row.check_id) + '</span><div class="tip-card"><strong>' + esc(row.instructions) + '</strong><div class="tip-pass"><strong>Pass:</strong> ' + esc(row.pass_criteria) + '</div><div class="tip-fail"><strong>Fail:</strong> ' + esc(row.fail_criteria) + '</div></div></span>'
        : '<code>' + esc(row.check_id) + '</code>';
      const cells = repos.map((repo) => {
        const rName = repo.name;
        const isColSel = rName === selectedRepo;
        const c = row.by_repo[rName];
        if (!c) return '<td class="numeric muted' + (isColSel ? ' heat-col-selected' : '') + '">—</td>';
        const col = heatCellStyle(c);
        const isActiveCell = isColSel && selectedMode === heatmapMode && activeRule === row.check_id;
        let topLine;
        let subLine;
        if (c.hard_failed > 0) {
          topLine = c.hard_failed + ' err';
          subLine = (c.borderline_failed > 0 ? '+' + c.borderline_failed + 'w · ' : '') + 'of ' + c.total;
        } else if (c.borderline_failed > 0) {
          topLine = '0 err';
          subLine = '+' + c.borderline_failed + 'w · of ' + c.total;
        } else {
          topLine = 'clean';
          subLine = 'score ' + (typeof c.mean_score === 'number' ? fmtScoreVal(c.mean_score) : '—');
        }
        const tip = rName + ' · ' + row.check_id + ': ' + c.hard_failed + ' errors (<60), ' + c.borderline_failed + ' borderline of ' + c.total + ' (mean score ' + (typeof c.mean_score === 'number' ? fmtScoreVal(c.mean_score) + '/100' : '—') + ')';
        return '<td class="numeric' + (isColSel ? ' heat-col-selected' : '') + '">'
          + '<button type="button" class="heat-cell-btn' + (isActiveCell ? ' heat-cell-active' : '') + '" style="background:' + col.bg + ';color:' + col.fg + '" '
          + 'data-heat-cell-repo="' + esc(rName) + '" data-heat-cell-rule="' + esc(row.check_id) + '" data-heat-cell-mode="' + esc(heatmapMode) + '" '
          + 'aria-pressed="' + (isActiveCell ? 'true' : 'false') + '" title="' + esc(tip) + '">'
          + '<strong>' + esc(topLine) + '</strong><span>' + esc(subLine) + '</span>'
          + '</button></td>';
      }).join('');
      return '<tr><td>' + label + (row.rubric_slug ? ' <span class="muted" style="font-size:.74rem">' + esc(row.rubric_slug) + '</span>' : '') + '</td><td class="numeric">' + renderThresholdCell(row.threshold) + '</td>' + cells + '</tr>';
    }).join('');

    container.innerHTML =
      '<div class="controls" id="heatmap-controls">'
      + '<div class="mode-control"><span class="control-label">Mode</span><div class="tabs" role="tablist" aria-label="Heatmap mode">' + modeTabs + '</div></div>'
      + '<select id="heat-group-select" aria-label="Filter rubric group">' + groupOptions + '</select>'
      + '<input type="search" id="heat-search-input" placeholder="Search rule ID..." value="' + esc(heatSearch) + '">'
      + '<span class="muted numeric" style="margin-left:auto">' + visibleRows.length + ' of ' + map.rows.length + ' rules</span>'
      + '</div>'
      + '<div class="table-scroll"><table><thead><tr><th>Rule</th><th>Threshold</th>' + headerCols + '</tr></thead><tbody>' + bodyRows + '</tbody></table></div>';
  }

  function renderRulesBreakdownCard(run, checkEntries) {
    const checkRows = checkEntries.map(([cid, c]) => {
      const fc = countCheckSummaryFindings(c);
      const isActive = activeRule === cid;
      return '<tr class="rule-pick-row' + (isActive ? ' active-rule-row' : '') + '" role="button" tabindex="0" aria-pressed="' + (isActive ? 'true' : 'false') + '" data-filter-rule="' + esc(cid) + '">'
        + '<td class="rule-name-cell">' + checkLabelWithTip(cid) + (c.rubric_group ? '<span class="rule-slug-sub">' + esc(c.rubric_group) + '</span>' : '') + '</td>'
        + '<td class="numeric num-col">' + renderThresholdCell(c.threshold) + '</td>'
        + '<td class="numeric num-col">' + (fc.hard > 0 ? '<span class="num-err">' + fc.hard + '</span><span class="num-sub">/' + c.total + '</span>' : '<span class="muted">0</span>') + '</td>'
        + '<td class="numeric num-col">' + (fc.borderline > 0 ? '<span class="muted">' + fc.borderline + '</span>' : '<span class="muted">0</span>') + '</td>'
        + '<td class="numeric num-col">' + (typeof c.min_score === 'number' ? fmtScoreVal(c.min_score) : '—') + '</td>'
        + '<td class="numeric num-col">' + (typeof c.mean_score === 'number' ? fmtScoreVal(c.mean_score) : '—') + '</td>'
        + '</tr>';
    }).join('');

    const failingCount = checkEntries.filter(([, c]) => c.passed < c.total).length;
    return '<div class="sub-card" id="worst-rules-card">'
      + '<div class="panel-head"><h3>Worst-offending rules (' + failingCount + ' failing / ' + checkEntries.length + ')</h3><span class="muted numeric">' + esc(isoDay(run.timestamp)) + ' · <code>' + esc(run.commit_short) + '</code></span></div>'
      + '<div class="table-scroll"><table class="rules-table"><thead><tr><th>Rule</th><th class="num-col" title="Pass threshold (0-100)">Thr</th><th class="num-col" title="Errors (score < 60/100)">Err</th><th class="num-col" title="Borderline warnings (60..<pass bar)">Warn</th><th class="num-col" title="Minimum score (0-100)">Min</th><th class="num-col" title="Mean score (0-100)">Mean</th></tr></thead><tbody>' + checkRows + '</tbody></table></div>'
      + '</div>';
  }

  function renderModuleArchitectureView(repoObj, run) {
    if (!run || !run.modules || run.modules.length === 0) {
      return '<div class="quiet-note" id="module-architecture-slot"><span>Module architecture checks are off. Add <code>modules</code> / <code>moduleRoots</code> to enable.</span></div>';
    }
    const allModules = run.modules;
    const filtered = allModules.filter((m) => {
      if (moduleFailingOnly && m.status === 'scored' && m.failed_count === 0) return false;
      if (activeRule) {
        return (m.failing_checks || []).some((c) => c.check_id === activeRule);
      }
      if (moduleSearch) {
        const q = moduleSearch.toLowerCase();
        const checkIds = (m.failing_checks || []).map((c) => c.check_id).join(' ').toLowerCase();
        return m.name.toLowerCase().includes(q)
          || m.path.toLowerCase().includes(q)
          || checkIds.includes(q)
          || (m.error || '').toLowerCase().includes(q);
      }
      return true;
    });

    const rows = filtered.map((m) => {
      const sizeBits = [];
      if (m.file_count > 0) sizeBits.push(m.file_count + ' file' + (m.file_count === 1 ? '' : 's'));
      const kb = fmtKiB(m.bytes);
      if (kb) sizeBits.push(kb);
      const subMeta = '<div class="muted" style="font-size:.74rem"><code>' + esc(m.path) + '</code>' + (sizeBits.length ? ' · ' + esc(sizeBits.join(' · ')) : '') + '</div>';

      let statusCell;
      let detailCell;
      if (m.status === 'skipped') {
        statusCell = '<span class="pill warn">skipped: ' + esc(m.skip_reason || 'oversize') + '</span>';
        detailCell = '<span class="muted">' + esc(m.error || 'Skipped during scan') + '</span>';
      } else if (m.status === 'error') {
        statusCell = '<span class="pill fail">error</span>';
        detailCell = '<span class="tone-bad" style="font-size:.8rem">' + esc(m.error || 'Module scan failed') + '</span>';
      } else if (m.failed_count === 0) {
        statusCell = '<span class="pill pass">clean</span>';
        detailCell = '<span class="muted">All ' + m.total_checks + ' architectural checks passed</span>';
      } else {
        statusCell = renderErrorsInline({ total: m.failed_count, hard: m.hard_fail_count, borderline: m.borderline_count });
        detailCell = '<div class="rule-tags">' + m.failing_checks.map((c) => {
          const cls = 'rule-tag ' + (c.severity === 'hard' ? 'rule-tag-hard' : 'rule-tag-borderline') + (activeRule === c.check_id ? ' rule-tag-active' : '');
          const sText = typeof c.score === 'number' ? fmtScore(c.score, c.threshold) : 'fail';
          return '<button type="button" class="' + cls + '" data-filter-rule="' + esc(c.check_id) + '" aria-pressed="' + (activeRule === c.check_id ? 'true' : 'false') + '" title="' + esc(c.severity === 'hard' ? 'Error (score < 60/100)' : 'Borderline (score 60..<' + fmtThr(c.threshold) + '/100)') + '">' + esc(c.check_id) + ' (' + esc(sText) + ')</button>';
        }).join('') + '</div>';
      }

      return '<tr>'
        + '<td><strong>' + esc(m.name) + '</strong>' + subMeta + '</td>'
        + '<td class="numeric">' + statusCell + '</td>'
        + '<td class="numeric">' + (typeof m.min_score === 'number' ? fmtScoreVal(m.min_score) : '—') + '</td>'
        + '<td>' + detailCell + '</td>'
        + '</tr>';
    }).join('');

    const statusSummary = [
      run.modules_scored + '/' + allModules.length + ' scored',
      run.modules_skipped > 0 ? run.modules_skipped + ' skipped' : null,
      run.modules_errored > 0 ? run.modules_errored + ' errored' : null,
    ].filter(Boolean).join(' · ');

    const checkEntries = Object.entries(run.checks || {}).sort((a, b) => {
      const fa = countCheckSummaryFindings(a[1]);
      const fb = countCheckSummaryFindings(b[1]);
      return (fb.hard - fa.hard) || (fb.total - fa.total) || ((a[1].min_score ?? 100) - (b[1].min_score ?? 100)) || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
    });

    return '<div class="arch-card" id="module-architecture-section">'
      + '<div class="panel-head">'
      + '<div><h3>Feature / Module Architecture (' + allModules.length + ' module' + (allModules.length === 1 ? '' : 's') + ')</h3>'
      + '<div class="muted numeric" style="font-size:.78rem">' + esc(statusSummary) + ' · ' + esc(isoDay(run.timestamp)) + ' · <code>' + esc(run.commit_short) + '</code></div></div>'
      + '<div class="numeric">' + renderErrorsInline(run.findings) + '</div>'
      + '</div>'
      + '<div class="controls" style="margin-bottom:10px">'
      + '<input type="search" id="module-search-input" placeholder="Filter module, path, or rule..." value="' + esc(moduleSearch) + '">'
      + '<label class="toggle"><input type="checkbox" id="module-failing-only-toggle"' + (moduleFailingOnly ? ' checked' : '') + '> Failing &amp; skipped only</label>'
      + '<span class="muted numeric" style="margin-left:auto">' + filtered.length + ' of ' + allModules.length + ' shown</span>'
      + '</div>'
      + (filtered.length > 0
        ? '<div class="table-scroll"><table><thead><tr><th>Module</th><th>Errors</th><th>Min Score</th><th>Failing architectural checks</th></tr></thead><tbody>' + rows + '</tbody></table></div>'
        : '<p class="muted">No modules match the current filter.</p>')
      + '</div>'
      + (checkEntries.length > 0 ? renderRulesBreakdownCard(run, checkEntries) : '');
  }

  function renderRepoDetail() {
    const container = document.getElementById('repo-detail-root');
    if (!container) return;
    const sel = ensureSelection();
    if (!sel) {
      container.innerHTML = '<div class="empty-state">No repository snapshots recorded yet. Run <code>pnpm rubrics:scan --config &lt;config.json&gt;</code> to populate snapshots.</div>';
      return;
    }
    const { repoObj, series, run } = sel;

    const availableModes = [...repoObj.modes];
    if (!availableModes.includes('code')) availableModes.push('code');
    const modeTabs = availableModes.map((m) => {
      const mSeries = repoObj.by_mode[m];
      const isSelected = m === selectedMode;
      const errCount = mSeries ? mSeries.latest.findings.hard : null;
      const suffix = errCount === null ? '' : (errCount > 0 ? ' · ' + errCount : '');
      return '<button type="button" role="tab" aria-selected="' + (isSelected ? 'true' : 'false') + '" class="tab-btn' + (isSelected ? ' active' : '') + (!mSeries ? ' tab-muted' : '') + '" data-pick-mode="' + esc(m) + '">' + esc(modeLabel(m)) + esc(suffix) + '</button>';
    }).join('');

    const runMeta = series && run
      ? ' · Run ' + (selectedRunIdx + 1) + '/' + series.points.length + ' · ' + esc(run.model)
      : '';
    const headerMeta = '<code>' + esc(run ? run.commit_short : repoObj.latest_commit_short) + '</code>'
      + ((run ? run.dirty : repoObj.latest_dirty) ? ' <span class="pill warn">dirty</span>' : '')
      + ((run ? run.branch : repoObj.latest_branch) ? ' · ' + esc(run ? run.branch : repoObj.latest_branch) : '')
      + ' · ' + repoObj.modes.length + ' ' + (repoObj.modes.length === 1 ? 'mode' : 'modes')
      + ' · ' + esc(isoDay(run ? run.timestamp : repoObj.latest_timestamp))
      + runMeta;

    const detailHeader =
      '<div class="panel-head" id="detail-panel-head">'
      + '<div><h2>' + esc(repoObj.name) + '</h2><div class="muted numeric" style="font-size:.79rem;margin-top:2px">' + headerMeta + '</div></div>'
      + '<div class="mode-control" id="detail-mode-bar"><span class="control-label">Mode</span><div class="tabs" role="tablist" aria-label="Select inspection mode">' + modeTabs + '</div></div>'
      + '</div>';

    if (!series || !run) {
      container.innerHTML = detailHeader
        + '<div class="quiet-note" id="module-architecture-slot"><span>Module architecture checks are off. Add <code>modules</code> / <code>moduleRoots</code> to enable.</span></div>';
      return;
    }

    const activeRuleBanner = activeRule
      ? '<div class="filter-banner" id="active-rule-banner"><span>Filtered by rule <code>' + esc(activeRule) + '</code></span><button type="button" class="clear-btn" data-clear-rule>Clear filter &times;</button></div>'
      : '';

    const historicalRunBanner = selectedRunIdx < series.points.length - 1
      ? '<div class="hist-run-banner"><span>Inspecting historical snapshot <strong>Run ' + (selectedRunIdx + 1) + '/' + series.points.length + '</strong> (' + esc(shortDate(run.timestamp)) + ' · <code>' + esc(run.commit_short) + '</code>)</span><button type="button" class="clear-btn" data-select-run="' + (series.points.length - 1) + '">Jump to latest</button></div>'
      : '';

    const versionBanner = run.version_changed
      ? '<div class="version-banner"><strong>Rubric / judge change at this snapshot:</strong> ' + esc(run.change_reasons.join(' · ')) + '</div>'
      : '';

    let modeBody = '';
    if (selectedMode === 'code') {
      modeBody = renderModuleArchitectureView(repoObj, run);
    } else {
      const checkEntries = Object.entries(run.checks).sort((a, b) => {
        const fa = countCheckSummaryFindings(a[1]);
        const fb = countCheckSummaryFindings(b[1]);
        return (fb.hard - fa.hard)
          || (fb.total - fa.total)
          || ((a[1].min_score ?? 100) - (b[1].min_score ?? 100))
          || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
      });

      const filteredFiles = run.files.filter((f) => {
        if (activeRule) {
          return Boolean(f.checks && f.checks[activeRule] && f.checks[activeRule].choice === 'fail');
        }
        if (failingOnly && selectedMode === 'file' && f.failed_count === 0) return false;
        if (fileSearch) {
          const q = fileSearch.toLowerCase();
          const failedIds = Object.keys(f.checks).filter((k) => f.checks[k].choice === 'fail').join(' ').toLowerCase();
          return f.path.toLowerCase().includes(q) || failedIds.includes(q);
        }
        return true;
      });

      const prefix = sharedPathPrefix(run.files.map((f) => f.path));
      const visibleFiles = showAllFiles ? filteredFiles : filteredFiles.slice(0, DEFAULT_HOTSPOT_LIMIT);

      const hotspotRows = visibleFiles.map((f) => {
        const fc = countFileFindings(f.checks);
        const failedChecks = Object.entries(f.checks)
          .filter(([, c]) => c.choice === 'fail')
          .sort((a, b) =>
            (Number(b[0] === activeRule) - Number(a[0] === activeRule))
            || ((a[1].score ?? 0) - (b[1].score ?? 0))
            || (Number(classifyScore(b[1]) === 'hard') - Number(classifyScore(a[1]) === 'hard'))
            || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)
          );

        let rulesCell;
        if (failedChecks.length === 0) {
          rulesCell = '<span class="pill pass">clean</span>';
        } else {
          const isExpanded = expandedFiles.has(f.path);
          const shownChecks = isExpanded ? failedChecks : failedChecks.slice(0, MAX_VISIBLE_RULE_TAGS);
          const remaining = failedChecks.length - shownChecks.length;
          const tags = shownChecks.map(([cid, c]) => {
            const sev = classifyScore(c) || 'hard';
            const thr = run.checks[cid] ? run.checks[cid].threshold : 80;
            const sText = typeof c.score === 'number' ? fmtScore(c.score, thr) + '/100' : 'fail';
            const cls = 'rule-tag ' + (sev === 'hard' ? 'rule-tag-hard' : 'rule-tag-borderline') + (activeRule === cid ? ' rule-tag-active' : '');
            const title = (sev === 'hard' ? 'Error (<60, score ' + sText + ')' : 'Borderline (score ' + sText + ' < ' + fmtThr(thr) + ')') + ' — click to filter';
            return '<button type="button" class="' + cls + '" data-filter-rule="' + esc(cid) + '" aria-pressed="' + (activeRule === cid ? 'true' : 'false') + '" title="' + esc(title) + '">' + esc(cid) + '</button>';
          });
          if (remaining > 0) {
            tags.push('<button type="button" class="rule-tag rule-tag-more" data-expand-file="' + esc(f.path) + '" aria-expanded="false">+' + remaining + ' more</button>');
          } else if (isExpanded && failedChecks.length > MAX_VISIBLE_RULE_TAGS) {
            tags.push('<button type="button" class="rule-tag rule-tag-more" data-expand-file="' + esc(f.path) + '" aria-expanded="true">show fewer</button>');
          }
          rulesCell = '<div class="rule-tags">' + tags.join('') + '</div>';
        }

        return '<tr>'
          + '<td class="file-path-cell">' + renderShortPath(f.path, prefix) + '</td>'
          + '<td class="numeric">' + renderErrorsInline(fc) + '</td>'
          + '<td class="numeric">' + (typeof f.min_score === 'number' ? fmtScoreVal(f.min_score) : '—') + '</td>'
          + '<td>' + rulesCell + '</td>'
          + '</tr>';
      }).join('');

      const toggleMoreFooter = filteredFiles.length > DEFAULT_HOTSPOT_LIMIT
        ? '<div class="hotspot-footer">'
          + '<span class="numeric">Showing ' + visibleFiles.length + ' of ' + filteredFiles.length + ' matching files</span>'
          + '<button type="button" class="link-btn" data-toggle-all-files>' + (showAllFiles ? 'Show top ' + DEFAULT_HOTSPOT_LIMIT : 'Show all ' + filteredFiles.length) + '</button>'
          + '</div>'
        : '';

      const hotspotCard = '<div class="sub-card" id="hotspots-card">'
        + '<div class="panel-head">'
        + '<div><h3>Hotspot ' + (selectedMode === 'structure' ? 'targets' : 'files') + ' (' + filteredFiles.length + ' / ' + run.files.length + ')</h3>'
        + (prefix ? '<div class="muted" style="font-size:.73rem">Base: <code>' + esc(prefix) + '</code></div>' : '')
        + '</div>'
        + '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">'
        + '<input type="search" id="file-search-input" placeholder="Filter path or rule..." value="' + esc(fileSearch) + '">'
        + (selectedMode === 'file' ? '<label class="toggle"><input type="checkbox" id="failing-only-toggle"' + (failingOnly ? ' checked' : '') + '> Failing only</label>' : '')
        + '</div></div>'
        + (filteredFiles.length > 0
          ? '<div class="table-scroll"><table><thead><tr><th>Target</th><th>Errors</th><th title="Minimum score (0-100)">Min</th><th>Failing rules</th></tr></thead><tbody>' + hotspotRows + '</tbody></table></div>' + toggleMoreFooter
          : '<p class="muted">' + (activeRule
            ? 'No files failed <code>' + esc(activeRule) + '</code> in this snapshot.'
            : (failingOnly && selectedMode === 'file' && !fileSearch && run.files.length > 0
              ? 'All ' + run.files.length + ' file(s) passed every check. Uncheck "Failing only" to inspect all files.'
              : 'No targets match the current filter.')) + '</p>')
        + '</div>';

      const moduleSetupNote = !repoObj.module_architecture
        ? '<div class="quiet-note" id="module-architecture-slot"><span>Module architecture checks are off. Add <code>modules</code> / <code>moduleRoots</code> to enable.</span></div>'
        : '';

      modeBody = '<div class="split-grid">'
        + renderRulesBreakdownCard(run, checkEntries)
        + hotspotCard
        + '</div>'
        + moduleSetupNote;
    }

    const runRows = [...series.points].reverse().map((p, revIdx) => {
      const idx = series.points.length - 1 - revIdx;
      const dh = typeof p.delta_hard_fails === 'number' ? p.delta_hard_fails : null;
      const deltaCell = p.version_changed
        ? '<span class="muted" title="' + esc(p.change_reasons.join('; ')) + '">—</span> <span class="pill warn" title="' + esc(p.change_reasons.join('; ')) + '">rubric &Delta;</span>'
        : '<span class="' + (dh === null ? 'muted' : dh < 0 ? 'num-ok' : dh > 0 ? 'num-err' : 'muted') + '">' + esc(dh === null ? '—' : (dh > 0 ? '+' + dh : String(dh))) + '</span>';
      return '<tr class="run-row' + (idx === selectedRunIdx ? ' active-run' : '') + '" role="button" tabindex="0" aria-pressed="' + (idx === selectedRunIdx ? 'true' : 'false') + '" data-select-run="' + idx + '">'
        + '<td class="numeric">' + esc(shortDate(p.timestamp)) + '</td>'
        + '<td><code>' + esc(p.commit_short) + '</code>' + (p.dirty ? ' <span class="pill warn">dirty</span>' : '') + (p.branch ? ' <span class="muted">' + esc(p.branch) + '</span>' : '') + '</td>'
        + '<td class="numeric">' + (selectedMode === 'code' && p.modules.length > 0 ? p.modules_scored + '/' + p.modules.length + ' mod' : p.file_count) + '</td>'
        + '<td class="numeric">' + (p.findings.hard > 0 ? '<span class="num-err">' + p.findings.hard + '</span>' : '<span class="muted">0</span>') + '</td>'
        + '<td class="numeric muted">' + p.findings.borderline + '</td>'
        + '<td class="numeric">' + deltaCell + '</td>'
        + '<td class="numeric muted">' + pct(p.calibrated_pass_rate) + '</td>'
        + '<td><code>' + esc(p.judge_version) + '</code></td>'
        + '<td class="numeric">' + esc(fmtUsd(p.cost_usd)) + '</td>'
        + '</tr>';
    }).join('');

    const historyOpen = series.points.length > 1 && series.points.length <= 10 ? ' open' : '';
    const historyDetails = '<details id="run-history-details" style="margin-top:14px"' + historyOpen + '>'
      + '<summary class="panel-summary" style="font-size:.88rem"><span><strong>Run history</strong> (' + series.points.length + ' snapshot' + (series.points.length === 1 ? '' : 's') + ')</span></summary>'
      + '<div class="table-scroll" style="margin-top:8px"><table><thead><tr><th>Timestamp</th><th>Commit / Branch</th><th>Scope</th><th>Errors</th><th>Borderline</th><th>Error &Delta;</th><th>Calibrated</th><th>Judge version</th><th>Cost</th></tr></thead><tbody>' + runRows + '</tbody></table></div>'
      + '</details>';

    container.innerHTML = detailHeader + activeRuleBanner + historicalRunBanner + versionBanner + modeBody + historyDetails;
  }

  function renderFixtures() {
    const container = document.getElementById('fixtures-root');
    if (!container) return;
    const fx = DATA.fixtures;
    if (!fx || !fx.latest) {
      container.innerHTML = '<div class="empty-state">No rubric fixture snapshots recorded yet. Enable <code>fixtures.enabled: true</code> in your scan config to track fixture health over time.</div>';
      return;
    }
    const latest = fx.latest;
    const allPassed = latest.status === 'passed' && latest.checks_passed === latest.checks_total;
    const minMarginText = latest.min_margin !== null ? fmtScoreVal(latest.min_margin) : '—';
    const maxJitterText = latest.max_jitter !== null ? fmtScoreVal(latest.max_jitter) : '—';

    let trendSection;
    if (fx.points.length < 2) {
      trendSection = '<div class="single-run-note">'
        + '<span>First snapshot ' + esc(isoDay(latest.timestamp)) + ' · trend appears after the next run</span>'
        + '<span class="muted numeric">' + latest.fixtures_passed + '/' + latest.fixtures_total + ' fixtures · repeats ' + latest.repeats + '</span>'
        + '</div>';
    } else {
      trendSection = '<div class="chart-box">'
        + '<div class="chart-legend">'
        + '<span class="legend-item"><span class="legend-swatch" style="background:#15803d"></span>Fixture check pass rate</span>'
        + '<span class="muted numeric" style="margin-left:auto">Latest ' + esc(isoDay(latest.timestamp)) + ' · ' + latest.fixtures_passed + '/' + latest.fixtures_total + ' fixtures · repeats ' + latest.repeats + ' · min margin ' + minMarginText + ' · max jitter ' + maxJitterText + '</span>'
        + '</div>'
        + '<div class="svg-wrap">' + renderFixtureTrendSvg(fx.points) + '</div>'
        + '</div>';
    }

    const rows = [...latest.checks].sort((a, b) =>
      (Number(a.passed) - Number(b.passed))
      || ((a.margin ?? 100) - (b.margin ?? 100))
      || (a.fixture_id < b.fixture_id ? -1 : a.fixture_id > b.fixture_id ? 1 : 0)
    ).map((c) => {
      const scoreRange = typeof c.min_score === 'number' && typeof c.max_score === 'number'
        ? (fmtScoreVal(c.min_score) === fmtScoreVal(c.max_score)
          ? fmtScoreVal(c.min_score)
          : fmtScoreVal(c.min_score) + '..' + fmtScoreVal(c.max_score))
        : '—';
      const marginCls = c.margin === null ? 'muted' : c.margin < 0 ? 'num-err' : c.margin < 10 ? 'num-warn' : '';
      const jitterCls = c.jitter === null ? 'muted' : (!c.passed || c.jitter >= 15) ? 'num-err' : c.jitter >= 8 ? 'num-warn' : '';
      const repeatsCls = c.passed ? '' : 'num-err';
      return '<tr>'
        + '<td><code>' + esc(c.fixture_id) + '</code></td>'
        + '<td><code>' + esc(c.check_id) + '</code></td>'
        + '<td class="muted">' + esc(c.expected) + '</td>'
        + '<td><span class="pill ' + (c.passed ? 'pass' : 'fail') + '">' + (c.passed ? 'pass' : 'fail') + '</span></td>'
        + '<td class="numeric ' + repeatsCls + '">' + c.matches + '/' + c.repeats + '</td>'
        + '<td class="numeric">' + esc(scoreRange) + '</td>'
        + '<td class="numeric muted">' + (c.pass_threshold !== null ? '&ge;' + fmtThr(c.pass_threshold) : '—') + '</td>'
        + '<td class="numeric ' + marginCls + '">' + (c.margin !== null ? (c.margin >= 0 ? '+' : '') + fmtScoreVal(c.margin) : '—') + '</td>'
        + '<td class="numeric ' + jitterCls + '">' + (c.jitter !== null ? fmtScoreVal(c.jitter) : '—') + '</td>'
        + '</tr>';
    }).join('');

    const jitterFloor = typeof latest.max_jitter === 'number' && Number.isFinite(latest.max_jitter) ? latest.max_jitter : null;
    const nearChecks = allPassed
      ? latest.checks
        .filter((c) => c.passed && typeof c.margin === 'number' && Number.isFinite(c.margin)
          && (c.margin < FIXTURE_NEAR_THRESHOLD_MARGIN || (jitterFloor !== null && c.margin < jitterFloor)))
        .sort((a, b) =>
          ((a.margin ?? 100) - (b.margin ?? 100))
          || (a.fixture_id < b.fixture_id ? -1 : a.fixture_id > b.fixture_id ? 1 : 0)
          || (a.check_id < b.check_id ? -1 : a.check_id > b.check_id ? 1 : 0)
        )
      : [];
    const aggregateTight = allPassed && typeof latest.min_margin === 'number' && Number.isFinite(latest.min_margin)
      && (latest.min_margin < FIXTURE_NEAR_THRESHOLD_MARGIN || (jitterFloor !== null && latest.min_margin < jitterFloor));
    const isNearThreshold = allPassed && (nearChecks.length > 0 || aggregateTight);

    let summaryLine;
    let rightHint;
    if (!allPassed) {
      summaryLine = '<span class="pill fail">fail</span> '
        + '<strong>' + latest.checks_passed + '/' + latest.checks_total + ' checks pass</strong>'
        + ' · min margin ' + minMarginText + ' · max jitter ' + maxJitterText;
      rightHint = '<span class="muted numeric">Failing checks expanded</span>';
    } else if (isNearThreshold) {
      const tight = nearChecks[0] || null;
      let tightDetail = '';
      if (tight) {
        const scoreStr = typeof tight.min_score === 'number' && typeof tight.max_score === 'number'
          ? (fmtScoreVal(tight.min_score) === fmtScoreVal(tight.max_score)
            ? 'score ' + fmtScoreVal(tight.min_score)
            : 'score ' + fmtScoreVal(tight.min_score) + '–' + fmtScoreVal(tight.max_score))
          : '';
        const thrStr = tight.pass_threshold !== null
          ? ' vs ' + (tight.expected === 'fail' ? '<' : '&ge;') + fmtThr(tight.pass_threshold)
          : '';
        const prefix = nearChecks.length > 1 ? 'tightest: ' : '';
        tightDetail = ' (' + prefix + '<code>' + esc(tight.fixture_id) + '</code> · <code>' + esc(tight.check_id) + '</code>' + (scoreStr ? ', ' + esc(scoreStr) + thrStr : '') + ')';
      }
      const nearLabel = nearChecks.length > 0
        ? nearChecks.length + ' near threshold'
        : 'min margin ' + minMarginText + ' near threshold';
      summaryLine = '<span class="pill warn">near threshold</span> '
        + '<strong>' + latest.checks_passed + '/' + latest.checks_total + ' pass</strong>'
        + ' · <span class="tone-warn">' + esc(nearLabel) + '</span>' + tightDetail;
      rightHint = '<span class="tone-warn numeric">Click to inspect tight margins</span>';
    } else {
      summaryLine = '<span class="pill pass">pass</span> '
        + '<strong>' + latest.checks_passed + '/' + latest.checks_total + ' checks pass</strong>'
        + ' · min margin ' + minMarginText + ' · max jitter ' + maxJitterText;
      rightHint = '<span class="muted numeric">All green · click to inspect checks</span>';
    }

    container.innerHTML = trendSection
      + '<details class="fixture-details" id="fixture-health-details"' + (allPassed ? '' : ' open') + '>'
      + '<summary class="panel-summary"><span>' + summaryLine + '</span>' + rightHint + '</summary>'
      + '<div class="table-scroll" style="margin-top:10px"><table><thead><tr><th>Fixture</th><th>Check</th><th>Expect</th><th>Status</th><th>Repeats</th><th>Score</th><th>Threshold</th><th>Margin</th><th>Jitter</th></tr></thead><tbody>' + rows + '</tbody></table></div>'
      + '</details>';
  }

  function renderAll() {
    ensureSelection();
    renderHistory();
    renderHeatmap();
    renderRepoDetail();
    syncUrlHash();
  }

  function selectRuleFilter(ruleId, scrollToDetail, anchorSelector) {
    const nextRule = activeRule === ruleId && !scrollToDetail ? '' : ruleId;
    activeRule = nextRule;
    if (selectedMode === 'code') {
      moduleSearch = nextRule;
    } else {
      fileSearch = nextRule;
    }
    showAllFiles = false;
    if (scrollToDetail) {
      renderAll();
      const target = document.getElementById('hotspots-card') || document.getElementById('repo-detail-panel');
      if (target && target.scrollIntoView) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      preserveViewportAnchor(anchorSelector || '#detail-mode-bar', () => renderAll());
    }
  }

  document.addEventListener('click', (ev) => {
    const t = ev.target;
    if (!t || !t.closest) return;

    const heatCell = t.closest('[data-heat-cell-repo]');
    if (heatCell) {
      const repo = heatCell.dataset.heatCellRepo;
      const rule = heatCell.dataset.heatCellRule;
      const mode = heatCell.dataset.heatCellMode;
      selectedRepo = repo;
      if (mode) selectedMode = mode;
      selectedRunIdx = null;
      showAllFiles = false;
      expandedFiles = new Set();
      activeRule = rule || '';
      if (selectedMode === 'code') moduleSearch = activeRule;
      else fileSearch = activeRule;
      renderAll();
      const target = document.getElementById('hotspots-card') || document.getElementById('repo-detail-panel');
      if (target && target.scrollIntoView) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }

    const historyPoint = t.closest('[data-history-point]');
    if (historyPoint) {
      const repo = historyPoint.dataset.historyRepo;
      const runIdx = Number(historyPoint.dataset.historyRunIdx);
      if (repo) {
        preserveViewportAnchor('#history-panel-head', () => {
          selectedRepo = repo;
          selectedMode = historyMode;
          selectedRunIdx = Number.isFinite(runIdx) ? runIdx : null;
          activeRule = '';
          fileSearch = '';
          moduleSearch = '';
          showAllFiles = false;
          expandedFiles = new Set();
          renderAll();
        });
        const nextPt = [...document.querySelectorAll('[data-history-point]')].find(
          (el) => el.dataset.historyRepo === repo && Number(el.dataset.historyRunIdx) === runIdx
        );
        if (nextPt) showHistoryTooltip(nextPt);
      }
      return;
    }

    const historyRepo = t.closest('[data-history-repo]');
    if (historyRepo) {
      const repo = historyRepo.dataset.historyRepo;
      if (repo) {
        preserveViewportAnchor('#history-panel-head', () => {
          selectedRepo = repo;
          selectedRunIdx = null;
          showAllFiles = false;
          expandedFiles = new Set();
          renderAll();
        });
      }
      return;
    }

    const historyModeBtn = t.closest('[data-history-mode]');
    if (historyModeBtn) {
      preserveViewportAnchor('#history-panel-head', () => {
        historyMode = historyModeBtn.dataset.historyMode;
        renderHistory();
      });
      return;
    }

    const historyMetricBtn = t.closest('[data-history-metric]');
    if (historyMetricBtn) {
      preserveViewportAnchor('#history-panel-head', () => {
        historyMetric = historyMetricBtn.dataset.historyMetric;
        renderHistory();
      });
      return;
    }

    const repoBtn = t.closest('[data-pick-repo]');
    if (repoBtn) {
      const name = repoBtn.dataset.pickRepo;
      if (name) {
        preserveViewportAnchor('#heatmap-controls', () => {
          selectedRepo = name;
          selectedRunIdx = null;
          showAllFiles = false;
          expandedFiles = new Set();
          const repoObj = (DATA.repos || []).find((r) => r.name === name);
          if (repoObj && repoObj.by_mode[heatmapMode]) {
            selectedMode = heatmapMode;
          }
          renderAll();
        });
      }
      return;
    }

    const modeBtn = t.closest('[data-pick-mode]');
    if (modeBtn) {
      preserveViewportAnchor('#detail-mode-bar', () => {
        selectedMode = modeBtn.dataset.pickMode;
        selectedRunIdx = null;
        activeRule = '';
        fileSearch = '';
        moduleSearch = '';
        showAllFiles = false;
        expandedFiles = new Set();
        ensureSelection();
        renderHistory();
        renderHeatmap();
        renderRepoDetail();
        syncUrlHash();
      });
      return;
    }

    const clearRule = t.closest('[data-clear-rule]');
    if (clearRule) {
      preserveViewportAnchor('#detail-mode-bar', () => {
        activeRule = '';
        fileSearch = '';
        moduleSearch = '';
        renderAll();
      });
      return;
    }

    const expandFileBtn = t.closest('[data-expand-file]');
    if (expandFileBtn) {
      const path = expandFileBtn.dataset.expandFile;
      if (path) {
        preserveViewportAnchor('#hotspots-card', () => {
          if (expandedFiles.has(path)) expandedFiles.delete(path);
          else expandedFiles.add(path);
          renderRepoDetail();
        });
      }
      return;
    }

    const toggleAllBtn = t.closest('[data-toggle-all-files]');
    if (toggleAllBtn) {
      preserveViewportAnchor('#hotspots-card', () => {
        showAllFiles = !showAllFiles;
        renderRepoDetail();
      });
      return;
    }

    const ruleBtn = t.closest('[data-filter-rule]');
    if (ruleBtn) {
      if (t.closest('.tip-card')) return;
      const ruleId = ruleBtn.dataset.filterRule;
      if (ruleId) selectRuleFilter(ruleId, false, '#detail-mode-bar');
      return;
    }

    const runPick = t.closest('[data-select-run]');
    if (runPick) {
      const anchor = runPick.closest('#run-history-details') ? '#run-history-details' : '#detail-mode-bar';
      preserveViewportAnchor(anchor, () => {
        selectedRunIdx = Number(runPick.dataset.selectRun);
        renderHistory();
        renderRepoDetail();
      });
      return;
    }

    const heatBtn = t.closest('[data-heat-mode]');
    if (heatBtn) {
      preserveViewportAnchor('#heatmap-controls', () => {
        heatmapMode = heatBtn.dataset.heatMode;
        heatGroup = '';
        renderHeatmap();
      });
    }
  });

  document.addEventListener('mouseover', (ev) => {
    const t = ev.target;
    if (!t || !t.closest) return;
    const pt = t.closest('[data-history-point]');
    if (pt) {
      showHistoryTooltip(pt);
    } else if (!t.closest('#history-tooltip')) {
      hideHistoryTooltip();
    }
  });

  document.addEventListener('focusin', (ev) => {
    const t = ev.target;
    if (!t || !t.closest) return;
    const pt = t.closest('[data-history-point]');
    if (pt) showHistoryTooltip(pt);
  });

  document.addEventListener('focusout', (ev) => {
    const next = ev.relatedTarget;
    if (!next || !next.closest || !next.closest('[data-history-point]')) {
      hideHistoryTooltip();
    }
  });

  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    const t = ev.target;
    if (!t || !t.closest) return;
    const tag = t.tagName ? t.tagName.toLowerCase() : '';
    if (tag === 'button' || tag === 'input' || tag === 'select' || tag === 'a' || tag === 'summary') return;
    const roleBtn = t.closest('[role="button"]');
    if (roleBtn) {
      ev.preventDefault();
      roleBtn.click();
    }
  });

  document.addEventListener('input', (ev) => {
    const t = ev.target;
    if (!t) return;
    if (t.id === 'file-search-input') {
      fileSearch = t.value;
      const pos = t.selectionStart;
      preserveViewportAnchor('#hotspots-card', () => {
        if (activeRule && fileSearch.trim() !== activeRule) {
          activeRule = '';
          syncUrlHash();
          renderHeatmap();
        }
        renderRepoDetail();
      });
      const el = document.getElementById('file-search-input');
      if (el) { el.focus({ preventScroll: true }); if (typeof pos === 'number') el.setSelectionRange(pos, pos); }
    } else if (t.id === 'module-search-input') {
      moduleSearch = t.value;
      const pos = t.selectionStart;
      preserveViewportAnchor('#module-architecture-section', () => {
        if (activeRule && moduleSearch.trim() !== activeRule) {
          activeRule = '';
          syncUrlHash();
          renderHeatmap();
        }
        renderRepoDetail();
      });
      const el = document.getElementById('module-search-input');
      if (el) { el.focus({ preventScroll: true }); if (typeof pos === 'number') el.setSelectionRange(pos, pos); }
    } else if (t.id === 'heat-search-input') {
      heatSearch = t.value;
      const pos = t.selectionStart;
      preserveViewportAnchor('#heatmap-controls', () => {
        renderHeatmap();
      });
      const el = document.getElementById('heat-search-input');
      if (el) { el.focus({ preventScroll: true }); if (typeof pos === 'number') el.setSelectionRange(pos, pos); }
    }
  });

  document.addEventListener('change', (ev) => {
    const t = ev.target;
    if (!t) return;
    if (t.id === 'failing-only-toggle') {
      preserveViewportAnchor('#hotspots-card', () => {
        failingOnly = t.checked;
        showAllFiles = false;
        renderRepoDetail();
      });
    } else if (t.id === 'module-failing-only-toggle') {
      preserveViewportAnchor('#module-architecture-section', () => {
        moduleFailingOnly = t.checked;
        renderRepoDetail();
      });
    } else if (t.id === 'heat-group-select') {
      preserveViewportAnchor('#heatmap-controls', () => {
        heatGroup = t.value;
        renderHeatmap();
      });
    }
  });

  window.addEventListener('hashchange', () => {
    applyHashState();
    ensureSelection();
    renderHistory();
    renderHeatmap();
    renderRepoDetail();
  });

  applyHashState();
  renderAll();
  renderFixtures();
})();
`;

export function renderDashboardHtml(model: DashboardModel): string {
  const latestTag = model.catalog.agent_tooling.latest_tag;
  const fxLatest = model.fixtures.latest;
  const versionDisplay = formatToolingVersion(model.catalog.agent_tooling.judge_version, latestTag);

  const warningsHtml = model.warnings.length > 0
    ? `<div class="warn-banner"><strong>Snapshot warnings (${model.warnings.length}):</strong> ${escapeHtml(model.warnings.join(' | '))}</div>`
    : '';

  const totalFindings = model.totals.total_findings;
  const modFindings = model.totals.module_findings;
  const hasModules = model.totals.modules_scanned > 0;
  const errorsKpiClass = totalFindings.hard > 0 ? ' kpi-danger' : '';
  const modKpiClass = modFindings.hard > 0 || model.totals.modules_errored > 0
    ? ' kpi-danger'
    : model.totals.modules_skipped > 0
      ? ' kpi-alert'
      : '';

  const scopeParts = [
    `${model.totals.file_findings.hard} file`,
    `${model.totals.structure_findings.hard} structure`,
    ...(hasModules ? [`${modFindings.hard} module`] : []),
  ];

  const moduleKpiTile = hasModules
    ? `<div class="kpi${modKpiClass}"><div class="kpi-label">Module architecture</div><div class="kpi-value${errorsTone(modFindings)}">${modFindings.hard} ${modFindings.hard === 1 ? 'error' : 'errors'}</div><div class="kpi-sub">+${modFindings.borderline} borderline · ${model.totals.modules_with_findings}/${model.totals.modules_scanned} modules${model.totals.modules_skipped > 0 ? ` · ${model.totals.modules_skipped} skipped` : ''}${model.totals.modules_errored > 0 ? ` · ${model.totals.modules_errored} err` : ''}</div></div>`
    : '';

  const qualityCols = hasModules ? 3 : 2;
  const heroSub = totalFindings.total === 0
    ? `All clean across ${model.totals.repo_count} repo${model.totals.repo_count === 1 ? '' : 's'}`
    : `+${totalFindings.borderline} borderline across ${model.totals.repo_count} repo${model.totals.repo_count === 1 ? '' : 's'}`;

  const fxHealth = fxLatest ? analyzeFixtureHealth(fxLatest) : null;
  const fxKpiClass = !fxHealth
    ? ''
    : fxHealth.status === 'failed'
      ? ' kpi-danger'
      : fxHealth.status === 'near_threshold'
        ? ' kpi-alert'
        : '';
  const fxValTone = !fxHealth
    ? ''
    : fxHealth.status === 'healthy'
      ? ' tone-good'
      : fxHealth.status === 'near_threshold'
        ? ' tone-warn'
        : ' tone-bad';
  const fxTightTitle = fxHealth?.tightest
    ? ` title="Tightest fixture: ${escapeHtml(fxHealth.tightest.fixture_id)} · ${escapeHtml(fxHealth.tightest.check_id)}"`
    : '';
  const fxSubHtml = !fxLatest
    ? 'No fixture runs yet'
    : fxHealth?.status === 'near_threshold'
      ? `<span class="tone-warn"${fxTightTitle}><strong>min margin ${fmtScoreVal(fxLatest.min_margin)}</strong>${fxHealth.near_threshold_checks.length > 0 ? ` (${fxHealth.near_threshold_checks.length} near threshold${fxHealth.tightest ? `: ${escapeHtml(fxHealth.tightest.fixture_id)}` : ''})` : ' (near threshold)'}</span> · max jitter ${fmtScoreVal(fxLatest.max_jitter)}`
      : `min margin ${fmtScoreVal(fxLatest.min_margin)} · max jitter ${fmtScoreVal(fxLatest.max_jitter)}`;

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
<title>Rubric Quality Punch-List · agent-tooling</title><style>${STYLE}</style></head><body><main>
<header>
  <div class="title-row"><h1>Rubric Quality Punch-List</h1><span class="pill-header">Offline · Local</span></div>
  <div class="meta-bar">
    <span>agent-tooling <strong>${escapeHtml(versionDisplay)}</strong></span>
    <span>Authoritative rubrics <strong>${model.catalog.rubrics.length}</strong></span>
    <span>Recorded spend <strong>${escapeHtml(fmtUsd(model.totals.total_cost_usd))}</strong></span>
    <span>Built <strong>${escapeHtml(model.generated_at.replace('T', ' ').slice(0, 19))}Z</strong></span>
  </div>
</header>

${warningsHtml}

<section class="kpi-bar" aria-label="Dashboard overview">
  <div class="kpi-group kpi-group-quality">
    <div class="kpi-group-eyebrow">Code quality</div>
    <div class="kpi-grid" style="--kpi-cols:${qualityCols}">
      <div class="kpi${errorsKpiClass}"><div class="kpi-label">Open errors (&lt;60)</div><div class="kpi-value${errorsTone(totalFindings)}">${totalFindings.hard}</div><div class="kpi-sub">${escapeHtml(heroSub)}</div></div>
      ${moduleKpiTile}
      <div class="kpi"><div class="kpi-label">Errors by scope</div><div class="kpi-value kpi-value-sm">${model.totals.repo_count} repo${model.totals.repo_count === 1 ? '' : 's'}</div><div class="kpi-sub">${escapeHtml(scopeParts.join(' · '))} · ${model.totals.repo_runs} snapshot${model.totals.repo_runs === 1 ? '' : 's'}</div></div>
    </div>
  </div>
  <div class="kpi-group kpi-group-tooling">
    <div class="kpi-group-eyebrow">Tooling health</div>
    <div class="kpi-grid" style="--kpi-cols:2">
      <div class="kpi${fxKpiClass}" id="kpi-rubric-fixtures"><div class="kpi-label">Rubric fixtures</div><div class="kpi-value kpi-value-sm${fxValTone}">${fxLatest ? `${fxLatest.checks_passed}/${fxLatest.checks_total}` : '—'}</div><div class="kpi-sub">${fxSubHtml}</div></div>
      <div class="kpi${model.totals.outdated_repos > 0 ? ' kpi-alert' : ''}"><div class="kpi-label">Installed judge-code</div><div class="kpi-value kpi-value-sm ${model.totals.outdated_repos === 0 ? 'tone-good' : 'tone-warn'}">${model.totals.outdated_repos === 0 ? 'Up to date' : `${model.totals.outdated_repos} outdated`}</div><div class="kpi-sub">${latestTag ? `Latest release ${escapeHtml(latestTag)}` : 'No release tag'}</div></div>
    </div>
  </div>
</section>

<section class="panel" id="history-panel" aria-label="Score history">
  <div id="history-root">${model.repos.length === 0 ? '<div class="empty-state">No repository snapshots found in <code>runs/*.json</code>.</div>' : ''}</div>
</section>

<section class="panel" id="heatmap-panel">
  <div class="panel-head"><h2>Cross-repo rule heatmap</h2><span class="muted">Select a repo column or rule cell to drill down</span></div>
  <div id="heatmap-root">${model.repos.length === 0 ? '<div class="empty-state">No repository snapshots found in <code>runs/*.json</code>.</div>' : ''}</div>
</section>

<section class="panel" id="repo-detail-panel">
  <div id="repo-detail-root"></div>
</section>

<section class="panel" id="fixtures-panel">
  <div class="panel-head"><h2>Rubric health (<code>rubrics/fixtures</code>)</h2><span class="muted">Fixture pass rate, calibration margins &amp; repeat jitter</span></div>
  <div id="fixtures-root"></div>
</section>

${renderCatalogPanel(model.catalog)}

<footer>Self-contained offline dashboard generated by <code>rubrics/dashboard.mts</code>. Zero external network requests, zero source code stored in snapshots.</footer>
</main>
<script id="dashboard-data" type="application/json">${safeJsonForScript(model)}</script>
<script>${CLIENT_SCRIPT}</script>
</body></html>`;
}

export interface GenerateDashboardOptions {
  dataDir: string;
  outFile?: string;
  rubricsDir?: string;
  repoRoot?: string;
}

export function generateDashboard(options: GenerateDashboardOptions): {
  outPath: string;
  model: DashboardModel;
  elapsedMs: number;
} {
  const startMs = performance.now();
  const dataDir = resolve(options.dataDir);
  const outPath = resolve(options.outFile ?? join(dataDir, 'index.html'));
  if (extname(outPath).toLowerCase() !== '.html') {
    throw new Error('Dashboard output path (--out) must end in .html');
  }

  const loaded = loadSnapshotsFromDir(dataDir);
  const catalog = loadRubricCatalog(options.rubricsDir ?? AUTHORITATIVE_RUBRICS_DIR, options.repoRoot ?? REPO_ROOT);
  const model = buildDashboardModel({
    repoSnapshots: loaded.repoSnapshots,
    fixtureSnapshots: loaded.fixtureSnapshots,
    warnings: loaded.warnings,
    catalog,
  });

  const html = renderDashboardHtml(model);
  mkdirSync(dirname(outPath), { recursive: true, mode: 0o700 });
  writeFileSync(outPath, html, { encoding: 'utf8', mode: 0o600 });
  return {
    outPath,
    model,
    elapsedMs: Math.round(performance.now() - startMs),
  };
}

function main(): void {
  const { values } = parseArgs({
    options: {
      data: { type: 'string' },
      out: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });

  if (values.help) {
    console.log(USAGE);
    return;
  }

  if (!values.data?.trim()) {
    throw new Error(`Missing required --data <dir>\n\n${USAGE}`);
  }

  const { outPath, model, elapsedMs } = generateDashboard({
    dataDir: values.data,
    outFile: values.out,
  });

  console.log(
    `Dashboard built in ${elapsedMs}ms: ${outPath} `
    + `(${model.totals.repo_count} repo(s), ${model.totals.repo_runs} repo run(s), ${model.totals.fixture_runs} fixture run(s))`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

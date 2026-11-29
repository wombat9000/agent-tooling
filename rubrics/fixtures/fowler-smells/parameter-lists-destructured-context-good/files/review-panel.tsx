import { useState } from 'react';

export type SectionKey = 'design' | 'implementation';
export type Criterion = 'clarity' | 'correctness' | 'tests';
export type ScoreLevel = 'strong' | 'acceptable' | 'needs_work';

export interface SectionDefinition {
  readonly key: SectionKey;
  readonly label: string;
  readonly criteria: readonly Criterion[];
}

export interface CriterionEntry {
  readonly score: ScoreLevel | null;
  readonly comments: string;
}

export interface ReviewPanelProps {
  readonly sections: readonly SectionDefinition[];
  readonly scores: Readonly<Record<string, CriterionEntry>>;
  readonly isLocked: boolean;
  readonly saveLabel: string;
  readonly onScoreChange: (
    section: SectionKey,
    criterion: Criterion,
    score: ScoreLevel | null,
  ) => void;
  readonly onCommentsChange: (
    section: SectionKey,
    criterion: Criterion,
    comments: string,
  ) => void;
  readonly onSubmit: () => void;
}

type ReviewFooterProps = Pick<
  ReviewPanelProps,
  'sections' | 'scores' | 'isLocked' | 'saveLabel' | 'onCommentsChange' | 'onSubmit'
>;

export function ReviewPanel({
  sections,
  scores,
  isLocked,
  saveLabel,
  onScoreChange,
  onCommentsChange,
  onSubmit,
}: ReviewPanelProps) {
  const [activeKey, setActiveKey] = useState<string | null>(null);

  function handleScore(
    section: SectionKey,
    criterion: Criterion,
    score: ScoreLevel | null,
  ) {
    onScoreChange(section, criterion, score);
    if (score !== null) {
      setActiveKey(`${section}:${criterion}`);
    }
  }

  return (
    <div data-active={activeKey ?? ''}>
      {sections.map((section) => (
        <section key={section.key} aria-label={section.label}>
          <h2>{section.label}</h2>
          {section.criteria.map((criterion) => {
            const entry = scores[`${section.key}:${criterion}`];
            return (
              <div key={criterion}>
                <span>{criterion}</span>
                <button
                  type="button"
                  disabled={isLocked}
                  onClick={() => handleScore(section.key, criterion, 'strong')}
                >
                  {entry?.score ?? 'Unscored'}
                </button>
                <textarea
                  disabled={isLocked}
                  value={entry?.comments ?? ''}
                  onChange={(event) =>
                    onCommentsChange(section.key, criterion, event.target.value)
                  }
                />
              </div>
            );
          })}
        </section>
      ))}
      <ReviewFooter
        sections={sections}
        scores={scores}
        isLocked={isLocked}
        saveLabel={saveLabel}
        onCommentsChange={onCommentsChange}
        onSubmit={onSubmit}
      />
    </div>
  );
}

function ReviewFooter({
  sections,
  scores,
  isLocked,
  saveLabel,
  onCommentsChange,
  onSubmit,
}: ReviewFooterProps) {
  const total = sections.reduce((sum, section) => sum + section.criteria.length, 0);
  const completed = Object.values(scores).filter((entry) => entry.score !== null).length;

  return (
    <footer>
      <span>
        {completed} / {total} scored
      </span>
      <button
        type="button"
        disabled={isLocked || completed < total}
        onClick={onSubmit}
      >
        {saveLabel}
      </button>
      <button
        type="button"
        disabled={isLocked}
        onClick={() => onCommentsChange('design', 'clarity', '')}
      >
        Clear note
      </button>
    </footer>
  );
}

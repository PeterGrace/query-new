'use client';

import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  autoAcceptMs,
  autoAcceptRemainingMs,
  defaultAnswers,
  formatAnswersMessage,
  isQuestionAnswered,
  type AskUserQuestion,
  type PendingQuestions,
  type QuestionAnswer,
} from '@/lib/ask-user';

interface QuestionCardProps {
  questions: PendingQuestions;
  /** Latest reply, not yet answered, and the viewer may send. */
  interactive: boolean;
  /** Sends the formatted answers as the user's next message. */
  onSubmit: (text: string) => void;
  /** Run the auto-accept countdown — only for the person who asked, so collaborators don't double-send. */
  autoAccept?: boolean;
}

// Asks already auto-accepted in this tab. The card remounts when the session
// refetch swaps client ids for DB ids; this keeps a remount from sending twice.
const autoSent = new Set<string>();

/**
 * The agent stopped to ask (ask_user). Answers are clicks: option chips (the
 * recommended one pre-selected), assumption flags, and Build it / Submit. Typing
 * is only for "Other…", an assumption correction, or Adjust….
 */
export function QuestionCard({ questions: q, interactive, onSubmit, autoAccept = false }: QuestionCardProps) {
  // One single-select question and nothing else to review: a click is the answer.
  const sendOnClick =
    q.kind === 'clarify' && q.questions.length === 1 && !q.questions[0].multi_select && !q.assumptions?.length;

  const [answers, setAnswers] = useState<Record<string, QuestionAnswer>>(() =>
    sendOnClick ? {} : defaultAnswers(q),
  );
  const [otherOpen, setOtherOpen] = useState<Record<string, boolean>>({});
  const [flagged, setFlagged] = useState<Record<number, string>>({});
  const [adjusting, setAdjusting] = useState(false);
  const [note, setNote] = useState('');
  const [submitted, setSubmitted] = useState(false);

  const live = interactive && !submitted;
  const isPlan = q.kind === 'confirm_plan';

  // Auto-accept: unanswered, the recommended answers (and the plan) are sent
  // the auto-accept window after the agent asked. The deadline comes from the server's
  // asked_at, so a reload doesn't restart it; any interaction with the card stops it.
  const [deadline] = useState(() => {
    const remaining = autoAcceptRemainingMs(q, Date.now());
    return remaining === null ? null : Date.now() + remaining;
  });
  const [now, setNow] = useState(() => Date.now());
  const [autoStopped, setAutoStopped] = useState(false);
  const recommended = defaultAnswers(q);
  const autoArmed =
    live &&
    autoAccept &&
    !autoStopped &&
    deadline !== null &&
    !autoSent.has(q.id) &&
    q.questions.every((question) => isQuestionAnswered(recommended[question.id]));
  const remainingMs = autoArmed && deadline !== null ? Math.max(0, deadline - now) : 0;

  const send = (next: { answers?: Record<string, QuestionAnswer>; approved?: boolean; autoAccepted?: boolean }) => {
    if (!live) return;
    setSubmitted(true);
    onSubmit(
      formatAnswersMessage(q, {
        answers: next.answers ?? answers,
        corrections: flagged,
        approved: next.approved,
        note: adjusting ? note : undefined,
        autoAccepted: next.autoAccepted,
      }),
    );
  };

  useEffect(() => {
    if (!autoArmed || deadline === null) return;
    const tick = setInterval(() => {
      const t = Date.now();
      setNow(t);
      if (t >= deadline) {
        clearInterval(tick);
        autoSent.add(q.id);
        send({ answers: recommended, approved: true, autoAccepted: true });
      }
    }, 200);
    return () => clearInterval(tick);
    // send/recommended are recreated each render; the deadline and armed state are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoArmed, deadline, q.id]);

  // The user is answering: stop the countdown so it never sends over them.
  // Only controls count — a touch that scrolls past the card is not an answer.
  const stopAuto = (e: React.SyntheticEvent) => {
    if (autoArmed && (e.target as HTMLElement).closest('button, input, textarea')) setAutoStopped(true);
  };

  const pick = (question: AskUserQuestion, label: string) => {
    if (!live) return;
    if (sendOnClick) {
      send({ answers: { [question.id]: { selected: [label] } } });
      return;
    }
    setAnswers((prev) => {
      const current = prev[question.id] ?? { selected: [] };
      let selected: string[];
      if (question.multi_select) {
        selected = current.selected.includes(label)
          ? current.selected.filter((l) => l !== label)
          : question.options.map((o) => o.label).filter((l) => l === label || current.selected.includes(l));
      } else {
        selected = current.selected.includes(label) ? [] : [label];
      }
      // A single-select choice replaces "Other…"; multi-select keeps both.
      const other = question.multi_select ? current.other : undefined;
      if (!question.multi_select) setOtherOpen((o) => ({ ...o, [question.id]: false }));
      return { ...prev, [question.id]: { selected, ...(other !== undefined && { other }) } };
    });
  };

  const toggleOther = (question: AskUserQuestion) => {
    if (!live) return;
    const open = !otherOpen[question.id];
    setOtherOpen((o) => ({ ...o, [question.id]: open }));
    setAnswers((prev) => {
      const current = prev[question.id] ?? { selected: [] };
      if (!open) return { ...prev, [question.id]: { selected: current.selected } };
      return {
        ...prev,
        [question.id]: { selected: question.multi_select ? current.selected : [], other: current.other ?? '' },
      };
    });
  };

  const allAnswered = q.questions.every((question) => isQuestionAnswered(answers[question.id]));
  const flagsComplete = Object.values(flagged).every((t) => t.trim());
  const canSubmit = live && allAnswered && flagsComplete && (!adjusting || note.trim().length > 0);

  return (
    <div
      className={cn(
        'max-w-3xl rounded-surface border border-input bg-card',
        live ? 'shadow-surface' : 'opacity-80',
      )}
      aria-label={isPlan ? 'Plan to confirm' : 'Questions from the agent'}
      onPointerDownCapture={stopAuto}
      onKeyDownCapture={stopAuto}
    >
      <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-2.5">
        <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {isPlan ? 'Confirm before I build' : 'Before I start'}
        </span>
        {!live && (
          <span className="text-xs text-placeholder">{submitted ? 'Sent' : 'Answered'}</span>
        )}
      </div>

      <div className="space-y-4 px-4 py-3">
        {isPlan && q.plan && (
          <div className="space-y-1.5">
            <p className="text-sm text-foreground">{q.plan.summary}</p>
            {q.plan.steps && q.plan.steps.length > 0 && (
              <ol className="list-decimal space-y-0.5 pl-5 text-sm text-muted-foreground">
                {q.plan.steps.map((step, i) => (
                  <li key={i}>{step}</li>
                ))}
              </ol>
            )}
          </div>
        )}

        {q.assumptions && q.assumptions.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground">
              I&apos;m assuming{live ? ' — flag anything that’s wrong' : ''}
            </p>
            <ul className="space-y-1">
              {q.assumptions.map((a, i) => {
                const isFlagged = flagged[i] !== undefined;
                return (
                  <li key={i} className="text-sm">
                    <div className="flex items-start gap-2">
                      <button
                        type="button"
                        disabled={!live}
                        onClick={() =>
                          setFlagged((prev) => {
                            const next = { ...prev };
                            if (isFlagged) delete next[i];
                            else next[i] = '';
                            return next;
                          })
                        }
                        aria-pressed={isFlagged}
                        title={isFlagged ? 'Undo' : 'This is wrong'}
                        className={cn(
                          'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border text-[10px] leading-none transition-colors',
                          isFlagged
                            ? 'border-red-400 bg-red-50 text-red-600 dark:border-red-500/60 dark:bg-red-500/10 dark:text-red-400'
                            : 'border-input text-emerald-600 hover:border-red-300 dark:text-emerald-400',
                        )}
                      >
                        {isFlagged ? '✕' : '✓'}
                      </button>
                      <span className={cn(isFlagged && 'text-placeholder line-through')}>{a}</span>
                    </div>
                    {isFlagged && live && (
                      <Input
                        autoFocus
                        value={flagged[i]}
                        onChange={(e) => setFlagged((prev) => ({ ...prev, [i]: e.target.value }))}
                        placeholder="What should it be instead?"
                        className="ml-6 mt-1 w-[calc(100%-1.5rem)]"
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {q.questions.map((question) => {
          const ans = answers[question.id];
          const allowOther = question.allow_other !== false;
          return (
            <fieldset key={question.id} className="space-y-2" disabled={!live}>
              <legend className="text-sm font-medium text-foreground">
                {question.question}
                {question.multi_select && (
                  <span className="ml-1.5 text-xs font-normal text-placeholder">choose any</span>
                )}
              </legend>
              <div className="flex flex-wrap gap-2" role={question.multi_select ? 'group' : 'radiogroup'}>
                {question.options.map((o) => {
                  const selected = ans?.selected.includes(o.label) ?? false;
                  return (
                    <button
                      key={o.label}
                      type="button"
                      role={question.multi_select ? 'checkbox' : 'radio'}
                      aria-checked={selected}
                      title={o.description}
                      onClick={() => pick(question, o.label)}
                      className={cn(
                        'group flex max-w-full touch-manipulation flex-col items-start rounded-field border px-3 py-2 text-left text-sm transition-colors md:py-1.5',
                        selected
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-input bg-muted text-foreground hover:bg-border',
                        !live && 'cursor-default hover:bg-inherit',
                      )}
                    >
                      <span className="flex items-center gap-1.5 font-medium">
                        {o.label}
                        {o.recommended && (
                          <span
                            className={cn(
                              'rounded-field px-1 py-px text-[10px] font-medium uppercase tracking-wide',
                              selected
                                ? 'bg-primary-foreground/20 text-primary-foreground'
                                : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400',
                            )}
                          >
                            Recommended
                          </span>
                        )}
                      </span>
                      {o.description && (
                        <span
                          className={cn(
                            'text-xs',
                            selected ? 'text-primary-foreground/75' : 'text-muted-foreground',
                          )}
                        >
                          {o.description}
                        </span>
                      )}
                    </button>
                  );
                })}
                {allowOther && live && (
                  <button
                    type="button"
                    onClick={() => toggleOther(question)}
                    aria-pressed={!!otherOpen[question.id]}
                    className={cn(
                      'touch-manipulation rounded-field border border-dashed px-3 py-2 text-sm transition-colors md:py-1.5',
                      otherOpen[question.id]
                        ? 'border-muted-foreground text-foreground'
                        : 'border-input text-muted-foreground hover:border-muted-foreground hover:text-foreground',
                    )}
                  >
                    Other…
                  </button>
                )}
              </div>
              {otherOpen[question.id] && live && (
                <Input
                  autoFocus
                  value={ans?.other ?? ''}
                  onChange={(e) =>
                    setAnswers((prev) => ({
                      ...prev,
                      [question.id]: { selected: prev[question.id]?.selected ?? [], other: e.target.value },
                    }))
                  }
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && sendOnClick && e.currentTarget.value.trim()) {
                      send({ answers: { [question.id]: { selected: [], other: e.currentTarget.value } } });
                    }
                  }}
                  placeholder="Type your answer"
                />
              )}
            </fieldset>
          );
        })}

        {adjusting && live && (
          <Textarea
            autoFocus
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
            placeholder="What should change?"
            className="resize-none"
          />
        )}
      </div>

      {live && !(sendOnClick && !otherOpen[q.questions[0]?.id]) && (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-4 py-2.5">
          {isPlan ? (
            <>
              {adjusting ? (
                <Button variant="ghost" size="sm" onClick={() => setAdjusting(false)}>
                  Cancel
                </Button>
              ) : (
                <Button variant="outline" size="sm" onClick={() => setAdjusting(true)}>
                  Adjust…
                </Button>
              )}
              <Button
                size="sm"
                disabled={!canSubmit}
                onClick={() => send({ approved: !adjusting })}
              >
                {adjusting ? 'Send changes' : Object.keys(flagged).length ? 'Build with corrections' : 'Build it'}
              </Button>
            </>
          ) : (
            <Button size="sm" disabled={!canSubmit} onClick={() => send({})}>
              Submit
            </Button>
          )}
        </div>
      )}

      {autoArmed && (
        <div className="border-t border-border">
          <div className="flex items-center justify-between gap-2 px-4 py-2 text-xs text-muted-foreground">
            <span aria-live="off">
              {isPlan ? 'Building with the recommended answers' : 'Accepting the recommended answers'} in{' '}
              <span className="tabular-nums font-medium text-foreground">{Math.ceil(remainingMs / 1000)}s</span>
            </span>
            <Button
              variant="ghost"
              size="xs"
              onClick={() => setAutoStopped(true)}
              className="text-muted-foreground"
            >
              Wait
            </Button>
          </div>
          <div
            className="h-1 overflow-hidden rounded-b-surface bg-muted"
            role="progressbar"
            aria-label="Time left before the recommended answers are accepted"
            aria-valuemin={0}
            aria-valuemax={autoAcceptMs(q) / 1000}
            aria-valuenow={Math.ceil(remainingMs / 1000)}
          >
            <div
              className="h-full bg-primary transition-[width] duration-200 ease-linear"
              style={{ width: `${(remainingMs / autoAcceptMs(q)) * 100}%` }}
            />
          </div>
        </div>
      )}
    </div>
  );
}

import { beforeEach, describe, expect, it, vi } from 'vitest';

const toast = vi.hoisted(() => ({ warning: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const { toastWidgetWarnings } = await import('./widget-warnings');

beforeEach(() => toast.warning.mockReset());

describe('toastWidgetWarnings', () => {
  it('shows nothing and reports so when there are no warnings', () => {
    expect(toastWidgetWarnings('Dashboard duplicated', [])).toBe(false);
    expect(toastWidgetWarnings('Dashboard duplicated', undefined)).toBe(false);
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it('names each widget and its detail, as the import note does, in a toast that stays until dismissed', () => {
    const shown = toastWidgetWarnings('Restored to version 3', [
      { widget: 'Foreign', detail: 'left unbound' },
      { widget: 'Disabled', detail: 'also unbound' },
    ]);
    expect(shown).toBe(true);
    expect(toast.warning).toHaveBeenCalledWith(
      'Restored to version 3 with 2 note(s): Foreign — left unbound; Disabled — also unbound',
      { duration: Infinity, closeButton: true },
    );
  });

  it('names the first five and counts the rest, so the toast stays short enough to close', () => {
    const warnings = Array.from({ length: 7 }, (_, i) => ({ widget: `W${i + 1}`, detail: 'left unbound' }));
    toastWidgetWarnings('Dashboard duplicated', warnings);
    expect(toast.warning.mock.calls[0][0]).toBe(
      'Dashboard duplicated with 7 note(s): W1 — left unbound; W2 — left unbound; W3 — left unbound; W4 — left unbound; W5 — left unbound; and 2 more',
    );
  });

  it('names all five when there are exactly five', () => {
    const warnings = Array.from({ length: 5 }, (_, i) => ({ widget: `W${i + 1}`, detail: 'x' }));
    toastWidgetWarnings('Dashboard duplicated', warnings);
    expect(toast.warning.mock.calls[0][0]).toBe('Dashboard duplicated with 5 note(s): W1 — x; W2 — x; W3 — x; W4 — x; W5 — x');
  });
});

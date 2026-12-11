// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { PaperCommentsPanel } from './PaperCommentsPanel';

afterEach(cleanup);

const draft = { quote: 'Revenue rose 12%', blockId: 'p1', occurrence: 0, context: null };
const placeholder = 'Comment, @ to mention someone, or @query to ask query';

function panel(canComment: boolean) {
  return (
    <PaperCommentsPanel
      paperId="11111111-1111-4111-8111-111111111111"
      comments={[]}
      currentUserId={null}
      canComment={canComment}
      canEdit={false}
      activeThreadId={null}
      draft={draft}
      order={[]}
      onDraftDone={() => {}}
      onSelectThread={() => {}}
      onChanged={() => {}}
      onClose={() => {}}
    />
  );
}

describe('PaperCommentsPanel', () => {
  it('does not offer a draft composer to a reader who cannot comment', () => {
    const { rerender } = render(panel(false));
    expect(screen.queryByPlaceholderText(placeholder)).toBeNull();
    expect(screen.getByText('No comments')).toBeTruthy();

    rerender(panel(true));
    expect(screen.getByPlaceholderText(placeholder)).toBeTruthy();
  });
});

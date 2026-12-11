import { describe, expect, it } from 'vitest';
import type { OrgConfigVersionRow } from '@/lib/org-config/store';
import { sectionsFor } from './apply';
import type { OrgConfigDraftRow } from './store';

/** The sections a ready draft is reviewed in, against the stored config (fixed fixtures, no I/O). */

const CATALOG = 'catalog:\n  answerSurface:\n    database: ANALYTICS\n';
const QUESTIONS = '  starterQuestions:\n    - What was revenue last month?\n    - How many active customers do we have?\n';
const CURRENT_ORG = 'org:\n  displayName: Acme\n  allowedEmailDomains: [acme.com]\n';

function draftRow(orgYaml: string) {
  return { id: 'd', status: 'ready', files: { orgYaml, semanticYaml: '', knowledgeMd: '' }, annotations: null } as unknown as OrgConfigDraftRow;
}
function current(orgYaml: string) {
  return { id: 'v', version: 4, orgYaml, semanticYaml: '', knowledgeMd: '', schemaVersion: 1 } as unknown as OrgConfigVersionRow;
}

describe('sectionsFor', () => {
  it('offers org.starterQuestions only when the draft has drafted starter questions', () => {
    expect(sectionsFor(draftRow(CURRENT_ORG + CATALOG), current(CURRENT_ORG)).map((s) => s.id)).toEqual(['catalog']);
    expect(sectionsFor(draftRow(CURRENT_ORG + '  starterQuestions: []\n' + CATALOG), current(CURRENT_ORG)).map((s) => s.id)).toEqual(['catalog']);

    const sections = sectionsFor(draftRow(CURRENT_ORG + QUESTIONS + CATALOG), current(CURRENT_ORG));
    expect(sections.map((s) => s.id)).toEqual(['catalog', 'org.starterQuestions']);
    expect(sections[1]).toMatchObject({
      file: 'org.yaml',
      key: 'starterQuestions',
      draft: '- What was revenue last month?\n- How many active customers do we have?\n',
      current: null,
    });
    // Nothing stored yet: still offered.
    expect(sectionsFor(draftRow('org:\n' + QUESTIONS + CATALOG), null).map((s) => s.id)).toEqual(['catalog', 'org.starterQuestions']);
  });

  it("shows the current list beside it, and offers none when the draft just carries the current list over", () => {
    const own = CURRENT_ORG + '  starterQuestions: [Own question?]\n';
    expect(sectionsFor(draftRow(CURRENT_ORG + QUESTIONS + CATALOG), current(own))[1].current).toBe('[Own question?]\n');
    expect(sectionsFor(draftRow(own + CATALOG), current(own)).map((s) => s.id)).toEqual(['catalog']);
  });
});

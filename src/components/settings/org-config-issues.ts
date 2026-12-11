// An org config issue as the admin routes answer it (400 + `issues`), and its
// one-line form for the settings views.

export interface Issue {
  file?: string;
  path?: string;
  line?: number;
  message: string;
}

export function formatIssue(issue: Issue): string {
  const where = [issue.file && (issue.line ? `${issue.file}:${issue.line}` : issue.file), issue.path].filter(Boolean).join(' ');
  return where ? `${where}: ${issue.message}` : issue.message;
}

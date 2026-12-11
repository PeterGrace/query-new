import type { Components } from 'react-markdown';
import { cn } from '@/lib/utils';

// How settings render markdown (knowledge.md's preview, the in-app docs).
// No typography plugin in this app: each element is styled here. Headings carry
// their source line, so the outline (built from the source) can find them.
function heading(Tag: 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6', className: string): Components[typeof Tag] {
  return function Heading({ node, children }) {
    return (
      <Tag data-source-line={node?.position?.start.line} tabIndex={-1} className={cn('scroll-mt-2 font-semibold outline-none', className)}>
        {children}
      </Tag>
    );
  };
}

export const MARKDOWN_COMPONENTS: Components = {
  h1: heading('h1', 'mt-5 mb-2 text-xl first:mt-0'),
  h2: heading('h2', 'mt-5 mb-2 text-lg first:mt-0'),
  h3: heading('h3', 'mt-4 mb-1.5 text-base first:mt-0'),
  h4: heading('h4', 'mt-3 mb-1 text-sm first:mt-0'),
  h5: heading('h5', 'mt-3 mb-1 text-sm first:mt-0'),
  h6: heading('h6', 'mt-3 mb-1 text-sm text-muted-foreground first:mt-0'),
  p: ({ children }) => <p className="my-2 text-sm leading-6">{children}</p>,
  ul: ({ children }) => <ul className="my-2 list-disc space-y-1 pl-5 text-sm">{children}</ul>,
  ol: ({ children }) => <ol className="my-2 list-decimal space-y-1 pl-5 text-sm">{children}</ol>,
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noreferrer noopener" className="text-primary-text underline underline-offset-2">
      {children}
    </a>
  ),
  blockquote: ({ children }) => <blockquote className="my-2 border-l-2 pl-3 text-muted-foreground">{children}</blockquote>,
  code: ({ children }) => <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">{children}</code>,
  pre: ({ children }) => <pre className="my-2 overflow-x-auto rounded-md bg-muted p-3 text-xs [&_code]:bg-transparent [&_code]:p-0">{children}</pre>,
  table: ({ children }) => (
    <div className="my-2 overflow-x-auto">
      <table className="w-full border-collapse text-sm">{children}</table>
    </div>
  ),
  th: ({ children }) => <th className="border px-2 py-1 text-left font-medium">{children}</th>,
  td: ({ children }) => <td className="border px-2 py-1 align-top">{children}</td>,
  hr: () => <hr className="my-4" />,
};

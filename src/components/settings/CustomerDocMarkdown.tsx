import Link from 'next/link';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { docLinkTarget } from '@/lib/docs/customer-docs';
import { MARKDOWN_COMPONENTS } from './markdown-components';

const LINK_CLASS = 'text-primary-text underline underline-offset-2';

const COMPONENTS: Components = {
  ...MARKDOWN_COMPONENTS,
  a: ({ href, children }) => {
    const target = docLinkTarget(href);
    if (!target) return <>{children}</>;
    if (target.external) {
      return (
        <a href={target.href} target="_blank" rel="noreferrer noopener" className={LINK_CLASS}>
          {children}
        </a>
      );
    }
    return (
      <Link href={target.href} className={LINK_CLASS}>
        {children}
      </Link>
    );
  },
};

interface MdNode {
  type: string;
  value?: string;
  children?: MdNode[];
}

/**
 * Drops HTML comments (the generated docs' header). Any other raw HTML is
 * left for react-markdown, which shows it as text with no rehype-raw: the docs
 * write placeholders like "<org id>", which parse as tags, and skipHtml would
 * drop them.
 */
function dropHtmlComments() {
  const visit = (node: MdNode): void => {
    if (!node.children) return;
    node.children = node.children.filter((child) => {
      if (child.type !== 'html' || child.value === undefined) return true;
      child.value = child.value.replace(/<!--[\s\S]*?-->/g, '');
      return child.value.trim() !== '';
    });
    node.children.forEach(visit);
  };
  return visit;
}

/** A served doc (src/lib/docs/customer-docs.ts), its links kept inside the app. */
export function CustomerDocMarkdown({ markdown }: { markdown: string }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm, dropHtmlComments]} components={COMPONENTS}>
      {markdown}
    </ReactMarkdown>
  );
}

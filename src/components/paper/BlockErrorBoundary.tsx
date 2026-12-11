'use client';

import { Component, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
  fallback: ReactNode;
  /** Retries the children when it changes (the node was edited). */
  resetKey?: unknown;
}

/**
 * Around a node view: a block that throws while drawing shows the fallback,
 * instead of taking the whole paper down for everyone who opens it.
 */
export class BlockErrorBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error('[paper] A block failed to render', error);
  }

  componentDidUpdate(prev: Props) {
    if (this.state.failed && prev.resetKey !== this.props.resetKey) this.setState({ failed: false });
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export function UnreadableBlock() {
  return <div className="rounded-md border border-dashed px-3 py-4 text-center text-sm text-muted-foreground">This block can&apos;t be displayed</div>;
}

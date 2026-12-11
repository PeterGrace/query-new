/**
 * The comment a page was opened for, from a notification's link
 * (commentPath in ./target.ts): `comment` names it, and the one it is on:
 * `thread` on a paper, `message` or `artifact` in a chat. Client-safe.
 */
export interface LinkedComment {
  commentId: string | null;
  threadId: string | null;
  messageId: string | null;
  artifactId: string | null;
}

export function parseLinkedComment(search: string): LinkedComment {
  const params = new URLSearchParams(search);
  return {
    commentId: params.get('comment'),
    threadId: params.get('thread'),
    messageId: params.get('message'),
    artifactId: params.get('artifact'),
  };
}

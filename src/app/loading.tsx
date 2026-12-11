import { ChatSkeleton } from '@/components/chat/ChatSkeleton';

export default function Loading() {
  // AppFrame already supplies the full-height row and the history panel, so
  // this fallback only fills the content column.
  return <ChatSkeleton />;
}

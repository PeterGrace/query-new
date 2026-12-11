'use client';

import { useSidebar, useShowsHistory } from '@/hooks/useSidebar';
import { AppHeader } from './AppHeader';

interface AppHeaderProps {
  onMenuClick?: () => void;
  title?: string;
  titleLink?: boolean;
  projectName?: string;
  viaMcp?: boolean;
  sourceLink?: { label: string; href: string };
  actions?: React.ReactNode;
  hideNav?: boolean;
  showMenu?: boolean;
  menuExpanded?: boolean;
  navInSidebar?: boolean;
}

interface AppShellProps {
  children: React.ReactNode;
  headerProps?: Partial<AppHeaderProps>;
  customHeader?: (props: { onMenuClick: () => void }) => React.ReactNode;
  hideHeader?: boolean;
}

/**
 * Page-level header plus content. The history panel is rendered above the
 * route by AppFrame, so all this owns is the button that reopens it.
 */
export function AppShell({
  children,
  headerProps,
  customHeader,
  hideHeader = false,
}: AppShellProps) {
  const { isOpen, isMobile, toggle } = useSidebar();
  const showsHistory = useShowsHistory();
  // From md up the panel never fully hides (it collapses to an icon rail with
  // its own toggle), so the header button is for the mobile overlay only. On
  // mobile the open panel owns dismissal (its toggle + backdrop) and the header
  // sits inside the inert column anyway.
  const showMenu = showsHistory && (!isOpen || !isMobile);

  return (
    <>
      {!hideHeader && (
        customHeader ? (
          customHeader({ onMenuClick: toggle })
        ) : (
          <AppHeader
            {...headerProps}
            onMenuClick={toggle}
            showMenu={showMenu && headerProps?.showMenu !== false}
            menuExpanded={isOpen}
            navInSidebar={showsHistory}
          />
        )
      )}
      {children}
    </>
  );
}

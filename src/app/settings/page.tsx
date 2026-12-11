import { signedInSession } from '@/lib/auth/signed-in-session';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { User, Building2, Palette, SlidersHorizontal, Plug, Database } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ThemeSelector } from '@/components/settings/ThemeSelector';
import { FontManager } from '@/components/settings/FontManager';
import { ChartPlacementSelector } from '@/components/settings/ChartPlacementSelector';
import { StoryBlocksSelector } from '@/components/settings/StoryBlocksSelector';
import { RoutingModeSelector } from '@/components/settings/RoutingModeSelector';
import { ModelSelector } from '@/components/settings/ModelSelector';
import { LabelManager } from '@/components/settings/LabelManager';
import { McpTokenManager } from '@/components/settings/McpTokenManager';
import { SettingsTabs, type SettingsGroup } from '@/components/settings/SettingsTabs';
import { SettingsSection } from '@/components/settings/SettingsSection';
import { AppShell } from '@/components/layout/AppShell';
import { isAdmin } from '@/lib/admin';
import { ensureProfile } from '@/lib/db/ensure-profile';
import { resolveOrgId } from '@/lib/orgs/context';
import { isMultiTenant } from '@/lib/orgs/platform';
import { isPlatformAdmin } from '@/lib/platform/admins';
import { SignOutButton } from '@/components/auth/SignOutButton';
import { DeleteAccount } from '@/components/settings/DeleteAccount';
import { getRequestAppUrl } from '@/lib/request-url';
import { getRequestBranding } from '@/lib/org-config/request-branding';

export const dynamic = 'force-dynamic';

export default async function SettingsPage() {
  const session = await signedInSession();

  if (!session?.user) {
    redirect('/login');
  }

  // Derived from the request host so preview deploys advertise themselves,
  // not production.
  const mcpUrl = `${await getRequestAppUrl()}/mcp`;
  // The root layout's branding: the org the user acts in.
  const {
    branding: { productName },
  } = await getRequestBranding();
  const email = session.user.email;
  const admin = email ? await isAdmin(email, await resolveOrgId(await ensureProfile({ email }))) : false;
  const platformAdmin = isPlatformAdmin(email);

  const groups: SettingsGroup[] = [
    {
      id: 'account',
      label: 'Account',
      icon: <User className="size-4" />,
      content: (
        <>
          <SettingsSection title="Account" description="Manage your account settings">
            <div className="space-y-2">
              <p className="text-sm text-muted-foreground">Email</p>
              <p className="font-medium">{session.user.email}</p>
            </div>
          </SettingsSection>

          <SettingsSection title="Sign Out" description="Sign out of your account" action={<SignOutButton />} />

          {email && (
            <SettingsSection
              title="Delete account"
              description={
                <>
                  Permanently deletes your account and your own data: memories, notifications, tokens and bookmarks.
                  Conversations, dashboards, apps and schedules you own stay with their organization and move to one of
                  its owners; what you wrote there stays, no longer under your name. If you are an organization&apos;s only
                  owner, make someone else owner first.
                </>
              }
            >
              <DeleteAccount email={email} />
            </SettingsSection>
          )}
        </>
      ),
    },
    {
      id: 'organization',
      label: 'Organization',
      icon: <Building2 className="size-4" />,
      content: (
        <>
          {isMultiTenant() && (
            <SettingsSection
              title="Your organizations"
              description="Switch between your organizations or create a new one"
              action={
                <Button variant="outline" asChild>
                  <Link href="/settings/organizations">Manage</Link>
                </Button>
              }
            />
          )}

          {admin && (
            <SettingsSection
              title="Admin"
              description="Company and sign-in, users, secrets, warehouse and usage for the whole organization"
              action={
                <Button variant="outline" asChild>
                  <Link href="/settings/admin">Admin settings</Link>
                </Button>
              }
            />
          )}

          {platformAdmin && (
            <SettingsSection
              title="Platform"
              description="Every organization on this deployment: status, usage and limits"
              action={
                <Button variant="outline" asChild>
                  <Link href="/platform">Open console</Link>
                </Button>
              }
            />
          )}

          <LabelManager />
        </>
      ),
    },
    {
      id: 'appearance',
      label: 'Appearance',
      icon: <Palette className="size-4" />,
      content: (
        <>
          <SettingsSection title="Appearance" description="Customize how the app looks">
            <ThemeSelector />
          </SettingsSection>

          <SettingsSection
            title="Typography"
            description={
              <>
                Upload font files (.ttf, .otf, .woff, .woff2) and try them as the app&apos;s body or heading font.
                Uploaded fonts are shared with everyone; which one is applied is a per-browser choice, like the theme.
              </>
            }
          >
            <FontManager />
          </SettingsSection>

          <SettingsSection title="Chart placement" description="Choose where charts appear in the chat">
            <ChartPlacementSelector />
          </SettingsSection>

          <SettingsSection
            title="Visual story"
            description="Show the key figures and evidence as visuals under each answer"
          >
            <StoryBlocksSelector />
          </SettingsSection>
        </>
      ),
    },
    {
      id: 'behavior',
      label: 'Behavior',
      icon: <SlidersHorizontal className="size-4" />,
      content: (
        <>
          <SettingsSection
            title="Prompt Routing"
            description="Choose how prompts are routed between chat and dashboard modes"
          >
            <RoutingModeSelector />
          </SettingsSection>

          <SettingsSection title="Model" description="Choose which model runs your sessions">
            <ModelSelector />
          </SettingsSection>

          {admin && (
            <SettingsSection
              title="Organization knowledge"
              description={
                <>
                  What every chat and dashboard agent is told about your organization (knowledge.md), in Config files.
                  Admins only: it goes straight into the agent&apos;s instructions.
                </>
              }
              action={
                <Button variant="outline" asChild>
                  <Link href="/settings/admin/files">Edit</Link>
                </Button>
              }
            />
          )}
        </>
      ),
    },
    {
      id: 'integrations',
      label: 'Integrations',
      icon: <Plug className="size-4" />,
      content: (
        <SettingsSection
          title={<>Connect to {productName}</>}
          description={
            <>
              The {productName} MCP server: add it as a custom connector and you can run analyses with {productName}
              directly in your conversation. Apps sign in as you; personal tokens are for the command line and scripts.
            </>
          }
        >
          <McpTokenManager mcpUrl={mcpUrl} productName={productName} />
        </SettingsSection>
      ),
    },
    {
      id: 'data',
      label: 'Data',
      icon: <Database className="size-4" />,
      content: (
        <SettingsSection
          title="Scheduled Queries"
          description="Schedule recurring SQL queries with threshold alerts"
          action={
            <Button variant="outline" asChild>
              <Link href="/settings/scheduled-queries">Manage</Link>
            </Button>
          }
        />
      ),
    },
  ];

  return (
    <AppShell>
      <div className="scrollbar-stable flex-1 overflow-y-auto overflow-x-hidden">
        <div className="@container max-w-5xl mx-auto p-4 sm:p-6 space-y-6">
          <h1 className="text-3xl font-bold">Settings</h1>

          <SettingsTabs groups={groups} />
        </div>
      </div>
    </AppShell>
  );
}

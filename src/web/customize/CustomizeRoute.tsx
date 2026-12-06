import { useState } from 'react';
import { Chrome } from '../components/Chrome';
import { ResourceGate } from '../components/StateSurface';
import { useConfig, type Config } from '../data/api';
import { ConfigCardGrid } from './ConfigCardGrid';
import { WorkspaceConfigTab } from './WorkspaceConfigTab';
import { parseWorkspaceConfig } from './configYaml';

const TABS = ['hooks', 'templates', 'config'] as const;
type CustomizeTab = (typeof TABS)[number];

function profileCount(config: Config): number {
  if (!config.workspace) return 0;
  const parsed = parseWorkspaceConfig(config.workspace.content);
  return parsed.kind === 'parsed' ? parsed.routing.profiles.length : 0;
}

function CustomizeChrome({
  active = 'hooks',
  config,
  onSelect,
}: {
  active?: CustomizeTab;
  config?: Config;
  onSelect?: (tab: CustomizeTab) => void;
}) {
  return (
    <Chrome
      title="Customize"
      crumbs={['workspace', 'config']}
      tabs={[
        ['Hooks', config?.hooks.length ?? 0],
        ['Templates', config?.templates.length ?? 0],
        ['Config', config ? profileCount(config) : 0],
      ]}
      activeTab={TABS.indexOf(active)}
      onTabSelect={i => onSelect?.(TABS[i] ?? 'hooks')}
    />
  );
}

function CustomizeScreen({ config, readError }: { config: Config; readError?: Error }) {
  const [tab, setTab] = useState<CustomizeTab>('hooks');
  return (
    <>
      <CustomizeChrome active={tab} config={config} onSelect={setTab} />
      {tab === 'hooks' && <ConfigCardGrid files={config.hooks} kind="hooks" />}
      {tab === 'templates' && <ConfigCardGrid files={config.templates} kind="templates" />}
      {tab === 'config' && (
        <WorkspaceConfigTab workspace={config.workspace} readError={readError} />
      )}
    </>
  );
}

export function CustomizeRoute() {
  return (
    <ResourceGate
      resource={useConfig()}
      loadingLabel="Loading config…"
      header={<CustomizeChrome />}
    >
      {(config, readError) => <CustomizeScreen config={config} readError={readError} />}
    </ResourceGate>
  );
}

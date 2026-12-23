'use client';

import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import type { AffineConfig } from '@/lib/affine';

type TextField = Exclude<keyof AffineConfig, 'args'>;

const FIELDS: { key: TextField; label: string; hint: string }[] = [
  { key: 'baseUrl', label: 'AFFiNE address (optional)', hint: 'Used to link to the pages you sent, such as https://affine.example.com.' },
  { key: 'docId', label: 'Page ID', hint: 'The page that contains the table: the last part of its link.' },
  { key: 'databaseBlockId', label: 'Table ID', hint: 'The block ID of the table on that page.' },
  { key: 'typeColumn', label: 'Type column (optional)', hint: 'Column that says what kind of page it is.' },
  { key: 'typeValue', label: 'Type value (optional)', hint: 'What to fill in there for a meeting.' },
  { key: 'dateColumn', label: 'Date column (optional)', hint: 'Gets the date of the meeting.' },
  { key: 'createdColumn', label: 'Created column (optional)', hint: 'Gets the moment of sending.' },
  { key: 'editedColumn', label: 'Last edited column (optional)', hint: 'Also gets the moment of sending.' },
  { key: 'tagsColumn', label: 'Tags column (optional)', hint: 'Gets the meeting tags. Meetily asks before it adds a tag that the table does not have yet.' },
  { key: 'sharedNote', label: 'Shared-by line (optional)', hint: 'First line of every page, such as: Shared by Sam from Meetily on {date}' },
];

export function AffineSettings() {
  const [config, setConfig] = useState<AffineConfig | null>(null);
  const [busy, setBusy] = useState<'save' | 'test' | null>(null);

  useEffect(() => {
    invoke<AffineConfig>('api_get_affine_config')
      .then(setConfig)
      .catch(error => {
        console.error('Failed to load AFFiNE settings:', error);
        toast.error('Failed to load AFFiNE settings', { description: String(error) });
      });
  }, []);

  if (!config) return null;

  const run = async (action: 'save' | 'test') => {
    setBusy(action);
    try {
      if (action === 'save') {
        setConfig(await invoke<AffineConfig>('api_save_affine_config', { config }));
        toast.success('AFFiNE settings saved');
      } else {
        const columns = await invoke<string[]>('api_test_affine_config', { config });
        toast.success('Table found', { description: `Columns: ${columns.join(', ')}` });
      }
    } catch (error) {
      console.error(`AFFiNE ${action} failed:`, error);
      toast.error(action === 'save' ? 'Failed to save AFFiNE settings' : 'Could not reach the AFFiNE table', {
        description: String(error),
        duration: 10000,
      });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="rounded-lg border border-gray-200 bg-white p-6 shadow-sm">
      <h3 className="mb-2 text-lg font-semibold text-gray-900">AFFiNE</h3>
      <p className="mb-4 text-sm text-gray-600">
        Send a meeting to a table in AFFiNE as a new page. This uses an AFFiNE MCP server on this computer,
        which also takes care of signing in.
      </p>
      <div className="space-y-4">
        <label className="block text-sm font-medium text-gray-700">
          Command
          <Input
            value={config.command}
            onChange={event => setConfig({ ...config, command: event.target.value })}
            placeholder="/opt/homebrew/bin/node"
            className="mt-1 font-mono"
          />
          <span className="text-xs font-normal text-gray-500">Full path of the program that starts the MCP server.</span>
        </label>
        <label className="block text-sm font-medium text-gray-700">
          Arguments
          <Textarea
            value={config.args.join('\n')}
            onChange={event => setConfig({ ...config, args: event.target.value.split('\n') })}
            rows={4}
            className="mt-1 font-mono"
          />
          <span className="text-xs font-normal text-gray-500">One per line. Do not put a password here.</span>
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          {FIELDS.map(({ key, label, hint }) => (
            <label key={key} className="block text-sm font-medium text-gray-700">
              {label}
              <Input
                value={config[key]}
                onChange={event => setConfig({ ...config, [key]: event.target.value })}
                className="mt-1"
              />
              <span className="text-xs font-normal text-gray-500">{hint}</span>
            </label>
          ))}
        </div>
        <div className="flex gap-2">
          <Button onClick={() => void run('save')} disabled={busy !== null}>Save</Button>
          <Button variant="outline" onClick={() => void run('test')} disabled={busy !== null}>
            {busy === 'test' && <Loader2 className="animate-spin" />}
            Test connection
          </Button>
        </div>
      </div>
    </div>
  );
}

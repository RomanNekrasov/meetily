"use client";

import { Copy, ListChecks, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { ActionItem, actionItemsToMarkdown } from '@/lib/meeting-markdown';

interface ActionItemsProps {
  items: ActionItem[] | null;
  isExtracting: boolean;
  onExtract: () => void;
  include: boolean;
  onIncludeChange: (include: boolean) => void;
}

export function ActionItems({ items, isExtracting, onExtract, include, onIncludeChange }: ActionItemsProps) {
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(actionItemsToMarkdown(items ?? []));
      toast.success('Action items copied to clipboard');
    } catch (error) {
      console.error('Failed to copy action items:', error);
      toast.error('Failed to copy action items');
    }
  };

  return (
    <section aria-label="Action items" className="mx-6 mt-4 rounded-lg border border-gray-200 bg-gray-50 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <ListChecks className="h-4 w-4 text-gray-500" aria-hidden />
        <h3 className="mr-auto text-sm font-semibold text-gray-900">
          Action items{items && items.length > 0 ? ` (${items.length})` : ''}
        </h3>
        {items && items.length > 0 && (
          <Button variant="outline" size="sm" onClick={() => void handleCopy()}>
            <Copy />
            Copy action items
          </Button>
        )}
        <Button variant="outline" size="sm" onClick={onExtract} disabled={isExtracting}>
          {isExtracting && <Loader2 className="animate-spin" />}
          {isExtracting ? 'Finding...' : items ? 'Find again' : 'Find action items'}
        </Button>
      </div>

      {items?.length === 0 && (
        <p className="mt-2 text-sm text-gray-600">No action items were found in this meeting.</p>
      )}
      {items && items.length > 0 && (
        <>
          <ul className="mt-3 max-h-60 space-y-2 overflow-y-auto">
            {items.map((item, index) => (
              <li key={index} className="text-sm text-gray-900">
                {item.task}
                {(item.owner || item.deadline) && (
                  <span className="text-gray-500"> · {[item.owner, item.deadline].filter(Boolean).join(' · ')}</span>
                )}
              </li>
            ))}
          </ul>
          <label className="mt-3 flex items-center gap-2 text-sm text-gray-600">
            <Switch checked={include} onCheckedChange={onIncludeChange} />
            Include when copying or sending the summary
          </label>
        </>
      )}
    </section>
  );
}

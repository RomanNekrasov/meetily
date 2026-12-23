"use client";

import { Button } from '@/components/ui/button';
import { ButtonGroup } from '@/components/ui/button-group';
import { Copy, Save, Loader2, Download, Send } from 'lucide-react';
import Analytics from '@/lib/analytics';

interface SummaryUpdaterButtonGroupProps {
  isSaving: boolean;
  isDirty: boolean;
  onSave: () => Promise<void>;
  onCopy: () => Promise<void>;
  onExport: () => Promise<void>;
  /** Only set when AFFiNE is configured */
  onSendToAffine?: () => Promise<void>;
  isSendingToAffine: boolean;
}

export function SummaryUpdaterButtonGroup({
  isSaving,
  isDirty,
  onSave,
  onCopy,
  onExport,
  onSendToAffine,
  isSendingToAffine,
}: SummaryUpdaterButtonGroupProps) {
  return (
    <ButtonGroup>
      {/* Save button */}
      <Button
        variant="outline"
        size="sm"
        className={`${isDirty ? 'bg-green-200' : ""}`}
        title={isSaving ? "Saving" : "Save Changes"}
        onClick={() => {
          Analytics.trackButtonClick('save_changes', 'meeting_details');
          onSave();
        }}
        disabled={isSaving}
      >
        {isSaving ? (
          <>
            <Loader2 className="animate-spin" />
            <span className="hidden @[40rem]:inline">Saving...</span>
          </>
        ) : (
          <>
            <Save />
            <span className="hidden @[40rem]:inline">Save</span>
          </>
        )}
      </Button>

      <Button
        variant="outline"
        size="sm"
        title="Save summary as Markdown"
        aria-label="Save summary as Markdown"
        onClick={() => { void onExport(); }}
      >
        <Download />
        <span className="hidden @[40rem]:inline">Save as</span>
      </Button>

      {/* Copy button */}
      <Button
        variant="outline"
        size="sm"
        title="Copy summary as Markdown"
        onClick={() => {
          Analytics.trackButtonClick('copy_summary', 'meeting_details');
          onCopy();
        }}
        className="cursor-pointer"
      >
        <Copy />
        <span className="hidden @[40rem]:inline">Copy</span>
      </Button>

      {onSendToAffine && (
        <Button
          variant="outline"
          size="sm"
          title="Add this meeting to the AFFiNE table"
          onClick={() => { void onSendToAffine(); }}
          disabled={isSendingToAffine}
        >
          {isSendingToAffine ? <Loader2 className="animate-spin" /> : <Send />}
          <span className="hidden @[40rem]:inline">{isSendingToAffine ? 'Sending...' : 'AFFiNE'}</span>
        </Button>
      )}
    </ButtonGroup>
  );
}

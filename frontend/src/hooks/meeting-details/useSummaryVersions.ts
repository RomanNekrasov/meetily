import { useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import type { MeetingSummary, SummaryProcessResponse } from '@/types';
import { parseSummaryContent } from '@/lib/summary-content';

export interface SummaryVersion {
  templateId: string;
  isActive: boolean;
}

interface UseSummaryVersionsProps {
  meetingId: string;
  summaryStatus: string;
  isSummaryDirty: boolean;
  setAiSummary: (summary: MeetingSummary | null) => void;
  onActiveTemplate: (templateId: string) => void;
}

/** The summaries of a meeting that are kept side by side, one per template. */
export function useSummaryVersions({
  meetingId,
  summaryStatus,
  isSummaryDirty,
  setAiSummary,
  onActiveTemplate,
}: UseSummaryVersionsProps) {
  const [versions, setVersions] = useState<SummaryVersion[]>([]);

  useEffect(() => {
    if (summaryStatus !== 'idle' && summaryStatus !== 'completed') return;
    let cancelled = false;
    invoke<SummaryVersion[]>('api_list_summary_versions', { meetingId })
      .then(loaded => {
        if (cancelled) return;
        setVersions(loaded);
        const active = loaded.find(version => version.isActive);
        if (active) onActiveTemplate(active.templateId);
      })
      .catch(error => console.error('Failed to load summary versions:', error));
    return () => { cancelled = true; };
  }, [meetingId, summaryStatus, onActiveTemplate]);

  const selectVersion = useCallback(async (templateId: string) => {
    if (isSummaryDirty) {
      toast.error('Save your changes before switching to another summary');
      return;
    }
    try {
      await invoke('api_select_summary_version', { meetingId, templateId });
      const response = await invoke<SummaryProcessResponse>('api_get_summary', { meetingId });
      setAiSummary(parseSummaryContent(response.data));
      setVersions(current => current.map(version => ({
        ...version,
        isActive: version.templateId === templateId,
      })));
      onActiveTemplate(templateId);
    } catch (error) {
      console.error('Failed to switch summary:', error);
      toast.error('Failed to switch summary', { description: String(error) });
    }
  }, [isSummaryDirty, meetingId, onActiveTemplate, setAiSummary]);

  return { versions, selectVersion };
}

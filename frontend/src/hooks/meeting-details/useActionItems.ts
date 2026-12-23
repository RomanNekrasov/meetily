import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import type { ModelConfig } from '@/components/ModelSettingsModal';
import type { ActionItem } from '@/lib/meeting-markdown';
import {
  readCachedDetectedSummaryLanguage,
  readMeetingSummaryLanguage,
} from '@/lib/summary-language-preferences';

/** The language chosen for this meeting. Null lets the model follow the transcript. */
async function savedSummaryLanguage(meetingId: string): Promise<string | null> {
  try {
    return (await readMeetingSummaryLanguage(meetingId)).language
      ?? await readCachedDetectedSummaryLanguage(meetingId);
  } catch (error) {
    console.warn('Failed to load summary language for action items:', error);
    return null;
  }
}

export function useActionItems(meetingId: string, modelConfig: ModelConfig) {
  // Null means the action items were never extracted
  const [actionItems, setActionItems] = useState<ActionItem[] | null>(null);
  const [extractingMeetingId, setExtractingMeetingId] = useState<string | null>(null);
  const [includeActionItems, setIncludeActionItems] = useState(true);
  const visibleMeetingIdRef = useRef(meetingId);
  visibleMeetingIdRef.current = meetingId;

  useEffect(() => {
    let cancelled = false;
    setActionItems(null);
    invoke<ActionItem[] | null>('api_get_action_items', { meetingId })
      .then(items => { if (!cancelled) setActionItems(items); })
      .catch(error => {
        console.error('Failed to load action items:', error);
        toast.error('Failed to load action items');
      });
    return () => { cancelled = true; };
  }, [meetingId]);

  const extractActionItems = useCallback(async () => {
    setExtractingMeetingId(meetingId);
    try {
      const items = await invoke<ActionItem[]>('api_extract_action_items', {
        meetingId,
        model: modelConfig.provider,
        modelName: modelConfig.model,
        summaryLanguage: await savedSummaryLanguage(meetingId),
      });
      if (visibleMeetingIdRef.current === meetingId) setActionItems(items);
    } catch (error) {
      console.error('Failed to extract action items:', error);
      toast.error('Failed to extract action items', { description: String(error) });
    } finally {
      setExtractingMeetingId(null);
    }
  }, [meetingId, modelConfig.provider, modelConfig.model]);

  return {
    actionItems,
    isExtracting: extractingMeetingId === meetingId,
    extractActionItems,
    includeActionItems,
    setIncludeActionItems,
  };
}

import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import { AffineConfig, AffineExport, isAffineConfigured } from '@/lib/affine';

interface UseAffineExportProps {
  meetingId: string;
  title: string;
  getMarkdown: () => Promise<string>;
}

export function useAffineExport({ meetingId, title, getMarkdown }: UseAffineExportProps) {
  const [isConfigured, setIsConfigured] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [needsConfirmation, setNeedsConfirmation] = useState(false);
  // Tags the AFFiNE table does not have yet, while asking whether to add them
  const [unknownTags, setUnknownTags] = useState<string[]>([]);
  // Earlier exports of this meeting, latest first
  const [exports, setExports] = useState<AffineExport[]>([]);

  const visibleMeetingIdRef = useRef(meetingId);
  visibleMeetingIdRef.current = meetingId;

  useEffect(() => {
    invoke<AffineConfig>('api_get_affine_config')
      .then(config => setIsConfigured(isAffineConfigured(config)))
      .catch(error => console.error('Failed to load AFFiNE settings:', error));
  }, []);

  useEffect(() => {
    let cancelled = false;
    setExports([]);
    setNeedsConfirmation(false);
    setUnknownTags([]);
    invoke<AffineExport[]>('api_list_affine_exports', { meetingId })
      .then(loaded => { if (!cancelled) setExports(loaded); })
      .catch(error => console.error('Failed to load earlier AFFiNE exports:', error));
    return () => { cancelled = true; };
  }, [meetingId]);

  const send = useCallback(async (newTags: string[]) => {
    setUnknownTags([]);
    setIsSending(true);
    try {
      const markdown = await getMarkdown();
      if (!markdown.trim()) {
        toast.error('No summary content available to send');
        return;
      }
      const sent = await invoke<AffineExport>('api_send_meeting_to_affine', { meetingId, title, markdown, newTags });
      if (visibleMeetingIdRef.current === meetingId) setExports(current => [sent, ...current]);
      toast.success('Added to the AFFiNE table');
    } catch (error) {
      console.error('Failed to send meeting to AFFiNE:', error);
      toast.error('Could not send to AFFiNE', { description: String(error), duration: 10000 });
    } finally {
      setIsSending(false);
    }
  }, [getMarkdown, meetingId, title]);

  // A new tag becomes visible to everyone who uses the table, so ask first
  const checkTagsAndSend = useCallback(async () => {
    setNeedsConfirmation(false);
    setIsSending(true);
    try {
      const unknown = await invoke<string[]>('api_list_unknown_affine_tags', { meetingId });
      if (visibleMeetingIdRef.current !== meetingId) return;
      if (unknown.length > 0) setUnknownTags(unknown);
      else await send([]);
    } catch (error) {
      console.error('Failed to check tags in AFFiNE:', error);
      toast.error('Could not send to AFFiNE', { description: String(error), duration: 10000 });
    } finally {
      setIsSending(false);
    }
  }, [meetingId, send]);

  // Sending again adds a second row, so ask first
  const requestSend = useCallback(async () => {
    try {
      const earlier = await invoke<AffineExport[]>('api_list_affine_exports', { meetingId });
      if (earlier.length > 0) setNeedsConfirmation(true);
      else await checkTagsAndSend();
    } catch (error) {
      console.error('Failed to check earlier AFFiNE exports:', error);
      toast.error('Could not send to AFFiNE', { description: String(error) });
    }
  }, [meetingId, checkTagsAndSend]);

  return {
    isConfigured,
    isSending,
    lastExport: exports[0] ?? null,
    requestSend,
    needsConfirmation,
    confirmSend: checkTagsAndSend,
    cancelSend: () => setNeedsConfirmation(false),
    unknownTags,
    sendWithNewTags: () => send(unknownTags),
    sendWithoutNewTags: () => send([]),
    cancelNewTags: () => setUnknownTags([]),
  };
}

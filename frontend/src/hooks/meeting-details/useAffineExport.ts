import { useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import { AffineConfig, isAffineConfigured } from '@/lib/affine';

interface UseAffineExportProps {
  meetingId: string;
  title: string;
  getMarkdown: () => Promise<string>;
}

export function useAffineExport({ meetingId, title, getMarkdown }: UseAffineExportProps) {
  const [isConfigured, setIsConfigured] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [needsConfirmation, setNeedsConfirmation] = useState(false);

  useEffect(() => {
    invoke<AffineConfig>('api_get_affine_config')
      .then(config => setIsConfigured(isAffineConfigured(config)))
      .catch(error => console.error('Failed to load AFFiNE settings:', error));
  }, []);

  const send = useCallback(async () => {
    setNeedsConfirmation(false);
    setIsSending(true);
    try {
      const markdown = await getMarkdown();
      if (!markdown.trim()) {
        toast.error('No summary content available to send');
        return;
      }
      await invoke('api_send_meeting_to_affine', { meetingId, title, markdown });
      toast.success('Added to the AFFiNE table');
    } catch (error) {
      console.error('Failed to send meeting to AFFiNE:', error);
      toast.error('Could not send to AFFiNE', { description: String(error), duration: 10000 });
    } finally {
      setIsSending(false);
    }
  }, [getMarkdown, meetingId, title]);

  // Sending again adds a second row, so ask first
  const requestSend = useCallback(async () => {
    try {
      const earlier = await invoke<number>('api_count_affine_exports', { meetingId });
      if (earlier > 0) setNeedsConfirmation(true);
      else await send();
    } catch (error) {
      console.error('Failed to check earlier AFFiNE exports:', error);
      toast.error('Could not send to AFFiNE', { description: String(error) });
    }
  }, [meetingId, send]);

  return {
    isConfigured,
    isSending,
    requestSend,
    needsConfirmation,
    confirmSend: send,
    cancelSend: () => setNeedsConfirmation(false),
  };
}

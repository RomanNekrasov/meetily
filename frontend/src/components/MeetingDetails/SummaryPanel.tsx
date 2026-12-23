"use client";

import { MeetingSummary, Summary, Transcript } from '@/types';
import { BlockNoteSummaryView, BlockNoteSummaryViewRef } from '@/components/AISummary/BlockNoteSummaryView';
import { EmptyStateSummary } from '@/components/EmptyStateSummary';
import { ModelConfig } from '@/components/ModelSettingsModal';
import { SummaryGeneratorButtonGroup } from './SummaryGeneratorButtonGroup';
import { SummaryUpdaterButtonGroup } from './SummaryUpdaterButtonGroup';
import { ActionItems } from './ActionItems';
import { ConfirmationModal } from '@/components/ConfirmationModel/confirmation-modal';
import type { useActionItems } from '@/hooks/meeting-details/useActionItems';
import type { useAffineExport } from '@/hooks/meeting-details/useAffineExport';
import type { SummaryVersion } from '@/hooks/meeting-details/useSummaryVersions';
import Analytics from '@/lib/analytics';
import { useEffect, useRef, useState, RefObject } from 'react';
import { toast } from 'sonner';
import { invoke } from '@tauri-apps/api/core';
import { Check, Languages, ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Popover, PopoverTrigger, PopoverContent } from '@/components/ui/popover';
import { LanguagePickerPopover } from '@/components/LanguagePickerPopover';
import { useRecentLanguages } from '@/hooks/useRecentLanguages';
import { labelForCode } from '@/lib/summary-languages';
import {
  readMeetingSummaryLanguage,
  saveMeetingSummaryLanguage,
  SummaryLanguageStorage,
} from '@/lib/summary-language-preferences';
import { hasVisibleSummaryContent } from '@/lib/summary-content';

interface SummaryPanelProps {
  meeting: {
    id: string;
    title: string;
    created_at: string;
  };
  meetingTitle: string;
  isSummaryDirty: boolean;
  summaryRef: RefObject<BlockNoteSummaryViewRef>;
  isSaving: boolean;
  onSaveAll: () => Promise<void>;
  onCopySummary: () => Promise<void>;
  aiSummary: MeetingSummary | null;
  summaryStatus: 'idle' | 'processing' | 'summarizing' | 'regenerating' | 'completed' | 'error';
  transcripts: Transcript[];
  modelConfig: ModelConfig;
  setModelConfig: (config: ModelConfig | ((prev: ModelConfig) => ModelConfig)) => void;
  onSaveModelConfig: (config?: ModelConfig) => Promise<void>;
  onGenerateSummary: (customPrompt: string) => Promise<void>;
  onStopGeneration: () => void;
  customPrompt: string;
  onSaveSummary: (summary: MeetingSummary) => Promise<void>;
  onSummaryChange: (summary: Summary) => void;
  onDirtyChange: (isDirty: boolean) => void;
  summaryError: string | null;
  onRegenerateSummary: () => Promise<void>;
  getSummaryStatusMessage: (status: 'idle' | 'processing' | 'summarizing' | 'regenerating' | 'completed' | 'error') => string;
  availableTemplates: Array<{ id: string, name: string, description: string }>;
  selectedTemplate: string;
  onTemplateSelect: (templateId: string, templateName: string) => void;
  isModelConfigLoading?: boolean;
  onOpenModelSettings?: (openFn: () => void) => void;
  summaryVersions: SummaryVersion[];
  onSelectSummaryVersion: (templateId: string) => Promise<void>;
  actionItems: ReturnType<typeof useActionItems>;
  affineExport: ReturnType<typeof useAffineExport>;
}

export function SummaryPanel({
  meeting,
  meetingTitle,
  isSummaryDirty,
  summaryRef,
  isSaving,
  onSaveAll,
  onCopySummary,
  aiSummary,
  summaryStatus,
  transcripts,
  modelConfig,
  setModelConfig,
  onSaveModelConfig,
  onGenerateSummary,
  onStopGeneration,
  customPrompt,
  onSaveSummary,
  onSummaryChange,
  onDirtyChange,
  summaryError,
  onRegenerateSummary,
  getSummaryStatusMessage,
  availableTemplates,
  selectedTemplate,
  onTemplateSelect,
  isModelConfigLoading = false,
  onOpenModelSettings,
  summaryVersions,
  onSelectSummaryVersion,
  actionItems,
  affineExport,
}: SummaryPanelProps) {
  const [summaryLang, setSummaryLang] = useState<string | null>(null);
  const [summaryLangStorage, setSummaryLangStorage] = useState<SummaryLanguageStorage>('metadata');
  const [langPickerOpen, setLangPickerOpen] = useState(false);
  const languageLoadVersionRef = useRef(0);
  const activeMeetingIdRef = useRef(meeting.id);
  const languageSaveVersionRef = useRef(0);
  const languageSaveLoopRunningRef = useRef(false);
  const latestLanguageSaveRequestRef = useRef<{
    version: number;
    meetingId: string;
    language: string | null;
    rollback: {
      language: string | null;
      storage: SummaryLanguageStorage;
    };
  } | null>(null);
  activeMeetingIdRef.current = meeting.id;
  const { addRecent } = useRecentLanguages();

  const effectiveLangLabel = summaryLang ? labelForCode(summaryLang) : 'Auto';
  const isLocalFallbackLanguage = summaryLangStorage === 'local_fallback';
  const autoSubtitle = isLocalFallbackLanguage
    ? 'Saved on this device for folderless meetings'
    : 'Uses dominant transcript language';

  useEffect(() => {
    let cancelled = false;
    const loadVersion = languageLoadVersionRef.current + 1;
    languageLoadVersionRef.current = loadVersion;

    const loadSummaryLanguage = async () => {
      try {
        const stored = await readMeetingSummaryLanguage(meeting.id);
        if (!cancelled && languageLoadVersionRef.current === loadVersion) {
          setSummaryLang(stored.language);
          setSummaryLangStorage(stored.storage);
        }
      } catch (err) {
        console.error('Failed to load summary language:', err);
        toast.warning('Could not load saved summary language', {
          description: 'Using Auto until meeting metadata can be read.',
        });
        if (!cancelled && languageLoadVersionRef.current === loadVersion) setSummaryLang(null);
      }
    };

    loadSummaryLanguage();

    return () => {
      cancelled = true;
    };
  }, [meeting.id]);

  const persistLatestLanguageSelection = async () => {
    if (languageSaveLoopRunningRef.current) return;
    languageSaveLoopRunningRef.current = true;

    try {
      while (true) {
        const request = latestLanguageSaveRequestRef.current;
        if (!request) return;

        try {
          const saved = await saveMeetingSummaryLanguage(request.meetingId, request.language);
          const latest = latestLanguageSaveRequestRef.current;
          if (
            latest?.version === request.version &&
            activeMeetingIdRef.current === request.meetingId
          ) {
            setSummaryLang(saved.language);
            setSummaryLangStorage(saved.storage);
            if (saved.storage === 'local_fallback') {
              toast.info('Summary language saved on this device', {
                description: 'This meeting has no recording folder, so the preference cannot be written to meeting metadata.',
              });
            }
            if (request.language) {
              addRecent(request.language);
            }
            return;
          }

          if (latest?.version === request.version) return;
        } catch (err) {
          const latest = latestLanguageSaveRequestRef.current;
          if (
            latest?.version === request.version &&
            activeMeetingIdRef.current === request.meetingId
          ) {
            console.error('Failed to persist summary language:', err);
            toast.error('Failed to save summary language');
            setSummaryLang(request.rollback.language);
            setSummaryLangStorage(request.rollback.storage);
            return;
          }

          console.warn('Ignoring failed stale summary language save:', err);
          if (latest?.version === request.version) return;
        }
      }
    } finally {
      languageSaveLoopRunningRef.current = false;
    }
  };

  const handleLangChange = (code: string | null) => {
    const previous = summaryLang;
    const previousStorage = summaryLangStorage;
    const nextStored = code;
    languageLoadVersionRef.current += 1;
    latestLanguageSaveRequestRef.current = {
      version: languageSaveVersionRef.current + 1,
      meetingId: meeting.id,
      language: nextStored,
      rollback: {
        language: previous,
        storage: previousStorage,
      },
    };
    languageSaveVersionRef.current += 1;
    setSummaryLang(nextStored);
    setLangPickerOpen(false);
    void persistLatestLanguageSelection();
  };

  const isSummaryLoading = summaryStatus === 'processing' || summaryStatus === 'summarizing' || summaryStatus === 'regenerating';
  const hasSummary = hasVisibleSummaryContent(aiSummary);

  const activeVersionId = summaryVersions.find(version => version.isActive)?.templateId;
  const versionName = (templateId: string) =>
    availableTemplates.find(template => template.id === templateId)?.name
    ?? (templateId === 'previous' ? 'Previous summary' : templateId);

  const handleExport = async () => {
    try {
      let markdown = await summaryRef.current?.getMarkdown() || '';
      if (!markdown.trim() && isSummaryDirty) {
        toast.error('The current summary is empty or could not be converted to Markdown');
        return;
      }
      if (!markdown.trim() && typeof aiSummary?.markdown === 'string') {
        markdown = aiSummary.markdown;
      }
      if (!markdown.trim() && aiSummary) {
        markdown = Object.entries(aiSummary)
          .filter(([key]) => !['markdown', 'summary_json', '_section_order', 'MeetingName'].includes(key))
          .map(([, section]) => {
            if (section && typeof section === 'object' && 'title' in section && 'blocks' in section && Array.isArray(section.blocks)) {
              return `## ${section.title}\n\n${section.blocks.map((block: { content?: string }) => `- ${block.content ?? ''}`).join('\n')}`;
            }
            return '';
          }).filter(Boolean).join('\n\n');
      }
      if (!markdown.trim()) {
        toast.error('No summary content available to export');
        return;
      }
      const saved = await invoke<boolean>('export_summary_markdown', {
        title: meetingTitle,
        markdown,
      });
      if (saved) toast.success('Summary saved as Markdown');
    } catch (error) {
      console.error('Failed to export summary:', error);
      toast.error('Could not save summary');
    }
  };

  const languageSlot = (
    <Popover open={langPickerOpen} onOpenChange={setLangPickerOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          title={`Summary language: ${effectiveLangLabel}${isLocalFallbackLanguage ? ' (saved on this device)' : ''}`}
          aria-label="Set summary language"
        >
          <Languages size={18} />
          <span className="hidden @[40rem]:inline">{effectiveLangLabel}</span>
          <ChevronDown size={14} className="text-gray-400" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-auto p-0 border-0 shadow-none bg-transparent"
      >
        <LanguagePickerPopover
          value={summaryLang}
          onChange={handleLangChange}
          onClose={() => setLangPickerOpen(false)}
          autoSubtitle={autoSubtitle}
        />
      </PopoverContent>
    </Popover>
  );

  return (
    <div className="flex-1 min-w-0 flex flex-col bg-white overflow-hidden h-full w-full @container">
      {/* Top-level actions — always visible, same pattern as TranscriptPanel */}
      <div className="p-4 border-b border-gray-200">
        <div className="flex items-center justify-center w-full min-w-0 gap-2 flex-wrap">
          <div className="flex-shrink-0 min-w-0">
            <SummaryGeneratorButtonGroup
              modelConfig={modelConfig}
              setModelConfig={setModelConfig}
              onSaveModelConfig={onSaveModelConfig}
              onGenerateSummary={onGenerateSummary}
              onStopGeneration={onStopGeneration}
              customPrompt={customPrompt}
              summaryStatus={summaryStatus}
              availableTemplates={availableTemplates}
              selectedTemplate={selectedTemplate}
              onTemplateSelect={onTemplateSelect}
              hasTranscripts={transcripts.length > 0}
              hasSummary={hasSummary}
              isModelConfigLoading={isModelConfigLoading}
              onOpenModelSettings={onOpenModelSettings}
              languageSlot={transcripts.length > 0 || hasSummary ? languageSlot : undefined}
            />
          </div>

          {hasSummary && !isSummaryLoading && (
            <div className="flex-shrink-0">
              <SummaryUpdaterButtonGroup
                isSaving={isSaving}
                isDirty={isSummaryDirty}
                onSave={onSaveAll}
                onCopy={onCopySummary}
                onExport={handleExport}
                onSendToAffine={affineExport.isConfigured ? affineExport.requestSend : undefined}
                isSendingToAffine={affineExport.isSending}
              />
            </div>
          )}
        </div>
      </div>

      <ConfirmationModal
        isOpen={affineExport.needsConfirmation}
        title="Send again?"
        text="This meeting was already sent to AFFiNE. Sending it again adds a second page and row."
        confirmLabel="Send again"
        onConfirm={() => { void affineExport.confirmSend(); }}
        onCancel={affineExport.cancelSend}
      />

      <Dialog open={affineExport.unknownTags.length > 0} onOpenChange={open => { if (!open) affineExport.cancelNewTags(); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add to AFFiNE?</DialogTitle>
            <DialogDescription>
              The AFFiNE table does not have {affineExport.unknownTags.map(tag => `"${tag}"`).join(', ')} yet.
              If you add it, everyone who uses the table can see it.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={affineExport.cancelNewTags}>Cancel</Button>
            <Button variant="outline" onClick={() => { void affineExport.sendWithoutNewTags(); }}>Send without</Button>
            <Button onClick={() => { void affineExport.sendWithNewTags(); }}>Add and send</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {affineExport.lastExport && (
        <p className="flex flex-wrap items-center gap-x-2 border-b border-gray-200 px-6 py-2 text-sm text-gray-600">
          <Check className="h-4 w-4 text-green-600" aria-hidden />
          Sent to AFFiNE on {new Date(affineExport.lastExport.sentAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
          {affineExport.lastExport.url && (
            <button
              type="button"
              className="text-blue-600 hover:underline"
              onClick={() => {
                invoke('open_external_url', { url: affineExport.lastExport?.url })
                  .catch(error => toast.error('Could not open AFFiNE', { description: String(error) }));
              }}
            >
              Open page
            </button>
          )}
        </p>
      )}

      {summaryVersions.length > 1 && !isSummaryLoading && (
        <div role="group" aria-label="Summaries of this meeting" className="flex flex-wrap gap-2 border-b border-gray-200 px-6 py-2">
          {summaryVersions.map(({ templateId, isActive }) => (
            <button
              key={templateId}
              type="button"
              aria-pressed={isActive}
              onClick={() => { if (!isActive) void onSelectSummaryVersion(templateId); }}
              className={`rounded-full px-3 py-1 text-sm ${isActive
                ? 'bg-blue-50 font-medium text-blue-700'
                : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'}`}
            >
              {versionName(templateId)}
            </button>
          ))}
        </div>
      )}

      {isSummaryLoading ? (
        <div className="flex items-center justify-center flex-1">
          <div className="text-center">
            <div className="inline-block animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-blue-500 mb-4"></div>
            <p className="text-gray-600">Generating AI Summary...</p>
          </div>
        </div>
      ) : !hasSummary ? (
        <EmptyStateSummary
          onGenerate={() => onGenerateSummary(customPrompt)}
          hasModel={modelConfig.provider !== null && modelConfig.model !== null}
          isGenerating={isSummaryLoading}
          error={summaryError}
        />
      ) : (
        <div className="flex-1 overflow-y-auto overflow-x-auto min-h-0">
          {(transcripts.length > 0 || actionItems.actionItems) && (
            <ActionItems
              items={actionItems.actionItems}
              isExtracting={actionItems.isExtracting}
              onExtract={() => { void actionItems.extractActionItems(); }}
              include={actionItems.includeActionItems}
              onIncludeChange={actionItems.setIncludeActionItems}
            />
          )}
          <div className="p-6 w-full">
            <BlockNoteSummaryView
              key={activeVersionId}
              ref={summaryRef}
              summaryData={aiSummary}
              onSave={onSaveSummary}
              onSummaryChange={onSummaryChange}
              onDirtyChange={onDirtyChange}
              status={summaryStatus}
              error={summaryError}
              onRegenerateSummary={() => {
                Analytics.trackButtonClick('regenerate_summary', 'meeting_details');
                onRegenerateSummary();
              }}
              meeting={{
                id: meeting.id,
                title: meetingTitle,
                created_at: meeting.created_at
              }}
            />
          </div>
          {summaryStatus !== 'idle' && (
            <div className={`mt-4 p-4 rounded-lg ${summaryStatus === 'error' ? 'bg-red-100 text-red-700' :
              summaryStatus === 'completed' ? 'bg-green-100 text-green-700' :
                'bg-blue-100 text-blue-700'
              }`}>
              <p className="text-sm font-medium">{getSummaryStatusMessage(summaryStatus)}</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

'use client';

import { useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmationModal } from '@/components/ConfirmationModel/confirmation-modal';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  EditableTemplate,
  SummaryTemplate,
  TemplateSection,
  emptyTemplate,
  moveSection,
  prepareTemplate,
  templateProblem,
  toDraft,
} from '@/lib/summary-templates';

interface TemplateInfo {
  id: string;
  name: string;
}

interface GeneralPrompt {
  id: string;
  content: string;
  defaultContent: string;
}

const NEW_TEMPLATE = 'new';

const GENERAL_PROMPTS: Record<string, { title: string; description: string }> = {
  final_report: {
    title: 'Final summary',
    description: 'Used for every summary, together with the sections of the selected template. Cloud models get the language of the meeting instead of the English rule.',
  },
  chunk: {
    title: 'Part of a long meeting',
    description: 'Only for local models: long transcripts are first summarized part by part.',
  },
  combine: {
    title: 'Combining the parts',
    description: 'Only for local models: merges those partial summaries into one text.',
  },
};

function showError(title: string, error: unknown) {
  console.error(title, error);
  toast.error(title, { description: error instanceof Error ? error.message : String(error) });
}

export function SummaryPromptSettings() {
  return (
    <div className="flex flex-col gap-4">
      <TemplateEditor />
      <GeneralPrompts />
    </div>
  );
}

function TemplateEditor() {
  const [templates, setTemplates] = useState<TemplateInfo[]>([]);
  const [selectedId, setSelectedId] = useState('standard_meeting');
  const [saved, setSaved] = useState<EditableTemplate | null>(null);
  // Unsaved edits per template, so switching between templates loses nothing
  const [drafts, setDrafts] = useState<Record<string, SummaryTemplate>>({});
  const [isSaving, setIsSaving] = useState(false);
  const [confirmingRemoval, setConfirmingRemoval] = useState(false);

  const loadTemplates = useCallback(async () => {
    try {
      setTemplates(await invoke<TemplateInfo[]>('api_list_templates'));
    } catch (error) {
      showError('Failed to load templates', error);
    }
  }, []);

  const loadTemplate = useCallback(async (templateId: string) => {
    try {
      const template = await invoke<EditableTemplate>('api_get_template', { templateId });
      setSaved(template);
    } catch (error) {
      showError('Failed to load template', error);
    }
  }, []);

  useEffect(() => { void loadTemplates(); }, [loadTemplates]);

  useEffect(() => {
    if (selectedId !== NEW_TEMPLATE) void loadTemplate(selectedId);
  }, [selectedId, loadTemplate]);

  const isNew = selectedId === NEW_TEMPLATE;
  // Ignore a template that is still loaded from the previous selection
  const current = !isNew && saved?.id === selectedId ? saved : null;
  const draft = drafts[selectedId] ?? (isNew ? emptyTemplate() : current && toDraft(current.template));
  const isDirty = isNew || selectedId in drafts;
  const problem = draft && templateProblem(draft);

  const setDraft = (template: SummaryTemplate) =>
    setDrafts(all => ({ ...all, [selectedId]: template }));

  const discardDraft = (id: string) =>
    setDrafts(({ [id]: _discarded, ...rest }) => rest);

  const updateSection = (index: number, change: Partial<TemplateSection>) => {
    if (!draft) return;
    setDraft({
      ...draft,
      sections: draft.sections.map((section, i) => i === index ? { ...section, ...change } : section),
    });
  };

  const save = async () => {
    if (!draft || problem) return;
    setIsSaving(true);
    try {
      const id = await invoke<string>('api_save_template', {
        templateId: isNew ? null : selectedId,
        template: prepareTemplate(draft),
      });
      await Promise.all([loadTemplates(), loadTemplate(id)]);
      discardDraft(selectedId);
      setSelectedId(id);
      toast.success('Template saved');
    } catch (error) {
      showError('Failed to save template', error);
    } finally {
      setIsSaving(false);
    }
  };

  const remove = async () => {
    setConfirmingRemoval(false);
    if (!current) return;
    try {
      await invoke('api_delete_template', { templateId: current.id });
      discardDraft(current.id);
      if (current.hasDefault) {
        await loadTemplate(current.id);
      } else {
        setSelectedId('standard_meeting');
      }
      await loadTemplates();
      toast.success(current.hasDefault ? 'Default template restored' : 'Template deleted');
    } catch (error) {
      showError(current.hasDefault ? 'Failed to restore template' : 'Failed to delete template', error);
    }
  };

  const options = isNew || NEW_TEMPLATE in drafts
    ? [...templates, { id: NEW_TEMPLATE, name: 'New template' }]
    : templates;

  return (
    <div className="bg-white rounded-lg border border-gray-200 p-6 shadow-sm">
      <h3 className="text-lg font-semibold text-gray-900 mb-2">Summary templates</h3>
      <p className="text-sm text-gray-600 mb-4">
        A template decides which sections a summary has and what the AI writes in each one.
        Changes apply the next time you generate a summary.
      </p>

      <div className="flex flex-wrap items-center gap-2 mb-6">
        <select
          aria-label="Template"
          value={selectedId}
          onChange={(event) => setSelectedId(event.target.value)}
          className="h-9 min-w-[16rem] rounded-md border border-gray-300 bg-white px-3 text-sm focus:outline-none focus:ring-1 focus:ring-blue-500"
        >
          {options.map(({ id, name }) => (
            <option key={id} value={id}>{name}{id in drafts ? ' (unsaved)' : ''}</option>
          ))}
        </select>
        <Button variant="outline" onClick={() => setSelectedId(NEW_TEMPLATE)} disabled={isNew}>
          <Plus /> New template
        </Button>
      </div>

      {draft && (
        <div className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <label className="block text-sm font-medium text-gray-700">
              Name
              <Input
                className="mt-1"
                value={draft.name}
                onChange={(event) => setDraft({ ...draft, name: event.target.value })}
              />
            </label>
            <label className="block text-sm font-medium text-gray-700">
              Description
              <Input
                className="mt-1"
                value={draft.description}
                onChange={(event) => setDraft({ ...draft, description: event.target.value })}
              />
            </label>
          </div>

          {draft.sections.map((section, index) => (
            <fieldset key={index} className="rounded-md border border-gray-200 p-4 space-y-3">
              <div className="flex items-end gap-2">
                <label className="block flex-1 text-sm font-medium text-gray-700">
                  Section title
                  <Input
                    className="mt-1"
                    value={section.title}
                    onChange={(event) => updateSection(index, { title: event.target.value })}
                  />
                </label>
                <Button
                  variant="ghost" size="icon" aria-label="Move section up" disabled={index === 0}
                  onClick={() => setDraft(moveSection(draft, index, -1))}
                >
                  <ArrowUp />
                </Button>
                <Button
                  variant="ghost" size="icon" aria-label="Move section down"
                  disabled={index === draft.sections.length - 1}
                  onClick={() => setDraft(moveSection(draft, index, 1))}
                >
                  <ArrowDown />
                </Button>
                <Button
                  variant="ghost" size="icon" aria-label="Delete section" disabled={draft.sections.length === 1}
                  onClick={() => setDraft({ ...draft, sections: draft.sections.filter((_, i) => i !== index) })}
                >
                  <Trash2 />
                </Button>
              </div>
              <label className="block text-sm font-medium text-gray-700">
                Prompt
                <Textarea
                  className="mt-1 min-h-[80px]"
                  value={section.instruction}
                  onChange={(event) => updateSection(index, { instruction: event.target.value })}
                />
              </label>
              <label className="block text-sm font-medium text-gray-700">
                Item format (optional, for example a Markdown table header)
                <Textarea
                  className="mt-1 font-mono"
                  value={section.item_format ?? ''}
                  onChange={(event) => updateSection(index, { item_format: event.target.value })}
                />
              </label>
            </fieldset>
          ))}

          <Button
            variant="outline"
            onClick={() => setDraft({ ...draft, sections: [...draft.sections, ...emptyTemplate().sections] })}
          >
            <Plus /> Add section
          </Button>

          <div className="flex flex-wrap items-center gap-2 border-t border-gray-200 pt-4">
            <Button onClick={() => void save()} disabled={!isDirty || !!problem || isSaving}>
              Save template
            </Button>
            {isDirty && (
              <Button
                variant="outline"
                disabled={isSaving}
                onClick={() => {
                  discardDraft(selectedId);
                  if (isNew) setSelectedId('standard_meeting');
                }}
              >
                Discard changes
              </Button>
            )}
            {current?.isCustomized && (
              <Button variant="outline" disabled={isSaving} onClick={() => setConfirmingRemoval(true)}>
                {current.hasDefault ? 'Restore default' : 'Delete template'}
              </Button>
            )}
            {isDirty && problem && <p className="text-sm text-gray-600">{problem}</p>}
          </div>
        </div>
      )}

      <ConfirmationModal
        isOpen={confirmingRemoval}
        title={current?.hasDefault ? 'Restore default' : undefined}
        confirmLabel={current?.hasDefault ? 'Restore' : undefined}
        text={current?.hasDefault
          ? 'Restore the default version of this template? Your changes to it will be lost.'
          : 'Delete this template? This action cannot be undone.'}
        onConfirm={() => void remove()}
        onCancel={() => setConfirmingRemoval(false)}
      />
    </div>
  );
}

function GeneralPrompts() {
  const [prompts, setPrompts] = useState<GeneralPrompt[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  useEffect(() => {
    invoke<GeneralPrompt[]>('api_get_summary_prompts')
      .then(setPrompts)
      .catch(error => showError('Failed to load prompts', error));
  }, []);

  const save = async (promptId: string, content: string) => {
    try {
      const updated = await invoke<GeneralPrompt>('api_save_summary_prompt', { promptId, content });
      setPrompts(all => all.map(prompt => prompt.id === promptId ? updated : prompt));
      setDrafts(({ [promptId]: _saved, ...rest }) => rest);
      toast.success('Prompt saved');
    } catch (error) {
      showError('Failed to save prompt', error);
    }
  };

  return (
    <div className="bg-white rounded-lg border border-gray-200 p-6 shadow-sm">
      <h3 className="text-lg font-semibold text-gray-900 mb-2">General prompts</h3>
      <p className="text-sm text-gray-600 mb-6">
        These apply to all templates. Meetily always writes a summary in English first and then
        translates it to your summary language, so it adds the English rule back if you remove it.
      </p>

      <div className="space-y-6">
        {prompts.map(prompt => {
          const content = drafts[prompt.id] ?? prompt.content;
          const isChanged = content !== prompt.content;
          const { title, description } = GENERAL_PROMPTS[prompt.id] ?? { title: prompt.id, description: '' };
          return (
            <div key={prompt.id}>
              <label htmlFor={`prompt-${prompt.id}`} className="block text-sm font-medium text-gray-900">
                {title}
              </label>
              <p className="text-sm text-gray-600 mb-2">{description}</p>
              <Textarea
                id={`prompt-${prompt.id}`}
                rows={prompt.id === 'final_report' ? 14 : 6}
                value={content}
                onChange={(event) => setDrafts(all => ({ ...all, [prompt.id]: event.target.value }))}
              />
              <div className="mt-2 flex gap-2">
                <Button
                  onClick={() => void save(prompt.id, content)}
                  disabled={!isChanged || !content.trim()}
                >
                  Save prompt
                </Button>
                {content !== prompt.defaultContent && (
                  // Only fills the editor; nothing is lost until the user saves
                  <Button
                    variant="outline"
                    onClick={() => setDrafts(all => ({ ...all, [prompt.id]: prompt.defaultContent }))}
                  >
                    Use default text
                  </Button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

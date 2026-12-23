"use client";

import { useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Plus, Tag, X } from 'lucide-react';
import { toast } from 'sonner';
import { useSidebar } from '@/components/Sidebar/SidebarProvider';
import { listTags } from '@/lib/meeting-tags';

export function MeetingTags({ meetingId }: { meetingId: string }) {
  const { meetingTags, setTagsForMeeting } = useSidebar();
  const [isAdding, setIsAdding] = useState(false);
  const [draft, setDraft] = useState('');
  const savingRef = useRef(false);

  const tags = meetingTags[meetingId] ?? [];

  // Tags from other meetings that match what is being typed
  const suggestions = useMemo(() => {
    const query = draft.trim().toLowerCase();
    return listTags(Object.values(meetingTags))
      .map(tag => tag.name)
      .filter(name => !(meetingTags[meetingId] ?? []).includes(name) && name.toLowerCase().includes(query))
      .slice(0, 8);
  }, [meetingTags, meetingId, draft]);

  const update = async (command: 'api_add_meeting_tag' | 'api_remove_meeting_tag', tag: string) => {
    if (savingRef.current) return false;
    savingRef.current = true;
    try {
      setTagsForMeeting(meetingId, await invoke<string[]>(command, { meetingId, tag }));
      return true;
    } catch (error) {
      console.error('Failed to update tags:', error);
      toast.error('Failed to update tags', {
        description: error instanceof Error ? error.message : String(error),
      });
      return false;
    } finally {
      savingRef.current = false;
    }
  };

  const addTag = async (tag: string) => {
    if (tag.trim() && await update('api_add_meeting_tag', tag)) setDraft('');
  };

  const stopAdding = () => {
    setIsAdding(false);
    setDraft('');
  };

  return (
    <div className="flex flex-shrink-0 flex-wrap items-center gap-2 border-b border-gray-200 bg-white px-4 py-2">
      <Tag className="h-4 w-4 text-gray-500" aria-hidden />
      {tags.map(tag => (
        <span
          key={tag}
          className="flex max-w-[16rem] items-center gap-1 rounded-full bg-blue-50 py-0.5 pl-2.5 pr-1 text-sm text-blue-700"
        >
          <span className="truncate">{tag}</span>
          <button
            type="button"
            onClick={() => void update('api_remove_meeting_tag', tag)}
            aria-label={`Remove tag ${tag}`}
            className="rounded-full p-0.5 hover:bg-blue-100"
          >
            <X className="h-3 w-3" />
          </button>
        </span>
      ))}

      {isAdding ? (
        <div
          className="relative"
          onBlur={(event) => {
            // Keep a typed tag when the user clicks elsewhere
            if (event.currentTarget.contains(event.relatedTarget)) return;
            void addTag(draft);
            stopAdding();
          }}
        >
          <input
            autoFocus
            value={draft}
            maxLength={50}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === 'Enter' || event.key === ',') {
                event.preventDefault();
                void addTag(draft);
              } else if (event.key === 'Escape') {
                stopAdding();
              }
            }}
            aria-label="New tag"
            placeholder="Type a tag, press Enter"
            className="w-52 rounded-full border border-gray-300 px-3 py-0.5 text-sm focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
          {suggestions.length > 0 && (
            <ul className="absolute left-0 top-full z-20 mt-1 w-52 rounded-md border border-gray-200 bg-white py-1 shadow-md">
              {suggestions.map(suggestion => (
                <li key={suggestion}>
                  <button
                    type="button"
                    // Keep focus in the input: WebKit does not focus buttons on click
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => void addTag(suggestion)}
                    className="w-full truncate px-3 py-1 text-left text-sm hover:bg-gray-100 focus:bg-gray-100 focus:outline-none"
                  >
                    {suggestion}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setIsAdding(true)}
          className="flex items-center gap-1 rounded-full border border-dashed border-gray-300 px-2.5 py-0.5 text-sm text-gray-600 hover:border-gray-400 hover:text-gray-900"
        >
          <Plus className="h-3 w-3" />
          Add tag
        </button>
      )}
    </div>
  );
}

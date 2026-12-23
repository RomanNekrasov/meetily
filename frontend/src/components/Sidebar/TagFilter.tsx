import { X } from 'lucide-react';
import type { TagCount } from '@/lib/meeting-tags';

interface TagFilterProps {
  tags: TagCount[];
  selected: string[];
  onToggle: (tag: string) => void;
  onClear: () => void;
}

export function TagFilter({ tags, selected, onToggle, onClear }: TagFilterProps) {
  return (
    <div
      role="group"
      aria-label="Filter meetings by tag"
      className="mx-3 mb-2 flex max-h-28 flex-shrink-0 flex-wrap gap-1 overflow-y-auto px-3 py-1 custom-scrollbar"
    >
      {tags.map(({ name, count }) => {
        const isSelected = selected.includes(name);
        return (
          <button
            key={name}
            type="button"
            aria-pressed={isSelected}
            onClick={() => onToggle(name)}
            className={`flex max-w-full items-center gap-1 rounded-full px-2 py-0.5 text-xs transition-colors ${isSelected
              ? 'bg-blue-600 text-white hover:bg-blue-700'
              : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
          >
            <span className="truncate">{name}</span>
            <span className={isSelected ? 'text-blue-100' : 'text-gray-500'}>{count}</span>
          </button>
        );
      })}
      {selected.length > 0 && (
        <button
          type="button"
          onClick={onClear}
          className="flex items-center gap-0.5 rounded-full px-2 py-0.5 text-xs text-gray-500 hover:text-gray-900"
        >
          <X className="h-3 w-3" />
          Clear
        </button>
      )}
    </div>
  );
}

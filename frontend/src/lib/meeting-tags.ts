export interface TagCount {
  name: string;
  count: number;
}

/** Every tag in use with the number of meetings that carry it, in alphabetical order. */
export function listTags(tagsPerMeeting: string[][]): TagCount[] {
  const counts = new Map<string, number>();
  for (const tags of tagsPerMeeting) {
    for (const tag of tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  return Array.from(counts, ([name, count]) => ({ name, count }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** A meeting matches when it carries every selected tag. */
export function matchesTags(tags: string[] | undefined, selected: string[]): boolean {
  return selected.every(tag => tags?.includes(tag));
}

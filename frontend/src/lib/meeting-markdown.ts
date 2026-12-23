export interface ActionItem {
  task: string;
  owner: string | null;
  deadline: string | null;
}

/** One checkbox line per task, which kanban boards and note apps turn into separate cards. */
export function actionItemsToMarkdown(items: ActionItem[]): string {
  return items
    .map(({ task, owner, deadline }) => {
      const details = [owner, deadline].filter(Boolean).join(', ');
      return `- [ ] ${task.replace(/\s+/g, ' ')}${details ? ` (${details})` : ''}`;
    })
    .join('\n');
}

export function withActionItems(summaryMarkdown: string, items: ActionItem[], heading = 'Action items'): string {
  const summary = summaryMarkdown.trim();
  return items.length > 0
    ? `${summary}\n\n## ${heading}\n\n${actionItemsToMarkdown(items)}`
    : summary;
}

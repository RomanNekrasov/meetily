/** Mirrors `Template` in src-tauri/src/summary/templates/types.rs */
export interface TemplateSection {
  title: string;
  instruction: string;
  format: string;
  item_format?: string | null;
  example_item_format?: string | null;
}

export interface SummaryTemplate {
  name: string;
  description: string;
  sections: TemplateSection[];
}

export interface EditableTemplate {
  id: string;
  template: SummaryTemplate;
  isCustomized: boolean;
  hasDefault: boolean;
}

export function emptyTemplate(): SummaryTemplate {
  return {
    name: '',
    description: '',
    sections: [{ title: '', instruction: '', format: 'paragraph', item_format: '' }],
  };
}

/** The prompt treats both format fields the same, so the editor only shows one. */
export function toDraft(template: SummaryTemplate): SummaryTemplate {
  return {
    ...template,
    sections: template.sections.map(({ example_item_format, ...section }) => ({
      ...section,
      item_format: section.item_format ?? example_item_format ?? '',
    })),
  };
}

/** What still has to be filled in before the template can be saved, or null. */
export function templateProblem(template: SummaryTemplate): string | null {
  if (!template.name.trim()) return 'Give the template a name.';
  if (template.sections.some(({ title, instruction }) => !title.trim() || !instruction.trim())) {
    return 'Give every section a title and a prompt.';
  }
  return null;
}

/** Trims all text and fills in what the backend requires. */
export function prepareTemplate(template: SummaryTemplate): SummaryTemplate {
  const name = template.name.trim();
  return {
    name,
    description: template.description.trim() || name,
    sections: template.sections.map(section => ({
      title: section.title.trim(),
      instruction: section.instruction.trim(),
      format: section.format,
      item_format: section.item_format?.trim() || null,
    })),
  };
}

export function moveSection(template: SummaryTemplate, index: number, offset: -1 | 1): SummaryTemplate {
  const sections = [...template.sections];
  const target = index + offset;
  if (target < 0 || target >= sections.length) return template;
  [sections[index], sections[target]] = [sections[target], sections[index]];
  return { ...template, sections };
}

export interface AffineConfig {
  command: string;
  args: string[];
  baseUrl: string;
  docId: string;
  databaseBlockId: string;
  typeColumn: string;
  typeValue: string;
  dateColumn: string;
  createdColumn: string;
  editedColumn: string;
  tagsColumn: string;
  sharedNote: string;
}

export interface AffineExport {
  url: string | null;
  sentAt: string;
}

export function isAffineConfigured(config: AffineConfig): boolean {
  return [config.command, config.docId, config.databaseBlockId].every(value => value.trim() !== '');
}

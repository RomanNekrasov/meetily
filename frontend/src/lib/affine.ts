export interface AffineConfig {
  command: string;
  args: string[];
  docId: string;
  databaseBlockId: string;
  typeColumn: string;
  typeValue: string;
  dateColumn: string;
  tagsColumn: string;
}

export function isAffineConfigured(config: AffineConfig): boolean {
  return [config.command, config.docId, config.databaseBlockId].every(value => value.trim() !== '');
}

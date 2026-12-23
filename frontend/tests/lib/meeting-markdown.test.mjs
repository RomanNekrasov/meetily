import assert from 'node:assert/strict';
import test from 'node:test';
import { actionItemsToMarkdown, withActionItems } from '../../src/lib/meeting-markdown.ts';

const items = [
  { task: 'Mail\nsturen', owner: 'Sam', deadline: 'vrijdag' },
  { task: 'Verslag delen', owner: null, deadline: 'morgen' },
  { task: 'Ruimte boeken', owner: null, deadline: null },
];

test('actionItemsToMarkdown writes one checkbox line per task', () => {
  assert.equal(
    actionItemsToMarkdown(items),
    '- [ ] Mail sturen (Sam, vrijdag)\n- [ ] Verslag delen (morgen)\n- [ ] Ruimte boeken',
  );
});

test('withActionItems only adds the section when there are items', () => {
  assert.equal(withActionItems('Tekst\n', []), 'Tekst');
  assert.equal(withActionItems('Tekst', [items[2]]), 'Tekst\n\n## Action items\n\n- [ ] Ruimte boeken');
});

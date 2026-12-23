import assert from 'node:assert/strict';
import test from 'node:test';
import {
  emptyTemplate, moveSection, prepareTemplate, templateProblem, toDraft,
} from '../../src/lib/summary-templates.ts';

const section = (title, extra = {}) => ({ title, instruction: `Write ${title}`, format: 'list', ...extra });

test('toDraft shows the example format when there is no item format', () => {
  const draft = toDraft({
    name: 'A', description: 'B',
    sections: [section('One', { example_item_format: '| x |' }), section('Two', { item_format: '| y |', example_item_format: '| z |' })],
  });
  assert.deepEqual(draft.sections.map(s => s.item_format), ['| x |', '| y |']);
  assert.ok(draft.sections.every(s => !('example_item_format' in s)));
});

test('templateProblem requires a name and complete sections', () => {
  assert.match(templateProblem(emptyTemplate()), /name/);
  assert.match(templateProblem({ ...emptyTemplate(), name: 'A' }), /section/);
  assert.equal(templateProblem({ name: 'A', description: '', sections: [section('One')] }), null);
});

test('prepareTemplate trims text and fills in a missing description', () => {
  assert.deepEqual(prepareTemplate({ name: ' A ', description: ' ', sections: [section(' One ', { item_format: ' ' })] }), {
    name: 'A',
    description: 'A',
    sections: [{ title: 'One', instruction: 'Write  One', format: 'list', item_format: null }],
  });
});

test('moveSection swaps neighbours and ignores moves past the ends', () => {
  const template = { name: 'A', description: 'B', sections: [section('One'), section('Two')] };
  assert.deepEqual(moveSection(template, 0, 1).sections.map(s => s.title), ['Two', 'One']);
  assert.equal(moveSection(template, 0, -1), template);
});

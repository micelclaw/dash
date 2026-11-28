import assert from 'node:assert/strict';
import test from 'node:test';
import { computeChatFileMatches } from './chat-file-reader.ts';

test('file search matches each line once with native case folding and newline rules', () => {
  const content = 'Águila / águila\r\nsin resultado\rÁGUILA\notra: águila';
  const matches = computeChatFileMatches(content, 'ÁgUiLa');
  assert.deepEqual(matches.map(({ line, start, end }) => [line, content.slice(start, end)]), [
    [1, 'Águila / águila'], [3, 'ÁGUILA'], [4, 'otra: águila'],
  ]);
  assert.deepEqual(computeChatFileMatches(content, ''), []);
  assert.deepEqual(computeChatFileMatches('p.a\nxpa\np.a', 'p.a').map(match => match.line), [1, 3]);
});

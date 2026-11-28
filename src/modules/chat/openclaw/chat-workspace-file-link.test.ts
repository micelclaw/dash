import assert from 'node:assert/strict';
import test from 'node:test';
import { parseScannedWorkspaceFileLink, parseWorkspaceFileLink, scanWorkspaceFileLinks } from './chat-workspace-file-link.ts';
import { workspaceMarkdownHref, workspaceMarkdownTarget } from './chat-workspace-file-link-markdown.ts';

test('authored workspace links preserve document context and native line destinations', () => {
  assert.deepEqual(parseWorkspaceFileLink('../revisi%C3%B3n/a%20b.md:24-27', 'temas/índice.md'), { path: 'revisión/a b.md', line: 24 });
  assert.deepEqual(parseWorkspaceFileLink('./Makefile', 'temas/índice.md'), { path: 'temas/Makefile' });
  assert.deepEqual(parseWorkspaceFileLink('README.md:12'), { path: 'README.md', line: 12 });
  assert.equal(parseWorkspaceFileLink('docs/estado.md#parte'), undefined);
  assert.deepEqual(parseWorkspaceFileLink('docs/estado.md#parte', 'inicio.md'), { path: 'docs/estado.md' });
  assert.deepEqual(parseWorkspaceFileLink('datos/a%23b.txt', 'temas/índice.md'), { path: 'temas/datos/a#b.txt' });
});

test('native inline and prose grammar preserves line coordinates, boundaries and workspace scope', () => {
  assert.deepEqual(parseScannedWorkspaceFileLink('e\u0301.md'), { path: 'e\u0301.md' });
  assert.deepEqual(parseScannedWorkspaceFileLink('./docs/estado.md:26-35'), { path: 'docs/estado.md', line: 26 });
  assert.deepEqual(parseScannedWorkspaceFileLink('docs/a#b.txt'), { path: 'docs/a#b.txt' });
  for (const ref of ['f.b()', 'n.xyz', '2026.9.2', '1.1/1.2', 'logs/app.log.1', '~/n.md', '/home/a/x.ts',
    'C:\\doc\\a.md:9', '../y.ts', 'münich.de/guide.md', 'example.xn--p1ai/guide.md']) {
    assert.equal(parseScannedWorkspaceFileLink(ref), undefined, ref);
  }
  const source = 'see (./src/lib/foo.ts:42) and bar.ts:7:3. logs/app.log.1 or bare.md.';
  assert.deepEqual([...scanWorkspaceFileLinks(source)].map(({ reference, target, start, end }) =>
    [source.slice(start, end), reference, target]), [
    ['./src/lib/foo.ts:42', './src/lib/foo.ts:42', { path: 'src/lib/foo.ts', line: 42 }],
    ['bar.ts:7:3', 'bar.ts:7:3', { path: 'bar.ts', line: 7 }],
  ]);
  assert.deepEqual([...scanWorkspaceFileLinks('https://example.org/x.ts /tmp/secret.md ../a.md www.org/a.md C:\\doc\\a.md')], []);
});

test('canonical Markdown references are inert until a normalized file target is validated', () => {
  const target = workspaceMarkdownHref('../data/mi%20%2520%23archivo.md:4#heading', 'manual/índice.md');
  assert.deepEqual(workspaceMarkdownTarget(target), { path: 'data/mi %20#archivo.md', line: 4 });
  assert.deepEqual(workspaceMarkdownTarget(workspaceMarkdownHref('./README', 'manual/índice.md')), { path: 'manual/README' });
  for (const reference of ['%2E%2E%2Fout.md', 'ok.md:0', 'ok.md:30:4', '%FF', 'C%3A%2Fhost.md', '%2Fhome%2Fa.md']) {
    assert.equal(workspaceMarkdownTarget(`#claw-workspace-file:${reference}`), undefined, reference);
  }
});

test('document links never resolve outside the selected workspace or change transport', () => {
  for (const href of ['../../aside.md', '../%2e%2e/aside.md', '/host/a.md', '//host/a.md',
    'file:///workspace/a.md', 'https://example.invalid/a.md', '~/a.md', 'C:%5Ca.md',
    'a.md?ref=two', 'a.md:0', 'a%00b.md', '#section', '.']) {
    assert.equal(parseWorkspaceFileLink(href, 'temas/índice.md'), undefined, href);
  }
  assert.equal(parseWorkspaceFileLink('example.invalid/nota.md'), undefined);
  assert.equal(parseWorkspaceFileLink('no-file-extension'), undefined);
});

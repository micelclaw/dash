/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · workspace source editor ownership adapted to Dash CodeMirror.
 */
import { useEffect, useMemo, useState } from 'react';
import CodeMirror from '@uiw/react-codemirror';
import { StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view';
import { getLangExtension } from '@/modules/studio/components/CodeView';
import { clawEditorTheme, clawHighlightStyle } from '@/modules/micelhub/editor-theme';

const highlightFindLine = StateEffect.define<number | undefined>();
const findLineDecoration = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(highlights, transaction) {
    const effect = transaction.effects.find(effect => effect.is(highlightFindLine));
    if (!effect?.is(highlightFindLine)) return highlights.map(transaction.changes);
    return effect.value === undefined ? Decoration.none
      : Decoration.set([Decoration.line({ class: 'chat-workspace-file__find-line' }).range(effect.value)]);
  },
  provide: field => EditorView.decorations.from(field),
});

export default function ChatWorkspaceSourceEditor({ path, content, wrap, disabled, findLine, onChange }: {
  path: string; content: string; wrap: boolean; disabled: boolean; findLine?: number; onChange?: (content: string) => void;
}) {
  const [editor, setEditor] = useState<EditorView>();
  const extensions = useMemo(() => [clawEditorTheme, clawHighlightStyle, ...getLangExtension(path),
    ...(wrap ? [EditorView.lineWrapping] : []), findLineDecoration,
    EditorView.contentAttributes.of({ 'aria-label': 'Contenido del archivo' })], [path, wrap]);
  useEffect(() => {
    if (!editor?.dom.isConnected) return;
    const line = findLine !== undefined && findLine >= 1 && findLine <= editor.state.doc.lines
      ? editor.state.doc.line(findLine) : undefined;
    editor.dispatch({ effects: line
      ? [highlightFindLine.of(line.from), EditorView.scrollIntoView(line.from, { y: 'nearest' })]
      : highlightFindLine.of(undefined) });
  }, [content, editor, findLine]);
  return <CodeMirror value={content} height="100%" theme="none" extensions={extensions} editable={!disabled} readOnly={disabled}
    basicSetup={{ history: !disabled || Boolean(onChange), lineNumbers: true, foldGutter: true,
      allowMultipleSelections: false }} onCreateEditor={setEditor} onChange={onChange} />;
}

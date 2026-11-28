/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · components/session-diff-tree.tsx, Git-scope tree projection.
 */

export type SessionDiffFile = { path: string; oldPath?: string; status: string; additions: number; deletions: number;
  patch?: string; binary?: boolean; truncated?: boolean };
export const reviewFileStatus: Readonly<Record<string, string>> = {
  added: 'Añadido', modified: 'Modificado', deleted: 'Eliminado', renamed: 'Renombrado', untracked: 'Sin seguimiento',
};

export type ReviewNode = { key: string; name: string; path: string } & (
  | { kind: "file"; file: SessionDiffFile; children: [] }
  | { kind: "directory"; file?: never; children: ReviewNode[] }
);
type ReviewDirectory = Extract<ReviewNode, { kind: "directory" }>;

/** Projection of the current Git scope only; never loads or owns the Files catalog. */
export function reviewTree(files: readonly SessionDiffFile[], query: string): ReviewNode[] {
  const root: ReviewDirectory = {
    kind: "directory",
    key: "directory:",
    name: "",
    path: "",
    children: [],
  };
  const filter = query.trim().toLocaleLowerCase();
  for (const file of files) {
    if (filter && !file.path.toLocaleLowerCase().includes(filter)) {
      continue;
    }
    const parts = file.path.replace(/\/$/, "").split("/");
    let parent = root;
    for (let index = 0; index < parts.length - 1; index++) {
      const name = parts[index]!;
      const path = parts.slice(0, index + 1).join("/");
      const key = `directory:${path}`;
      let node = parent.children.find(
        (entry): entry is ReviewDirectory => entry.kind === "directory" && entry.key === key,
      );
      if (!node) {
        node = { kind: "directory", key, name, path, children: [] };
        parent.children.push(node);
      }
      parent = node;
    }
    // Git can replace a file with a directory (or the reverse) in one diff.
    // Keep the changed file and the directory at that path as distinct siblings.
    parent.children.push({
      kind: "file",
      key: `file:${file.path}`,
      name: parts.at(-1)!,
      path: file.path,
      file,
      children: [],
    });
  }
  function compact(nodes: ReviewNode[]): ReviewNode[] {
    return nodes
      .map((initialNode) => {
        let node = initialNode;
        while (
          node.kind === "directory" &&
          node.children.length === 1 &&
          node.children[0]!.kind === "directory"
        ) {
          const child = node.children[0]!;
          node = { ...child, name: `${node.name}/${child.name}` };
        }
        return node.kind === "directory" ? { ...node, children: compact(node.children) } : node;
      })
      .toSorted(
        (a, b) =>
          Number(a.kind === "file") - Number(b.kind === "file") || a.name.localeCompare(b.name),
      );
  }
  return compact(root.children);
}

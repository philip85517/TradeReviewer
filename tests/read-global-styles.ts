import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import postcss from "postcss";

const localImport = /^("|')(\.\.?\/[^"']+)\1$/;

/** Read the real global stylesheet with relative local imports expanded in place. */
export function readGlobalStyles(
  entry = resolve(process.cwd(), "app/globals.css"),
): string {
  const absoluteEntry = resolve(entry);
  const root = postcss.parse(readFileSync(absoluteEntry, "utf8"), {
    from: absoluteEntry,
  });
  for (const node of [...(root.nodes ?? [])]) {
    if (node.type !== "atrule" || node.name !== "import") continue;
    const match = node.params.trim().match(localImport);
    if (!match) continue;
    const importedFile = resolve(dirname(absoluteEntry), match[2]);
    const importedRoot = postcss.parse(readFileSync(importedFile, "utf8"), {
      from: importedFile,
    });
    node.replaceWith(...(importedRoot.nodes ?? []));
  }
  return root.toString();
}

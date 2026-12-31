/** The README.md `octonote sync` keeps in a synced folder, for the people and agents working in it. */

/** First line of our README: a README without it is the user's own and is left alone. */
export const SYNC_README_MARK = "<!-- octonote sync: this file is rewritten by the CLI; edits are lost -->";

export const SYNC_README = `${SYNC_README_MARK}
# Octonote project (synced folder)

This folder is a two-way copy of an Octonote project, kept in step by
\`octonote sync\` (run \`octonote sync <project> <this folder>\`, or add
\`--watch\` to keep it running). Edit the files with any editor or agent; the
next sync saves your edits online and brings in what changed there.

## Layout
- Each folder of the project is a directory.
- \`<title>.md\` is a **note**, as markdown. Its front matter (\`octonote:\` id,
  \`revision:\`) says which note it is — keep it.
- \`<title>.canvas.json\` is a **canvas**: the octodraw document as stored,
  \`{ "version": 1, "items": [...] }\`. Edit it as JSON (\`octonote canvas
  syntax\` describes diagram code, which \`octonote canvas redraw\` draws).
- \`<title>.deck.json\` is a **deck** (slides): its document as stored.
- A directory with a \`.stack\` file is a **stack**: \`note.md\` and
  \`canvas.canvas.json\` side by side.
- \`.octonote/state.json\` remembers which file is which item. Don't edit it;
  it belongs to this computer and is never committed (a fresh copy of the
  folder is matched to its items again by the ids in the files).
- Symbolic links are never followed or synced.

## What a sync does
- Changed online, not here: the file is updated.
- Changed here, not online: the item is saved online.
- Changed in both places: both are kept. The online version is written next
  to your file as \`<name> (online).md\` (or \`.canvas.json\` / \`.deck.json\`)
  and the sync reports a conflict. Merge what you want into your file, then
  **delete the "(online)" file**; the next sync saves your file.
- A new \`.md\`, \`.canvas.json\` or \`.deck.json\` file becomes a new item in
  the folder it's in; a new directory becomes a new folder; a new directory
  with an empty \`.stack\` file becomes a new stack.
- Renaming or moving a file here renames or moves the item online; renames
  online rename the file. (Rename folders in the app: a renamed directory
  syncs as a new folder.)
- Deleting is never synced, either way: a file deleted here is reported (the
  item stays online), and an item deleted online keeps its file here.
- Titles that aren't valid file names are changed for the file only
  (\`/\` and \`:\` become \`-\`, duplicates get " (2)").
`;

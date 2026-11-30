# Photoshop sync

Phase 5, first part: **update a converted document from a newer save of its PSD without losing
anything you edited** (`@psdc/sync`). Live sync through a UXP plugin and "push to Photoshop" come
later (PLAN.md §5.3, §11).

## How it works

A re-import is a three-way merge:

| Version | What it is |
|---|---|
| **base** | The document as last imported from Photoshop, before any edits. Stored on the document as `baseline` (never serialized into `composition.json`). |
| **ours** | The document you are editing: base plus your changes (inspector, canvas, CSS, HTML, layer operations). |
| **theirs** | A fresh import of the newer PSD. |

```ts
import { reimport, withBaseline } from '@psdc/sync';

const doc = withBaseline(importPsd(bytes));        // once, right after the first import
// … edit …
const { doc: merged, report } = reimport({ ours: editor.document, theirs: importPsd(newBytes) });
editor.replaceDocument(merged, 'Update from Photoshop'); // one undo step, restores the old baseline too
```

### Matching layers

1. **Photoshop layer id** (`lyid`): stable across saves, survives renames and moves.
2. **Layer path + type**: for files without ids.
3. **Name + type**: when exactly one unmatched candidate is left (e.g. a renamed parent group).

A duplicated layer gets a new id in Photoshop, so it is reported as new. Matched layers keep their node
ids, so CSS classes, custom CSS and selections stay valid.

### Properties

Per property, recursively (objects key by key, equal-length arrays item by item):

| Changed by | Result |
|---|---|
| Photoshop only | Photoshop's value is applied |
| You only | Your value is kept |
| Both, to the same value | Kept |
| Both, to different values | **Conflict**: your value is kept unless you choose Photoshop's |

So a font size you changed survives a text change made in Photoshop, and custom CSS declarations survive
any Photoshop change (Photoshop never writes them).

### Structure

- Photoshop owns the layer tree. Layers you added (duplicates, code layers, groups) stay where you put
  them, after the same sibling as in your version.
- Layers you moved or reordered stay moved, unless Photoshop moved or reordered them too.
- Layers deleted in Photoshop are removed. If you edited one, it is kept and marked `meta.orphaned`.
- Layers you deleted stay deleted. If Photoshop changed one, that is a conflict ("Restore" brings it back).
- If Photoshop changed a layer's kind (e.g. rasterized text), the whole layer is one choice.

### Assets

Images are matched by content hash. An unchanged image keeps its asset id and object: nothing is
re-encoded or re-exported. Changed pixels get a new asset id; images nothing uses any more are dropped.
Your font resolution (provider, URL) is kept.

## In the lab

- **Update from PSD** (top bar) picks the newer save. Dropping a file with the same name as the open
  one does the same; any other file opens normally.
- No conflicts: the update applies at once, with a summary and Undo in a toast.
- Conflicts: a dialog lists each one with your value and Photoshop's, and Keep mine / Use Photoshop
  (Keep deleted / Restore for deleted layers). Keep all mine / Use all Photoshop set every row.
  Apply update is one undo step.
- Updating again from the same file reports that nothing changed.

Try it with the generated pair: open `fixtures/generated/sync/poster.psd`, edit the Sun's X, then
**Update from PSD** with `fixtures/generated/sync/revised/poster.psd` (`npm run fixtures` creates both).

## Tests

`packages/sync/test` — matching by id and by path, no-op re-import (same node objects, every image
reused), Photoshop-only changes, CSS edits through a Photoshop change, merge inside text, conflicts and
resolutions, added/removed/orphaned layers, your structure (duplicates, code layers, moves, deletions),
incremental assets, font resolution, one-step undo, baseline restore on undo, idempotence, the revision
fixture, and a 120-round fuzz of random Photoshop changes against random user edits (every user edit
survives or is reported as a conflict; the document always validates and emits).

## Next

- UXP companion plugin: live mode on `save` / history events, Photoshop-rendered pixels (PLAN.md §5.3).
- Persist the baseline with saved projects.
- "Push to Photoshop" for simple properties (position, opacity, visibility, text, color).

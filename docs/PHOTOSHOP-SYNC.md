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
  one does the same. With a document open, any other dropped file is placed into it (see below).
- No conflicts: the update applies at once, with a summary and Undo in a toast.
- Conflicts: a dialog lists each one with your value and Photoshop's, and Keep mine / Use Photoshop
  (Keep deleted / Restore for deleted layers). Keep all mine / Use all Photoshop set every row.
  Apply update is one undo step.
- Updating again from the same file reports that nothing changed.

Try it with the generated pair: open `fixtures/generated/sync/poster.psd`, edit the Sun's X, then
**Update from PSD** with `fixtures/generated/sync/revised/poster.psd` (`npm run fixtures` creates both).

## Placed PSDs (Phase 8.2)

A PSD placed into another document (**Project → Place PSD or image…**, or dropped onto an open
document) becomes a group with its own baseline (`doc.placedBaselines[groupId]`, saved with the
project). Every node, asset and source id that came with it carries a prefix (`p1-`, `p2-`, …), so
the same file can be placed any number of times.

- **Updating one placed PSD**: select it (or any layer inside it) and use **Update from PSD**, or drop a
  newer save with the same file name (the selected placed PSD first, else the first one with that
  name). The same three-way merge runs on that group alone (`updatePlaced`): your edits inside it are
  kept, Photoshop's changes come in, conflicts go to the same dialog, and the result is grafted back.
  The group keeps its own position, name, opacity and blend mode; its size follows the PSD. Everything
  outside the group is untouched. One undo step.
- **Canvas**: a placed PSD shows its own canvas only (the group crops, like a placed file in
  Photoshop), and its selection box is that canvas.
- **PhotoCraft**: layers whose effects CSS can't draw are rendered before placing, and the renders
  follow their layer wherever the group moves (`effectsRender` stores an offset from the layer).
- **Projects** can be placed too (**Place project…**); one made from a PSD keeps its baseline, so it can
  still be updated from that PSD.

## Tests

`packages/sync/test` — matching by id and by path, no-op re-import (same node objects, every image
reused), Photoshop-only changes, CSS edits through a Photoshop change, merge inside text, conflicts and
resolutions, added/removed/orphaned layers, your structure (duplicates, code layers, moves, deletions),
incremental assets, font resolution, one-step undo, baseline restore on undo, idempotence, the revision
fixture, and a 120-round fuzz of random Photoshop changes against random user edits (every user edit
survives or is reported as a conflict; the document always validates and emits).

`packages/sync/test/place.test.ts` — prefixing (every reference, shared pixels, unique export paths),
placing twice without collisions, placing above a layer inside a group, updating one placed PSD
(Photoshop changes in, your edits inside and outside kept, group properties kept), an unchanged save
changes nothing (same objects), conflicts and resolutions per group, added and removed layers with
replaced images dropped, image placement (fit, centre, full resolution), and cropping when emitted.

## Next

- Baselines are saved with projects (Phase 8.1), including those of placed PSDs (8.2).
- The UXP companion plugin is dropped (owner decision, 2026-12): PhotoCraft renders, files sync.

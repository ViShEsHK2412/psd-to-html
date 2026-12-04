# Projects (Phase 8.1)

A project is a plain folder. Nothing is hidden in browser storage: copy, back up or delete projects with
Explorer like any other files.

## Where

`~/Documents/PSDC Projects/<project-id>/`, or the folder in the `PSDC_PROJECTS_DIR` environment variable.
The start screen shows the folder in use.

```
<project-id>/
├── project.json          name, type (design | sketch), size, created, modified
├── document.json         the document: layers, text, code, CSS edits, and the last Photoshop import
├── assets/*.png          one PNG per image (layers, masks, effect renders, the Photoshop composite)
├── snapshots/<id>/       snapshot.json (label, date) + a copy of document.json
└── sketches/*.js|.frag   every code layer's source, two-way with the lab (edit them in VS Code)
```

## Format

- **document.json** (`psdc-document`, version 1): the model as JSON without pixels, the baseline (the last
  Photoshop import, the merge base for "Update from PSD") and a map from asset id to file name.
- **Placed PSDs** keep their baselines in `document.json` (`placedBaselines`, with `placedAssets` naming
  their files); a placed layer and its baseline share one file.
- **Assets are write-once.** A file is named once per image (`<asset-id>-<tag>.png`) and never changed; a new
  image (an update from Photoshop, an effect render, a restored snapshot) gets a new file. Snapshots therefore
  only copy `document.json`: the pixels they point at stay on disk. Files nothing references (the current
  document and every snapshot) are removed when the project is opened.
- **Lossless PNG on native zlib** (`CompressionStream`): 8-bit RGBA, straight alpha, no canvas round trip
  (which would premultiply and lose colour under low alpha). A 5436 × 5436 layer (113 MB of pixels) saves in
  about 1 s and opens in about 1 s, bit-exact; opening decodes in a worker and transfers the pixels.
- **Safe writes**: every file is written to a temp file and renamed, so a crash mid-save leaves the previous
  version. The server refuses a document that references assets not yet written.

## In the lab

| Action | How |
|---|---|
| New project | Start screen presets, **Project → New project…**, or **Alt+N**. Design (white, black or transparent background, a locked Background layer for the first two) or Sketch (one code layer filling the canvas, any of the 19 starters). Sizes: social, screen, print at 300 ppi, device, or custom up to 30 000 px. |
| Open | Start screen → Recent projects, or **Project → Recent projects…** |
| Save | Automatic, 0.8 s after a change (never overlapping; only new images are written). **Ctrl+S** saves now. The header shows *Unsaved changes*, *Saving…*, *Saved 7:12 PM* or *Not saved* (hover for the reason). Leaving the page with unsaved changes asks first. |
| Open a PSD | Opens unsaved, as before. **Save as project** (header button, Project menu or Ctrl+S) makes it a project; from then on it autosaves. |
| Place | **Project → Place PSD or image…** (several at once) or **Place project…**, or drop files onto the open document. Placed above the selected layer. PSDs and projects become groups that keep their link to the PSD (see [PHOTOSHOP-SYNC.md](PHOTOSHOP-SYNC.md#placed-psds-phase-82)); images become image layers. |
| Manage | **Files** tab (left panel): open, rename (F2), duplicate, show in Explorer, delete to the trash (Undo, or Restore from Trash; Empty trash deletes for good). The trash is `<projects>/.trash/`. |
| Snapshots | **Project → Snapshots…**: save a labelled snapshot of the current state; restore one (one undo step: Undo brings your version back); delete. |

## API (local server)

```
GET    /__projects                         { root, projects }  (most recent first)
POST   /__projects                         { name, kind, width, height } → project
GET    /__projects/:id                     project;  PATCH { name } → project
GET    /__projects/:id/document            document.json (204 before the first save)
PUT    /__projects/:id/document            document.json → project
HEAD   /__projects/:id/assets/:file        200 / 404
GET    /__projects/:id/assets/:file        PNG;  PUT PNG (written once)
GET    /__projects/:id/snapshots           snapshots;  POST { label } → snapshot
GET    /__projects/:id/snapshots/:sid      document.json;  DELETE
POST   /__projects/:id/gc                  { removed }
```

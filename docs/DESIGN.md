# Design system

The single source of truth for every interface in this project: the lab, the visual editor (Phase 4),
the Photoshop plugin panel (Phase 5) and anything after. **Read this before designing or building UI,
and keep new work consistent with it.** When a new need isn't covered, extend this document first,
then build.

- **Visual language:** darkroom's [Scaena](https://scaena.darkroom.engineering/) /
  [DialKit](https://github.com/joshpuckett/dialkit) (MIT) — a monochrome, dense, tool-like control
  surface. Values below were extracted from their shipped CSS and source (2026-11-30).
- **Rules:** the `better-*` interface skills (accessibility, layout, writing, typography, colors, UI polish)
  and the motion guidance of `animate`, `web-animation-design` and `apple-design`. Where the reference
  design and a rule disagree, **the rule wins**; every such deviation is listed in
  [Deviations from the reference](#deviations-from-the-reference).
- **Reference implementation:** the lab (`lab/src/styles.css`, `lab/src/ui/*`, local only). The editor will
  reuse its tokens and components.

---

## 1. Principles

1. **The tool disappears; the artwork is the color.** Chrome is monochrome (white alpha on near-black),
   so the user's design is the only thing with hue. The single exception is the selection blue (`--selection`).
2. **The whole row is the control.** A 36px row carries the label on the left and the value on the right.
   No boxed inputs, no separate label column; a slider's fill *is* the row's background.
3. **Data reads as data.** Every number a user reads or edits is monospaced with tabular figures.
4. **Group with space before lines.** Rows sit 6px apart; groups 16px apart. Hairline dividers only
   between structural regions (panel header ↔ body).
5. **One primary action per view**, shown as the inverted (white) button. Everything else is a surface button.
6. **Meaning never rests on color alone.** Status uses shape + color + text.
7. **Motion is feedback, not decoration.** Fast, ease-out, interruptible, and absent for keyboard actions
   and anything used dozens of times a minute.
8. **Platform first.** Native `<button>`, `<select>`, `<input type="range">` styled to the system before
   any custom rebuild; ARIA only where no native element exists (tabs, tree).

## 2. Tokens

Defined once as CSS custom properties on `:root`. Components reference **semantic** tokens only —
never a raw color or a magic number.

### Color

| Token | Value | Role |
|---|---|---|
| `--bg-app` | `#0a0a0a` | Page behind the panels |
| `--bg-panel` | `#0d0d0d` | Panels, canvas frame |
| `--bg-elevated` | `#1a1a1a` | Menus, popovers, native option lists |
| `--surface` | white 3% | Resting row / track / segmented background |
| `--surface-hover` | white 6% | Hover (one step up) |
| `--surface-active` | white 8% | Buttons at rest, slider fill, selects |
| `--surface-strong` | white 12% | Selected row, pressed, active pill |
| `--divider` | white 6% | Structural hairlines |
| `--border` | white 8% | Panel and canvas frames |
| `--border-hover` | white 14% | Drop target outline |
| `--focus-ring` | white 60% | Focus indicator |
| `--text-root` | `#fff` | Titles, selected text, primary button fill |
| `--text-primary` | white 95% | Values, body text |
| `--text-section` | white 70% | Section titles, code |
| `--text-label` | white 60% | Row labels, secondary text |
| `--text-tertiary` | white 50% | Meta, counts, disabled-adjacent hints |

Measured contrast on `--bg-panel`: primary 17.5:1, section 9.6:1, label 7.3:1, tertiary **5.3:1** (all pass WCAG 1.4.3 AA).

**Status (conversion categories)** — always paired with a glyph shape and a text label:

| Category | Token | Value | Glyph | Contrast on panel |
|---|---|---|---|---|
| Native HTML/CSS | `--cat-native` | `#3ecf8e` | ● circle | 9.7:1 |
| SVG | `--cat-svg` | `#4aa3ff` | ◆ diamond | 7.4:1 |
| Raster image | `--cat-raster` | `#c792ea` | ■ square | 8.1:1 |
| Approximated | `--cat-approximated` | `#f5a524` | ▲ triangle | 9.5:1 |
| Not converted | `--cat-unsupported` | `#ff6b6b` | ✕ cross | 7.0:1 |

**Canvas selection** — the one non-neutral UI color, because a white or gray outline disappears on light
artwork: selected `2px solid #3d9bff`, hover `1px solid rgb(61 155 255 / .7)`, drawn *inside* the preview iframe.
The same token (and only it) marks other "this is what you are manipulating" states: an active or focused
pane gutter, a layer drop target, a toggled-on tool (`aria-pressed`) and the inline rename field.

**Danger** (`--danger`, `--danger-surface`) is reserved for errors and destructive actions; **warning**
(`--warning-surface`) for document warnings and approximation reason tags. Never use either decoratively.

### Typography

| Role | Size | Weight | Tracking | Family |
|---|---|---|---|---|
| Panel title / empty-state heading | 15px (`0.9375rem`) | 600 | −0.01em | UI |
| Section title | 13px | 600 | −0.01em | UI |
| Labels, values, buttons, body | 13px (`0.8125rem`) | 500 | 0 | UI |
| Small: tags, code, captions | 12px | 500 | 0 | Mono for code/tags |
| Keyboard hints (`kbd`) | 11px | 600 | 0 | Mono |

- **UI family:** `system-ui, -apple-system, 'SF Pro Display', 'Segoe UI Variable Text', 'Segoe UI', sans-serif`.
- **Mono family:** `'Geist Mono', ui-monospace, 'Cascadia Code', Consolas, monospace` — numbers, code,
  selectors, reason codes. Always with `font-variant-numeric: tabular-nums`.
- Line height `1.38` for UI rows, `1.6` for code. Sizes in `rem`. Smoothing set once on `html`.
- Sentence case everywhere. No uppercase micro-labels.
- Nothing below 11px; nothing lighter than 500 at UI sizes.

### Geometry

| Token | Value | Use |
|---|---|---|
| `--row-h` | 36px | Rows, buttons, selects, sliders, segmented controls |
| `--row-h-sm` | 32px | Tree rows, chips, compact buttons |
| `--row-gap` | 6px | Between rows / controls in a group |
| `--pad` | 12px | Row inline padding, panel padding |
| `--radius-panel` | 14px | Panels, canvas frame, dialogs |
| `--radius` | 8px | Rows, buttons, selects, code blocks |
| `--radius-sm` | 6px | Tree rows, segmented items, options |
| `--radius-xs` | 4px | Tags, `kbd`, swatches |
| `--icon` | 16px | Icons (1.5px stroke, `currentColor`) |

Nested radii follow *outer = inner + padding*: the segmented control (8px) holds a 6px pill with a 2px inset.

Spacing scale: **2 · 4 · 6 · 8 · 12 · 16 · 24 · 32**. Within a group 6–8px; between groups ≥ 16px.

### Elevation

| Token | Value |
|---|---|
| `--shadow-panel` | `0 8px 32px rgb(0 0 0 / .5)` — floating panels, popovers |
| `--shadow-menu` | `0 8px 24px rgb(0 0 0 / .4)` — menus |
| `--shadow-artboard` | 1px white-6% ring + `0 12px 40px rgb(0 0 0 / .55)` — the document on the canvas |
| `--key-bg` / `--key-shadow` | Keycap gradient for `kbd`, brand mark, empty-state icon |

Docked panels use a 1px `--border`, not a shadow. Shadows mean "floating".

### Motion

| Token | Value | Use |
|---|---|---|
| `--dur-hover` | 150ms, `ease` | Background / color on hover |
| `--dur-press` | 150ms, `ease-out` | Press scale |
| `--dur-pill` | 200ms, `--ease-pill` `cubic-bezier(.25,1,.5,1)` | Segmented pill, chevrons |
| `--dur-enter` | 200ms, `--ease-out` `cubic-bezier(.2,0,0,1)` | Overlays, popovers entering |
| `--dur-exit` | 150ms, `--ease-out` | Exits (shorter than entries) |

## 3. Components

All live in `lab/src/ui/` (the editor will promote them to a shared package).

| Component | Anatomy & behavior | Built on |
|---|---|---|
| **Button** `.btn` | 36px, radius 8, 14px inline padding, icon 16px + label. Variants: default (surface), `primary` (inverted white, one per view), `ghost` (transparent), `icon-only` (square, needs `aria-label`). Hover +1 surface step; press `scale(.96)`. | `<button>` |
| **Select** `.select-trigger` | 36px surface trigger (28px transparent `inline` variant inside inspector rows) with the value and a 16px chevron at 60%. Popup on `--bg-elevated`, 4px inset, 32px items with a check on the selected one, optional group labels (blend modes grouped like Photoshop: Normal · Darken · Lighten · Contrast · Inversion · Component) and right-aligned details. **Area-aware**: the selected item opens over the trigger when there is room, otherwise the list opens below or flips above, 8px from the viewport edge; height = min(available space, 440px), the list scrolls with scroll arrows. Enter: opacity + scale 0.96 → 1 from the trigger in 150ms ease-out (in place when aligned to the item); exit 100ms; reduced motion: opacity only. The highlight follows pointer and keys instantly. Keyboard: ↑/↓, Home/End, typeahead, Enter, Escape. | Base UI `Select` |
| **Segmented** | 2px-inset track, sliding pill (`--surface-strong`). `kind="tabs"` → tablist + tabpanel; `kind="radio"` → radiogroup. Optional `kbd` shortcut hint per item. ←/→/Home/End, roving tabindex. | `<button role=tab|radio>` |
| **Slider** | The 36px row is the track; label inside left, mono value inside right; fill = `--surface-active` up to the value; 3×20 thumb at 35% → 60% hover → 95% drag. | native `<input type=range>` |
| **Property row** `.row` | Label (60%) left, value right (mono for numbers). Pairs (`X/Y`, `W/H`) in a 2-column grid. | `<div>` |
| **Layer tree** | 32px rows, 16px indent per level, twisty, category glyph, type icon, name (truncates with full text in `title`), hidden flag. APG tree keyboard model. Selection mirrors to the canvas; hover highlights instantly. | `ul[role=tree]` |
| **Chip** | 32px filter toggle with count in mono. | `<button aria-pressed>` |
| **Notice** | Warning or error surface with icon and text; errors name the recovery. | `<div>` |
| **Code block** | Mono 12/1.6 on `--surface`, focusable, copy button with icon cross-fade and a polite "copied" status. | `<pre>` |
| **Category glyph** | 10px shape per category (see color table). | inline SVG |
| **Empty state** | Keycap icon, 15/600 heading, one sentence of orientation, one primary action (+ optional secondary). | — |
| **Canvas** | Panel-colored frame with a 20px dot grid, artboard on a checkerboard with `--shadow-artboard`, mono size/zoom label above. | — |
| **Number field** | Scrubbable row: drag the label (pointer-locked, ew-resize cursor) or type the mono value; ↑/↓ step, Shift ×10, Alt ×0.1. Background steps up while scrubbing. Edits coalesce into one undo step; release/commit seals it. | Base UI `NumberField` (Root, ScrubArea, ScrubAreaCursor, Group, Input) |
| **Tooltip** | 12px text on `--bg-elevated`, 1px border, menu shadow, optional `kbd`. 500ms open delay, instant between tooltips, scales from the trigger (`var(--transform-origin)`). Never the only source of a name: the trigger keeps its `aria-label`. | Base UI `Tooltip` |
| **Text area row** | Label above a full-width textarea on `--surface-active`; edits coalesce per field, blur seals the undo step. | `<textarea>` |
| **On/Off control** | Two-option segmented radio (DialKit toggle), used for visibility and effect enable. | Segmented `kind="radio"` |
| **Gutter** (pane separator) | 8px track, transparent. At rest a 2×20px grip in `--border-hover`; on hover, drag or keyboard focus the grip becomes a full-length 2px line in `--selection`, instantly (no transition). `ew-resize` cursor. | react-resizable-panels `Separator` (`role="separator"`, arrows/Home/End/Enter) |
| **Pane rail** | A collapsed side pane: 40px full-height button with the pane name written vertically; click or Enter expands. | `<button aria-label="Expand …">` |
| **Pane controls** | Maximize/restore (`aria-pressed`) and collapse icon buttons at the end of each pane header, with tooltips. | `<button>` + Tooltip |
| **Menu** | 180px+ popup on `--bg-elevated`, 4px inset, 32px items, highlighted item on `--surface-strong`; scales from the trigger in 150ms. Escape closes and returns focus. | Base UI `Menu` |
| **Toast** | Bottom-center on `--bg-elevated` with border and panel shadow; message, optional verb button ("Undo") and a dismiss button. Stays until dismissed, undone or the next undo. Fades/rises 8px in 200ms (reduced motion: none). | `role="status"` region |
| **Code editor** | CodeMirror 6 with the CSS editor's theme, fold + lint gutters, search panel at the top, completion popup. Fills the remaining height of its pane (min 280px). | CodeMirror 6 |
| **Stat strip** | Five cells on `--surface` (label 12px tertiary, mono value): FPS, Frame, p95, Worst, Editor jank. | `<dl>` |

### Component sources

Order of preference for any new control:

1. **Native element** styled with tokens (`<button>`, `<select>`, `<input type=range>`, `<textarea>`).
2. **[Base UI](https://base-ui.com) (`@base-ui/react`, MIT)**: headless and unstyled, so it takes the tokens directly.
   Use it when the platform lacks the behavior: number scrubbing, tooltips, popovers, menus, dialogs, context menus,
   comboboxes, scroll areas, toasts. Style its `data-*` state attributes (`data-scrubbing`, `data-starting-style`,
   `data-ending-style`, `data-instant`, `data-disabled`) and its CSS variables (`--transform-origin`); never import a theme.
3. **Own component** only for patterns neither covers (segmented pill, layer tree).

### Editing rules (Phase 4 editor)

- Every edit goes through `@psdc/editor-core` (`editor.update(nodeId, { path: value })`); never mutate the document.
- Continuous inputs (scrub, slider drag, typing) pass a `coalesce` key so one gesture is one undo step;
  call `editor.seal()` on release or blur.
- Undo/redo: toolbar buttons with tooltips naming the step ("Undo change opacity"), plus Ctrl/Cmd+Z,
  Ctrl/Cmd+Shift+Z and Ctrl+Y. Text fields keep their native undo while focused.
- The preview updates in place (no iframe reload), at most once per frame.

### CSS and HTML source editing

The CSS and HTML tabs share one editor (same theme, status line and notes list).

| Element | Spec |
|---|---|
| Editor | CodeMirror 6 on `--surface`, mono 12/1.6, line numbers in `--text-tertiary`, focus ring like every control, token-based syntax colors (properties `--text-label`, classes `--text-root`, numbers `#8fd3ff`, strings/colors `#f8c46b`, comments `--text-tertiary`). |
| Status line | One persistent `role="status"` line under the editor: "Applied N changes.", "No design changes." or "Not applied: fix the error below first." (danger color + icon). |
| Notes list | Up to 12 items, each with its line number: errors on `--danger-surface`, notes (kept as custom CSS, unknown selector, @-rule not synced) on `--warning-surface`. |

Behavior: changes apply after a 500ms typing pause as one undo step ("Edit CSS"). The editor never
replaces text the user is editing or text that has errors; design changes flow in when it is idle.
Mapping rules live in `@psdc/css-sync` and `@psdc/html-sync` (see their header comments). HTML edits map
text, semantic tags, attributes, order/grouping and deletions; unbalanced tags block applying.

### Canvas manipulation

Everything on the canvas is drawn in **screen space** over the preview, so lines stay 1px and
handles 8px at any zoom, exactly on the layer's edges. The preview itself renders at the zoom
level (CSS `zoom` inside its document), so text, vectors and effects stay crisp; raster layers
switch to nearest-neighbour pixels at 200% and above (pixel preview, like Photoshop/Figma).

| Element | Spec |
|---|---|
| Hover outline | `1px --selection` around what a click would select (same rules as the click). Tree hover shows it too. |
| Selection box | `1px --selection` on the selection's bounds; each layer of a multi-selection also gets a `1px` outline at 60%. |
| Resize handles | 8 handles, `8×8px` white with `1px --selection` and `2px` radius, 20px hit area. Single image, shape and code layers. |
| Size label | Mono 11px, white on `--selection`, 6px below the box: W × H in document px, live while dragging. |
| Snap guides | `1px --guide` (`#ff4d8d`), distinct from selection. |
| Marquee | `1px --selection` with an 8% `--selection` fill. |

| Gesture | Behavior |
|---|---|
| Click | Selects in the current context (Figma): outside any group the top-level layer; inside a group (a child is selected) its siblings. Prefers the top-most normal layer under the pointer: backdrops (≥ 90% of the canvas) and blended overlays (textures, light) are looked past; transparent pixels of raster layers and text line gaps don't count. |
| Double-click / Enter | Into the selected group one level. **Shift+Enter** / **Escape**: the parent. **Tab** / **Shift+Tab**: next / previous sibling. |
| Ctrl/⌘+click | Deepest layer under the pointer. **Shift+click** toggles. **Alt+click** steps down the stack under the pointer; **Shift+Alt+click** adds the next layer down to the selection (stacked layers). |
| Right-click | "Select layer" menu listing every layer under the pointer (top first), the current one marked (Shift+click an entry adds or removes it); then **Show CSS** / **Show HTML** for the selection. |
| Hit testing | A layer counts where it visibly shows: its own pixels (alpha ≥ 10), its raster or vector mask, and for clipped layers the clipping base below. Plain clicks look past layers that visibly fill the canvas (measured by their pixels, not their box); a marquee takes those only when it encloses them. |
| Double-click a single layer | Opens its CSS rule: the CSS tab, the rule selected and scrolled to the top, focus in the editor (groups: double-click goes inside, see above). |
| Alt+C / Alt+H | The selected layer's CSS rule / HTML element, the same way (from the canvas, the layer tree or the inspector). The inspector's `.class` chip does the same on click. |
| Double-click a text layer | Edits its characters in place, in the preview itself (fonts, wrapping, reflow live). Escape cancels; Ctrl/⌘+Enter or a click elsewhere commits one undo step. Each character keeps its style; typed characters take the style before them. |
| Hold Alt (with a selection) | Measures: 1px `--guide` lines with document-px labels from the selection to the hovered layer (the gaps between them, or to each edge when the selection is inside it), or to the canvas edges when nothing is hovered. |
| Gradient handles | A selected shape with a gradient fill shows its gradient line: drag either end to set the angle and length (scale); Shift snaps to 15°; radial gradients show their radius. One undo step per drag. |
| Hover a layer in the tree | Outlines it on the canvas; hidden layers (and groups with only hidden children) get a dashed outline at their model position. |
| Drag a layer | Moves the selection 1:1 at full frame rate (the preview is moved directly, no re-render), committed on release as one undo step. Snaps to document edges/centers and other layers within 5 screen px; **Alt** disables snapping; **Shift** locks the axis. |
| Drag on empty canvas | Marquee: layers it touches; **Shift** adds to the selection. |
| Drag a handle | Resizes; **Shift** on a corner keeps the aspect ratio. |
| Arrows | Move 1px, **Shift** 10px (keyboard alternative to dragging, WCAG 2.5.7). |
| Zoom / pan | **Ctrl/⌘+wheel** or pinch zooms at the cursor (2%–6400%); **Space+drag** or middle-drag pans; **Shift+0** 100%, **Shift+1** fit, **Shift+2** selection, **Ctrl/⌘ +/−**. |
| Motion | None: manipulation tracks the pointer directly; nothing eases after release. |

### Adjustment properties

The Layer tab of an adjustment layer is Photoshop's Properties panel: every parameter of every
adjustment, each change one undo step (drags coalesce), previews drawn with the renderer's own math.

| Adjustment | Controls |
|---|---|
| Levels | Channel (RGB, R, G, B) · input black / gamma / white · output black / white · resulting curve |
| Curves | Channel · curve graph: click to add a point, drag to move, drag off to remove · exact input/output of the selected point |
| Exposure, Brightness/Contrast | All sliders, legacy toggle · resulting tone curve |
| Hue/Saturation | Master or one of six colour ranges (hue, saturation, lightness, and the range's four bounds) · Colorize |
| Color balance | Shadows / midtones / highlights · three sliders · Preserve luminosity · the three channel curves |
| Selective color | Nine ranges · C/M/Y/K · relative or absolute |
| Black & White | Six colour weights · tint |
| Photo filter, Channel mixer, Vibrance, Posterize, Threshold | All parameters (mixer: output channel, total, monochrome) |
| Gradient map | Gradient strip, stops (colour, location, add/remove), reverse |

### Inspector

Figma UI3 order: name (editable) and chips (type, conversion, selector) → **Position** (align
×6: to the parent, or to the selection's bounds for several layers; X, Y, rotation) → **Layout**
(W, H, aspect lock) → **Appearance** (visible, locked, opacity, fill opacity, blend, corner
radius with independent corners) → **Typography** (font, weight, style, size, line height,
letter spacing, alignment, color, decoration, case, content) → **Fill** (solid / gradient with
stops) → **Stroke** (color, weight, opacity, inside/center/outside) → **Effects** (eye, name,
remove; expand for color, opacity, size, angle, distance, spread/choke, position, blend; + adds a
drop/inner shadow, outer/inner glow, stroke or color overlay) → **CSS**.

Multi-selection shows shared values; differing ones read "Mixed". Number fields scrub (drag the
label), step with ↑/↓ (Shift ×10, Alt ×0.1) and accept math: `100/2`, `(4+6)*3`, and relative
`+10`, `*2`, `/4` — applied to each selected layer's own value.

### Color picker

After DialKit's OKLCH control. The row: swatch (opens the picker) · CSS value (type any notation)
· opacity. The picker, 264px on `--bg-elevated`, scales from the swatch in 150ms:

| Part | Spec |
|---|---|
| Format | Hex, RGB, HSL, HWB, OKLCH, OKLab, LCH, Lab, Display P3. The value keeps its notation in the model (`Color.css`) and in the CSS output. |
| Plane | OKLCH: lightness top→bottom, chroma left→right normalized to the most available at each lightness (the whole field is usable). Gamut toggle sRGB / P3 (P3 canvas on wide-gamut screens). |
| Tracks | Hue (OKLab-interpolated strip at the current lightness/chroma), opacity over a checkerboard. 14px, round thumbs filled with the color. |
| Fields | L (%), C, H (°) number fields; the CSS value (Enter applies any notation). |
| Tools | Eyedropper (Chromium EyeDropper API); document swatches (most used first). |
| Gamut notice | When the color is outside sRGB (or P3): what screens and bounded formats will show. Never color alone: always text. |

### Layer operations

| Action | Pointer | Keyboard |
|---|---|---|
| Select | click; Ctrl/⌘+click toggles; Shift+click selects a range; Shift+click on the canvas adds | ↑/↓, Shift+↑/↓ extends, Ctrl+Space toggles |
| Reorder / move into a group | drag rows (4px threshold): a 2px `--selection` line shows "above/below" at the target's indent; the middle half of a group row highlights the group ("inside"); Escape cancels | Ctrl+] / Ctrl+[ one step, Shift+Ctrl+] / [ to the top / bottom (the WCAG 2.5.7 alternative) |
| Duplicate | toolbar button | Ctrl+J (copies go directly above, named "… copy", "… copy 2") |
| Group / ungroup | toolbar buttons | Ctrl+G / Shift+Ctrl+G |
| Delete | toolbar button | Delete / Backspace; a toast offers **Undo** (undo beats confirmation) |
| Rename | double-click the name | F2; Enter commits, Escape cancels |

Rows being dragged fade to 40%; a ghost label (name or "N layers") follows the pointer; the tree
auto-scrolls within 40px of its edges. Every operation is one undo step and never moves anything on
the canvas (positions are converted when a layer changes group).

### Code layers (Code tab)

Order top to bottom: toolbar (runtime chip, status dot + label, Run, Pause/Resume, Interact),
stat strip, error notice (when present, with "Run again"), editor, one-line hint/status, Props
section (number fields, color, checkbox, text), Console (`role="log"`, warn/error colored, Clear).
Status dot colors reuse the category palette: running `--cat-native`, starting `--cat-svg`,
paused `--cat-approximated`, error/stopped `--danger` (always with a text label).
Empty state: "Add a code layer" with one button per template. Details: [CREATIVE-CODING.md](CREATIVE-CODING.md).

### Layout of a workspace

```
┌ topbar: brand · Open PSD · Sample files · status ··· Undo Redo · Update from PSD · Open in new tab · [Download ZIP] ┐
├ Layers ⋮ (20%)        ┃ canvas toolbar: view modes (1–5) ··· zoom ⋮ ┃ Inspector ⋮ (28%)                       ┤
│ actions: code·group…  ┃ canvas frame (dot grid, artboard)           ┃ tabs: Report Layer Code CSS HTML JSON    │
└───────────────────────┸─────────────────────────────────────────────┸──────────────────────────────────────────┘
                        ┃ = 8px gutter (drag, keyboard, double-click resets)   ⋮ = pane controls
```

Panes are resizable like LeetCode's layout: live resize, minimums (layers 240px, canvas 320px,
inspector 400px, so the six inspector tabs always fit), side panes collapse to a 40px rail when dragged past their minimum, double-click a
pane header (or its maximize button) to maximize it and again (or Escape) to restore. The layout is
remembered per browser. Below 860px everything stacks in one column, resizing is off and the page
scrolls (no horizontal scroll at 320px).

Overflow rules: the page never scrolls sideways at any width (the app grid column is `minmax(0, 1fr)`, so
long code lines or tabs can't widen it); each panel scrolls only its own body (the pane wrapper never
scrolls); a narrow panel header puts its action toolbar on a second row (container query, 340px); the
view-mode and inspector tabs scroll sideways inside a narrow pane instead of overflowing it; empty and
loading states are centered in the canvas. The selection overlay brings the preview up to date (markup and
zoom) before measuring, and snaps its edges to device pixels, so it stays on the layer's edges through
resizes, zoom changes and edits at any display scaling.

### File bar (Phase 8.5)

The top bar is a desktop menu bar (Base UI Menubar: arrows move between menus and items, Escape closes,
hovering moves between open menus).

| Menu | Items |
|---|---|
| File | New project… (Alt N) · Open recent ▸ · Open PSD… · Place PSD or image… · Place project… · Save (Ctrl S; Save as project for an opened PSD) · Save a copy · Snapshots… · Show in Explorer · Close · Delete project… |
| Edit | Undo / Redo (with what they undo) · Duplicate (Ctrl J) · Delete |
| View | Design / Sketch (`) · Rulers (Ctrl R) · Ruler units ▸ · Guides (Ctrl ;) · Lock guides (Ctrl Alt ;) · New guide… · New guide layout… · Clear guides · Grid (Ctrl ') · Pixel grid · Grid settings… · Snap (Ctrl ⇧ ;) · Snap to ▸ Guides, Grid, Layers, Document bounds |
| Layer | Add code layer ▸ · Group / Ungroup · Bring to front / forward · Send backward / to back |
| Sketch | Sketch view · Open sketch file in VS Code |
| Export | Download ZIP · Open in a new tab · single-file HTML and image options (Phase 7) |

**Files** (the left panel's second tab): every project, most recent first, with a filter. Click opens;
F2 or double-clicking the open project renames it in place (Enter keeps, Escape cancels); Delete moves it
to the trash with an Undo toast; right-click for Open, Rename, Duplicate, Show in Explorer, Delete. The
open project lists its sketch files (click: Sketch view; double-click: VS Code). **Trash** lists deleted
projects with Restore, and Empty trash deletes them for good.

### Rulers, guides, grid and snapping (Phase 8.6)

| Feature | Behaviour |
|---|---|
| Rulers | Top and left, 20 px, in px / mm / in / % (right-click a ruler, or View → Ruler units; mm and in use the document's ppi: PSDs bring theirs, print presets are 300, else 72). Labelled ticks at a 1-2-5 step at least 64 px apart; the pointer's position is marked in the selection colour. |
| New guide | Drag out of the top ruler (horizontal) or the left ruler (vertical); Shift snaps to the ruler's ticks; dropping back on the ruler cancels. Or View → New guide… with an exact position in the ruler's unit. |
| Edit guides | Drag to move (whole pixels; quarter pixels from 400%); drag onto a ruler to delete; double-click to type the position. Lock guides (Ctrl Alt ;) stops all of that. Guides are cyan (`--ps-guide`), smart guides magenta (`--guide`). Each change is one undo step. |
| Guide layout | Columns and rows (number, width or height, gutter; width 0 fills), margins, centre, replace or add, with a live count. |
| Grid | Gridline spacing and subdivisions per document (Grid settings…); Ctrl ' shows it. From 800% a pixel grid shows each pixel. |
| Snapping | Moving a layer snaps its edges and centre to the document bounds, other layers, guides and grid lines (those shown) within 5 screen px; between two neighbours it snaps to equal gaps and labels both. Resize handles snap the edges they move. A single layer measures from its document box, so it lands exactly on a guide, and unsnapped moves are whole pixels. Alt while dragging, or Snap off (Ctrl ⇧ ;), skips it. |
| Saving | Guides (and their lock) and the grid are saved with the document and never exported; showing rulers, guides, grid and what snaps are view settings remembered per browser. |

### Update from Photoshop (Phase 5)

| Element | Spec |
|---|---|
| Trigger | **Update from PSD** in the top bar (with tooltip), or drop a file with the open file's name. |
| No conflicts | Applies at once; toast: "Updated from {file}. {summary}." with Undo. Nothing changed: "{file} has no changes since the last import." |
| Conflict dialog | Base UI Dialog, 600px, `--bg-elevated`, scales from 0.96 in 200ms (reduced motion: fade). Title "Update from {file}", a one-line explanation, the summary. |
| Conflict row | Layer name (600) · property path in words ("Text › runs › #1 › font size") · Yours / Photoshop values side by side (color values get a swatch; the chosen side has a `--selection` border) · radio segmented control: Keep mine / Use Photoshop (Keep deleted / Restore for layers you deleted). |
| Footer | Keep all mine · Use all Photoshop (ghost) ··· Cancel · **Apply update** (primary). Apply is one undo step. |

## 4. Interaction & motion rules

| Interaction | Rule |
|---|---|
| Hover | Background +1 surface step, text to `--text-root`, 150ms `ease`. Only under `@media (hover: hover)`. |
| Press | `scale: .96`, 150ms ease-out, never on disabled. |
| Segmented change | Pill slides 200ms `--ease-pill` for pointer input; **instant** for keyboard input. |
| Tree / list selection | Instant (high frequency). Canvas highlight instant. |
| Disclosure (tree twisty) | Chevron rotates 200ms `--ease-out`; content appears without height animation. |
| Overlays / popovers | Enter: opacity + `scale(.95→1)` + 4px rise, 200ms ease-out, origin at the trigger. Exit 150ms. Never from `scale(0)`. |
| Icon swap (copy → copied) | Scale .25→1, opacity, blur 4px→0, 300ms `cubic-bezier(.2,0,0,1)`. |
| Drag (future: canvas, sliders) | 1:1 pointer tracking with pointer capture, respect grab offset, rubber-band at bounds, spring settle (`bounce: 0`) with velocity hand-off. |
| Loading | Spinner (linear, 700ms) plus text; status region announces it. |

**Never:** animate keyboard-initiated changes; use `ease-in`; transition `all`; animate width/height/top/left
for UI (transform and opacity only, except the segmented pill width); bounce on non-gestural UI.

**Reduced motion:** every movement, scale and blur sits inside
`@media (prefers-reduced-motion: no-preference)`. Under `reduce`, state still changes (color, opacity,
text) — only the movement disappears.

## 5. Accessibility contract

- Visible focus on every focusable element: `:focus-visible` → `2px solid var(--focus-ring)`, inset
  (`outline-offset: -2px`) so scroll containers never clip it; outset (`2px`) on the white primary button.
  `Highlight` in forced-colors mode. Never `outline: none` without this replacement.
- Every control has an accessible name; icon-only buttons name the action ("Copy CSS").
- Keyboard: Tab moves between widgets; arrows move within composites (segmented, tree); Escape closes
  overlays; Enter/Space activate. Global shortcuts are single keys that are ignored while typing, and are
  exposed with `aria-keyshortcuts` and a visible `kbd`.
- Status messages use one persistent `role="status"` region rendered empty first. Errors say how to recover.
- Category, hidden state and warnings carry text (visible or `.sr-only`) besides color and icons.
- Contrast: text ≥ 4.5:1, UI boundaries and focus rings ≥ 3:1 — measured, recorded in §2.
- Reflow: no horizontal scroll at 320px CSS width / 200% zoom (panels stack below 860px).
- Targets ≥ 24px (rows are 32–36px).

## 6. Writing

- Buttons start with a verb and name the object: **Open PSD**, **Download ZIP**, **Open in new tab**,
  **Show all layers**, **Try the sample poster**.
- Sentence case for everything. No "Please", no "successfully", no exclamation marks.
- Empty states say what the place is and give one next action.
- Errors: what failed + how to fix ("Unable to convert X. Check that the file is a Photoshop document in
  RGB, grayscale or CMYK mode, then try again.").
- Vocabulary: **layer**, **group**, **document**, **convert**, **export**; conversion categories use their
  report labels exactly: Native HTML/CSS, SVG, Raster image, Approximated, Not converted.
- Typographic punctuation in UI strings: `…` `·` `×` `’` `“ ”`.

## 7. Review checklist (before merging any UI)

Run the `better-interface` review (it routes to the six `better-*` skills) on the changed screens and check:

- [ ] Only semantic tokens used; no raw colors or one-off spacing.
- [ ] Every new control: accessible name, keyboard path, visible focus, ≥ 24px target.
- [ ] Every animation: purpose stated, ≤ 300ms, ease-out family, transform/opacity only, reduced-motion gated,
      not on keyboard or high-frequency actions.
- [ ] Every status: shape/text in addition to color; contrast pairs measured and recorded.
- [ ] Empty, loading and error states designed; errors name the recovery.
- [ ] No horizontal scroll at 320px; works at 200% zoom.
- [ ] Copy follows §6.

## Deviations from the reference

| Reference (Scaena / DialKit) | This system | Rule |
|---|---|---|
| Tertiary text white 40% (3.8:1) | White 50% (5.3:1) | WCAG 1.4.3 contrast |
| Press `scale(.9)` | `scale(.96)` | better-ui: press scales to 0.96 |
| Hash marks / handle shown only on hover | Thumb always faintly visible (35%) | Discoverability of the slider position |
| Hover styles unconditional | Behind `@media (hover: hover)` | better-ui: no stuck hover on touch |
| Some transitions not gated | All movement gated behind `prefers-reduced-motion` | better-accessibility |
| Monochrome only | One blue (`--selection`) for selection, active gutters and drop targets | Selection and manipulation state must be visible on any artwork |
| Custom select dropdown | Native `<select>` styled as a row | Platform first (keyboard, screen readers, mobile) |
| Categories (not in reference) | Shape + color + text | Never color alone (WCAG 1.4.1) |
| LeetCode gutters: no ARIA, no keyboard | `role="separator"` with arrows/Home/End/Enter and a focus-visible line | WCAG 2.1.1 keyboard, 2.5.7 dragging alternative |
| LeetCode gutter hover blue `#007aff`/`#1a90ff` | Our `--selection` `#3d9bff` | One accent, one meaning |
| Panel maximize only by double-click | Also a maximize/restore button and Escape | Double-click is not discoverable or keyboard-operable |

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
   so the user's design is the only thing with hue. The single exception is the canvas selection color.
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
| **Select** `.field` | Surface row with a 16px chevron at 60% opacity; visually-hidden `<label>`. | native `<select>` |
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

### CSS source editing

| Element | Spec |
|---|---|
| Editor | CodeMirror 6 on `--surface`, mono 12/1.6, line numbers in `--text-tertiary`, focus ring like every control, token-based syntax colors (properties `--text-label`, classes `--text-root`, numbers `#8fd3ff`, strings/colors `#f8c46b`, comments `--text-tertiary`). |
| Status line | One persistent `role="status"` line under the editor: "Applied to N layers.", "No design changes." or "Not applied: fix the syntax error first." (danger color + icon). |
| Notes list | Up to 12 items, each with its line number: errors on `--danger-surface`, notes (kept as custom CSS, unknown selector, @-rule not synced) on `--warning-surface`. |

Behavior: changes apply after a 500ms typing pause as one undo step ("Edit CSS"). The editor never
replaces text the user is editing or text that has errors; design changes flow in when it is idle.
Mapping rules live in `@psdc/css-sync` (see its header comment).

### Canvas manipulation

| Element | Spec |
|---|---|
| Selection box | `1.5px` outline in `--selection` (`#3d9bff`); focused: `2px` plus a `4px` `--selection-halo` ring. Cursor `move`. |
| Resize handles | 8 handles, `8×8px` white squares with a `1px --selection` border and `2px` radius; 24px invisible hit area; resize cursors per direction. Only on image and shape layers (text and groups move only). |
| Size label | Mono 11px, white on `--selection`, centered `8px` below the box, live during resize. |
| Snap guides | `1px --guide` (`#ff4d8d`), a color distinct from selection so guides never read as selections. |

All sizes stay constant on screen at any zoom (multiplied by `--inv = 1 / zoom`).

| Gesture | Behavior |
|---|---|
| Drag box | Moves 1:1 with the pointer (grab offset kept, pointer capture). Snaps edges and centers to document edges/centers and sibling layers within 5 screen px; **Alt** disables snapping; **Shift** locks to the dominant axis. |
| Drag handle | Resizes from that edge/corner; edges never cross (min 1px); **Shift** on a corner keeps the aspect ratio. |
| Keyboard | Tab to the selection box; arrows move 1px, Shift+arrows 10px (the single-pointer alternative required by WCAG 2.5.7). The box's accessible name states the layer, position and keys. |
| Undo | One gesture (drag, resize, a run of nudges) is one undo step. |
| Motion | None: manipulation tracks the pointer directly; nothing eases after release. |

### Layout of a workspace

```
┌ topbar: brand · Open PSD · Sample files · status (role=status) ··· Open in new tab · [Download ZIP] ┐
├ Layers panel (264px) ┬ canvas toolbar: view modes (1–5) ··· zoom ┬ Inspector (360px)               ┤
│ tree                 │ canvas frame (dot grid, artboard)          │ tabs: Report Layer CSS HTML JSON │
└──────────────────────┴────────────────────────────────────────────┴──────────────────────────────────┘
```

Panels are 8px apart on `--bg-app`. Below 1100px the side panels narrow (220/300px); below 860px
everything stacks in one column and the page scrolls.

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
| Monochrome only | One blue selection color on the canvas | Selection must be visible on any artwork |
| Custom select dropdown | Native `<select>` styled as a row | Platform first (keyboard, screen readers, mobile) |
| Categories (not in reference) | Shape + color + text | Never color alone (WCAG 1.4.1) |

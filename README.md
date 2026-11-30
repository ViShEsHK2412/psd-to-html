# psd-to-html

A Photoshop-to-web compiler: it reads a PSD file and rebuilds it as **structured, editable HTML/CSS** —
real text, CSS gradients/shadows/blend modes, SVG shapes — falling back to raster images only where the
web cannot reproduce a Photoshop feature, and reporting exactly which layers went which way.

See [PLAN.md](PLAN.md) for the research, architecture and roadmap.

## Packages

| Package | Purpose |
|---|---|
| `@psdc/model` | Composition document model (our own format, independent of PSD) |
| `@psdc/import-psd` | Reads PSD files with ag-psd and normalizes them into the model |
| `@psdc/emit-web` | Lowers the model to HTML/CSS/SVG/assets and produces a conversion report |

## Development

```sh
pnpm install
pnpm test          # unit tests
pnpm typecheck     # TypeScript
pnpm fixtures      # generate test PSDs into fixtures/generated
```

Requires Node 22+ and pnpm.

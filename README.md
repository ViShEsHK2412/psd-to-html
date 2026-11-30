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
| `@psdc/fidelity` | Renders the HTML in headless Chrome and pixel-diffs it against Photoshop's composite |

## Development

```sh
pnpm install
pnpm test                         # unit tests
pnpm typecheck                    # TypeScript
pnpm fixtures                     # generate synthetic test PSDs into fixtures/generated
pnpm corpus                       # download 258 Photoshop-authored test PSDs into fixtures/corpus

pnpm convert file.psd [outDir]    # PSD → standalone HTML/CSS project (default out/<name>)
pnpm batch fixtures/corpus        # convert a folder, summarize categories and failures
pnpm fidelity <file|folder>       # render in Chrome and pixel-diff against Photoshop's composite
pnpm inspect file.psd [--full]    # print the raw PSD layer tree
```

Requires Node 22+, pnpm and Google Chrome (for `fidelity`; override with `PSDC_CHROME`).
See [docs/PROGRESS.md](docs/PROGRESS.md) for what is implemented and current fidelity numbers.

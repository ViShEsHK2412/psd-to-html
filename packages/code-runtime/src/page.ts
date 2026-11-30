import { runtimeBootstrap } from './bootstrap.ts';

/**
 * The preview document. Serve it from a different *site* than the editor (e.g. 127.0.0.1 vs
 * localhost, or a separate registrable domain in production) and embed it with
 * `sandbox="allow-scripts"`: Chromium then runs it in its own renderer process, so a heavy or
 * frozen sketch can never stall the editor's main thread (and vice versa).
 */
export function previewPage(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sketch preview</title>
<style>
  html, body { margin: 0; height: 100%; overflow: hidden; background: transparent; }
  body > canvas, body > main > canvas { display: block; }
  canvas { touch-action: none; }
</style>
<script>(${runtimeBootstrap.toString()})();</script>
</head>
<body></body>
</html>
`;
}

/** Headers the preview page and the vendored libraries must be served with. */
export const PREVIEW_HEADERS: Record<string, string> = {
  // The sandboxed (opaque-origin) document loads module scripts with CORS.
  'access-control-allow-origin': '*',
  'cross-origin-resource-policy': 'cross-origin',
  'x-content-type-options': 'nosniff',
};

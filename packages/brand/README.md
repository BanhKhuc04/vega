# VEGAS logo

The one logo for the whole project: a cut-crystal V with a small star (Vega is a star).

| File | Use |
|---|---|
| `vegas-mark.svg` | the mark, for dark backgrounds (source) |
| `vegas-mark-on-light.svg` | the mark, for light backgrounds (source) |
| `vegas-lockup.svg`, `vegas-lockup-on-light.svg` | mark + the VEGΛS wordmark, for large places |
| `vegas.ico`, `vegas-on-light.ico` | Windows tray/taskbar/window icon, 16–256 px (generated) |
| `vegas-256.png` | the mark as a PNG (generated) |

| `tokens.json` | the design tokens (source): colours for dark and light, type, spacing, timing, the voice states |
| `tokens.css`, `pc-agent/tokens.py` | the tokens for the PC app's page and for the orb (generated: `node packages/brand/tokens.mjs`) |

Under 40 px the little star is left out, so taskbar icons stay clean.

Change the SVGs, then run `node packages/brand/export.mjs` from the repo root. It rewrites the files marked
generated here and `dashboard/public/favicon.svg`, `icon-192.png`, `icon-512.png`, `icon-maskable-512.png`.
After changing the dashboard icons, bump `CACHE` in `dashboard/public/sw.js` so installed copies pick them up.

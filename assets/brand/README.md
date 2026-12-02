# SCALE Engine Brand Assets

This directory contains the initial editable SVG brand assets.

## Files

- `scale-engine-logo.svg` — primary logo with wordmark and tagline.
- `scale-engine-icon.svg` — square icon for GitHub, app surfaces, and CLI integrations.
- `scale-engine-monochrome.svg` — single-color logo for documentation and constrained reproduction.

## Color palette

| Role | Hex |
| --- | --- |
| Forest green | `#1F4D36` |
| Leaf green | `#56B36B` |
| Supporting text | `#42584C` |
| Icon background | `#F6F8F5` |

## Usage notes

- Prefer the icon asset for small square placements such as repository avatars.
- Prefer the primary logo for README headers and project documentation.
- Use the monochrome variant where color reproduction is unavailable.
- SVG wordmarks use live text with common sans-serif fallbacks. Convert text to outlines in a vector editor before print production when exact typography is required.
- Keep the source SVG files as the editable source of truth; export raster derivatives only for surfaces that do not support SVG.

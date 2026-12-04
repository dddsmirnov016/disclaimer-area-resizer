# Agent Guide

This repository contains the Figma plugin **Disclaimer Area Resizer**. The plugin resizes existing disclaimer layers, adds missing SVG disclaimers (auto-picking the best-fitting proportion for the target area), and can duplicate a selected banner into variants for every unique disclaimer asset group.

## Repository And Release Workflow

| Item | Value |
| --- | --- |
| Remote | `origin` |
| Default branch | `main` |
| Local owner path | `/Users/dddsmirnov/Documents/Projects/Razmer diskleymera` |
| Figma entrypoint | `dist/main.js` |
| Figma UI | `src/ui.html` |

After code changes:

```bash
npm run build
npm test
node --check dist/main.js
git add .
git commit -m "short change summary"
git push origin main
```

Do not force-push, amend unrelated commits, commit secrets, or revert user changes unless the user explicitly asks.

## Source Architecture

`src/plugin.ts` is the bundled plugin entrypoint. It wires Figma events, UI messages, success/error reporting, and delegates all behavior to focused modules.

| Path | Responsibility |
| --- | --- |
| `src/core/` | Pure domain logic: shared types, area geometry, presets, preset-to-SVG mapping. |
| `src/figma/` | Figma Plugin API helpers: guards, traversal, layout, banner detection, disclaimer node operations. |
| `src/features/` | User workflows: resize existing, add missing, create all variants. |
| `src/state/` | Selection-to-UI state serialization. |
| `src/ui/` | TypeScript UI runtime (`app.ts`) and message contracts for `src/ui.html`. |
| `src/generatedDisclaimerAssets.ts` | Generated SVG registry; never edit by hand. |
| `copy/ru.yml` | User-facing UI copy (labels, buttons, errors); edit by hand. |
| `src/generatedCopy.ts` | Generated copy module; never edit by hand. |

Each source folder has a local `README.md` with responsibilities and safe-change rules. Read the relevant folder doc before editing that area.

Production builds bundle `src/plugin.ts` to `dist/main.js`.

## Build Pipeline

`npm run build` runs `scripts/build-plugin.mjs`, which:

1. regenerates `src/generatedDisclaimerAssets.ts` from `svg/`;
2. regenerates `src/generatedCopy.ts` and injects `window.UI_COPY` into `src/ui.html` from `copy/ru.yml`;
3. runs TypeScript type checking with `tsc -p tsconfig.json`;
4. bundles `src/ui/app.ts` and injects the script into `src/ui.html`;
5. bundles `src/plugin.ts` to `dist/main.js` with `esbuild`.

`npm run watch` runs the same build script in watch mode for TypeScript imports. If SVG files change, run `npm run build` to regenerate the asset module.

Commit `dist/main.js` after any runtime logic change. Commit `src/generatedDisclaimerAssets.ts` after any SVG or asset generator change. Commit `src/generatedCopy.ts` and the injected `src/ui.html` copy block after any `copy/ru.yml` change.

## Editing UI Copy

User-visible strings (panel labels, button text, validation and success/error messages) live in [`copy/ru.yml`](../copy/ru.yml).

To change copy:

1. Edit `copy/ru.yml` (or ask an LLM to edit that file).
2. Run `npm run build` (or `npm run generate:copy` alone).
3. Restart the plugin in Figma.

Do not edit `src/generatedCopy.ts` or the `window.UI_COPY` block inside `src/ui.html` by hand. Runtime code reads strings through `src/core/copy.ts` (`getCopy`, `formatCopy`).

Template placeholders use `{name}` syntax, for example `{width}`, `{height}`, `{presetLabel}`.

## Figma API Safety Rules

- Keep `manifest.json` pointed at `dist/main.js` and `src/ui.html`.
- Keep `documentAccess: "dynamic-page"` and avoid assumptions about pages that are not currently loaded.
- Guard node capabilities with helpers from `src/figma/nodeGuards.ts` before reading or writing type-specific fields.
- Only set `layoutPositioning = "ABSOLUTE"` through the guarded layout helper.
- Use `figma.createNodeFromSvg` for generated disclaimers and mark them with shared plugin data.
- Preserve shared plugin data namespace and keys: `disclaimerAreaResizer`, `assetKey`, `presetKey`, `generated`, `areaFrameDepth`, `areaHostProperty`.
- Never detach or edit component instances. A disclaimer built into an instance is only switched off through the instance's own boolean property that its layer references (`componentPropertyReferences.visible` → `setProperties`), with a plain visibility override as fallback; the replacement overlay goes into the instance's parent frame (`src/figma/instanceDisclaimer.ts`).
- Do not introduce network access; the manifest currently allows no domains.

## Adding Or Changing Presets And SVG Assets

SVG files live in `svg/`. Figma plugins cannot read local files at runtime, so SVGs are embedded at build time.

To add or update an SVG:

1. Add or edit the file in `svg/`.
2. Run `npm run build`.
3. Verify `src/generatedDisclaimerAssets.ts` changed as expected.
4. Map the asset in `src/core/presets.ts` if a preset should use it.

Each preset maps to an **asset group**, not a single SVG. A group ships several SVG variants with different width:height ratios (filenames `<prefix>-<width>-<height>.svg`); the plugin picks the variant whose ratio is closest to the target area at resize/creation time (`pickBestAssetVariant` in `src/core/presets.ts`), so wide horizontal formats get a single-line variant and narrow/square formats get a more compact, multi-line variant. This keeps the embedded disclaimer text from being stretched.

Current mapping:

| Preset | Label (UI) | Asset group | SVG variants (`svg/<prefix>-*.svg`) |
| --- | --- | --- | --- |
| `medicine_video_7` | Медицина | "Есть противопоказания..." | `med-197-72`, `med-267-81`, `med-571-81`, `med-1000-56` |
| `bad_static_10` | БАД | "Не является лекарством" | `bad-193-47`, `bad-260-57`, `bad-572-28`, `bad-1000-28` |
| `finance_credit_5` | Кредит или заём | "Изучите все условия кредита..." | `credit-198-68`, `credit-265-69`, `credit-575-66`, `credit-1000-45` |
| `finance_custom_10` | Банкротство | "Банкротство влечёт..." | `bancrupt-197-95`, `bancrupt-266-76`, `bancrupt-578-69`, `bancrupt-1000-34` |

Each group now ships four ratio variants: three regular formats plus one ultra-wide variant (`<prefix>-1000-*`) that keeps the disclaimer text readable inside very wide horizontal areas.

Adding a new proportion variant to an existing group only requires dropping another `<prefix>-<width>-<height>.svg` file into `svg/` and running `npm run build`; no code changes are needed as long as the filename keeps the group's prefix.

## Behavior Notes

- Existing disclaimer selection: resize that layer to the selected preset area.
- Only the plugin's own SVGs (flag `generated`; legacy plugin SVGs named «Дисклеймер — <type>» made of vectors only; renamed legacy ones whose direct children are exactly the glyph vectors of the stored type) are ever deleted and regenerated (variant/type swap). A designer's own disclaimer — a frame with live text, a raster image, an instance, a layer bound to component properties — is only resized (children keep their constraints; flat artwork — vectors and/or pictures, e.g. a PNG wrapped in a frame — still scales as a whole). Its type may be changed only when its own wording does not contradict it (live text «Не является лекарством» cannot become «Медицина»; an image without readable text can be re-typed); property-bound layers keep their type.
- Text layers count as disclaimers by name only with legal wording («Не является лекарством», «БАД. Не является лекарственным средством», «Есть противопоказания…», «Изучите (все) условия кредита/займа…», «Процедура банкротства влечёт…», «Банкротство (физических лиц / может) (по)влечь…», or an explicit «дисклеймер/disclaimer/legal»), regardless of non-breaking spaces, line breaks and case. Ad copy such as «Займ до 30 000 ₽», «Банкротство физлиц под ключ», «Банкротство не влечёт потери жилья» or «Условия кредита лучше всех» never does («условия кредита/займа» counts only inside a full legal sentence). The same wording pre-selects the type in the dropdown (`inferAssetKeyFromText`; БАД wording wins over a mentioned contraindication).
- A hand-picked layer the plugin does not recognize must look like a disclaimer: no image/video (except a raster disclaimer strip, a leaf image ≥2.5× wider than tall), ≤35 % of the area basis, blocky frames/groups ≤35 % of its height (bands and vertical lines exempt), not a standard-size block on a non-ad-size layout, and not something that keeping its width would turn from a strip into a block more than twice its height (a logo). Photos, logos and whole nested banners are refused; a plate whose texts are all legal wording is a disclaimer.
- A creative picked on a board (a frame that is not an ad size and holds ≥2 creatives) — named by size, a whole creative (own background + ≥3 texts), or a standard-size block — is treated as a banner (its disclaimer is resized, or one is added and measured against the creative), never resized as a disclaimer itself. Only on boards: a filled text plate inside an ordinary banner never becomes the basis.
- A frame holding two or more separate banners asks to select one banner. A child counts when it carries a disclaimer; is named by an ad size and holds copy (or matches that standard size); or is an unnamed standard-size creative (media + ≥2 texts, or background + ≥3 texts) standing apart from its neighbours. A frame that itself has a standard ad size or carries its own copy (≥2 direct texts that are not size labels — a multi-product creative), children covering the frame, and overlapping or touching children never count as separate unnamed banners (backgrounds, half-pages of two panels, feed cards, product tiles stay one banner).
- Live text disclaimers: all fonts of the layer are loaded before it is edited (`src/figma/textFonts.ts`); a missing font is reported in Russian. The apply flow stays synchronous otherwise.
- After any apply — resize, add, every create-all variant — the disclaimer is fitted against the final area basis (`fitToTargetShare`, several passes for hug-height cards that grow with it). If the legal share is still missed by more than 0.05 pp, the panel shows a warning (message type `warning`) instead of a success. Success and warning messages carry the result layer's id and stay visible while that layer remains selected (Figma fires a late selectionchange after the plugin selects it).
- The panel shows which layer was found («Слой: …») and which frame the percent is measured against («от «…» · W×H» — in add mode the frame the new disclaimer will be measured against, `predictAddMissingAreaFrame`), and asks to double-check disclaimers found only by their name or picked by hand.
- Existing disclaimer selection also auto-selects the dropdown to the best-guess preset (`detectPresetKeyForDisclaimer` in `src/core/presets.ts`): trusts the stored `presetKey` shared plugin data first, otherwise infers from `assetKey`/layer name. Each asset group now maps to exactly one preset, so no percent-proximity logic is needed. The UI only re-applies the guess when the detected node identity actually changes, so it never clobbers an in-progress manual choice for the same node.
- Banner selection without a matching disclaimer: create the mapped SVG disclaimer, choosing the asset group's variant whose proportions best fit the target area (see "Adding Or Changing Presets And SVG Assets").
- `Поверх картинки` unchecked: insert into the detected body/text auto-layout container.
- `Поверх картинки` checked: place at the bottom of the largest visible image-fill area.
- `Создать все типы` checked: duplicate the original banner to the right and add one disclaimer variant per unique asset group.
- Create-all mode must not mutate the original banner.
- Resizing an existing plugin-generated disclaimer to a very different target area re-picks the best-fitting SVG variant for the new size and swaps it in (`replaceGeneratedDisclaimerNode`), instead of stretching the previously chosen variant. The swap keeps the old layer's look (background, glyph fills/opacity — `copyDisclaimerAppearance`) and, for bottom-pinned layers (vertical constraint `MAX`) in the lower half of their frame, its bottom edge (never moving above the frame top). Picking another type for a generated disclaimer swaps in that type's SVG instead of relabelling the old artwork. Layers bound to component properties (e.g. disclaimers inside a main component) are never regenerated — they are resized in place so the binding survives, and switching their type is refused with a clear message (the type is chosen through the component's own layers).
- Percent basis (`resolveDisclaimerAreaBannerFrame`): the nearest **ad unit** above the disclaimer (`walkAdUnitAncestors`) — a frame where the branch holding the disclaimer leads the media (≥25 % of the frame) and a **copy block** sits on one side of that media: a container sibling (e.g. the card's «Bottom»/«Info») with ≥2 visible texts (size labels like «300×250» excluded) whose summed ink is ≥5 % of the frame. The walk stops — and the old rule applies — when the branch is already a complete banner (its own copy over its media) or a neighbour is a banner/card of its own (its own media ≥10 % of it, or its own full background at banner size): holders, feeds, slides, rows, grids and carousels are presentations, not ad units. Loose text layers around a banner (a size label above, a caption below) never count as ad copy. Otherwise the nearest frame with a primary image; otherwise the banner. Adding a disclaimer re-checks the basis with the same rule and fits once, so a second Apply changes nothing.
- Hidden layers are never disclaimer candidates and are never resized: only what is visible is detected, matched or resized (e.g. the three switched-off types left in a detached `Meta` frame are ignored). A banner whose plugin disclaimers are all hidden asks to switch one on instead of adding a second one or guessing another layer (e.g. a headline «Займ…»). A frame named like a disclaimer but led by an image (an image block named «Дисклеймер») is a banner, never the disclaimer.
- Disclaimer built into a component instance (e.g. the library `Meta` overlay on «Product Snippet Old» cards): it is detected like any plugin disclaimer and the panel shows a hint. On apply the plugin places the chosen type's best-fitting SVG right after the outermost instance (same x, width and bottom edge as the built-in layer, styled like it), then switches the built-in layer off via its component property. The percent basis is the ad unit (the whole card), or the nearest editable frame with media outside instances; the overlay remembers that frame as `areaFrameDepth` plus the switched-off property as `areaHostProperty`. Both are trusted only while the overlay still sits right after its host instance, on top of it, with that property still off (`findOverlayHostInstance`); a moved or pasted overlay falls back to the ordinary rule. Re-applying keeps such an overlay's bottom edge on the built-in baseline, and a card that shrinks when the built-in is switched off gets one re-fit pass. Live text disclaimers inside instances, hidden layers, and cards that are themselves instances are refused with a clear message; selecting the instance after replacement points to the overlay.
- With `figma.skipInvisibleInstanceChildren = true`, any property access on a layer hidden inside an instance throws. Never read a built-in disclaimer after switching it off (check the owner instance's `componentProperties` instead), and classify unreadable selections before inspecting them (`isNodeReadable`).

## Testing Expectations

Use TDD for behavior changes. Prefer pure tests for `src/core/` and source-invariant tests for Figma runtime behavior that cannot run outside Figma.

Required checks before commit:

```bash
npm run build
npm test
node --check dist/main.js
git diff --check
```

Manual Figma smoke tests after runtime changes:

- resize an existing disclaimer;
- add a missing body disclaimer;
- add a missing image-overlay disclaimer;
- create all variants from a selected banner;
- test horizontal image-left/image-right and vertical image-top layouts;
- a live text disclaimer (fonts load, size changes), a hug-height product card with «Добавить» (exact share after one click), «Применить» twice on a designer's own disclaimer (it is never replaced), a credit banner with a «Займ…» headline (offers «Добавить»);
- select a «Product Snippet Old» card with a disclaimer built into its `Meta` instance: the panel shows the type, the percent of the whole card and the component hint; apply, re-apply, switch the type and undo — the built-in layer is switched off, the overlay looks like it and stays on the image bottom.

## Local Figma Setup

1. Figma Desktop -> **Plugins -> Development -> Import plugin from manifest...**
2. Select `manifest.json` from the repository root.
3. Run **Plugins -> Development -> Disclaimer Area Resizer**.

After changing runtime or UI files, rebuild and restart the plugin in Figma.

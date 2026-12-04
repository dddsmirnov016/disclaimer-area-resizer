# Figma Runtime Modules

## Responsibilities

`figma/` isolates direct interaction with the Figma Plugin API.

- `nodeGuards.ts` provides capability checks for node operations.
- `pluginData.ts` holds shared plugin-data namespace and key constants.
- `traversal.ts` walks node trees and converts absolute/relative geometry.
- `layout.ts` contains auto-layout, constraints, and child sizing helpers.
- `bannerIndex.ts` builds a single-pass banner index: disclaimer candidates, body container, and visible image areas (including the main image).
- `bannerDetection.ts` finds banner frames and reads body/image targets from the banner index.
- `disclaimerDetection.ts` resolves disclaimer candidates from the banner index and answers selection queries.
- `disclaimerMutation.ts` creates, marks, replaces, and removes disclaimer nodes.
- `disclaimerSvg.ts` prepares and resizes generated SVG disclaimer layers and copies a disclaimer's look onto a regenerated one (`copyDisclaimerAppearance`).
- `textFonts.ts` loads every font of a text layer before it is edited (Figma refuses text layout changes otherwise).
- `instanceDisclaimer.ts` handles disclaimers built into component instances: where an overlay can go (`resolveInstanceDisclaimerHost`), whether replacement is possible (`canReplaceInstanceDisclaimer`), and switching the built-in layer off (`hideInstanceDisclaimer`).

## Safe-change rules

- Guard Figma node capabilities with `in` checks or type guards before reading or writing properties.
- Keep `layoutPositioning = "ABSOLUTE"` guarded by parent auto-layout checks.
- Do not rename shared plugin data keys without a migration plan.
- Keep generated SVG resizing on `resize(...)`; `resizeWithoutConstraints(...)` does not deform SVG children.
- Prefer helper functions here over direct Figma API access in feature modules.
- Build `bannerIndex` once per banner per selection refresh and pass it to detection helpers instead of re-walking the subtree.
- `createDisclaimerNode`/`replaceGeneratedDisclaimerNode` take an already-resolved concrete SVG `variant` (from `pickBestAssetVariant` in `core/presets.ts`) plus the `assetGroupKey` used for naming and shared plugin data; they never choose a variant themselves.
- Matching helpers (`isMatchingDisclaimer`, `isPluginGeneratedDisclaimer`, `isKnownDisclaimerNode`) compare against the asset **group** key/label, not a specific SVG variant, so switching between a group's variants never breaks detection.
- Never mutate nodes inside component instances except a built-in disclaimer's visibility (through its referenced boolean property first). Never touch that node again after hiding it: with `skipInvisibleInstanceChildren` any property access on it throws — verify through the owner instance. Overlays go into the outermost instance's parent, which must be an editable FRAME/COMPONENT inside the area frame — never a page, section, group or another instance.
- `resolveDisclaimerAreaBannerFrame` prefers the nearest ad unit (`walkAdUnitAncestors`: the disclaimer's branch leads the media and a container copy block sits on one side of it; the walk stops at complete banners and at separate banner/card neighbours) and only then the nearest image-led frame. Add regression tests for row/carousel/holder layouts (see `tests/instance-disclaimer.test.mjs`) before loosening these rules. Overlays with a still-valid `areaFrameDepth` (`resolveValidAreaFrameDepth` → `findOverlayHostInstance`: previous sibling instance, overlay on top of it, `areaHostProperty` still off) take precedence; recognized SVG disclaimers inside instances fall back to an editable frame outside instances.
- Hidden layers are never disclaimer candidates (`buildBannerIndex`, `findMatchingDisclaimer`).
- Only `isPluginGeneratedDisclaimer` layers may be deleted/regenerated; never relax it to "has plugin data" — the plugin marks designers' own disclaimers too when it resizes them.
- Text layers match disclaimer names only by legal wording (`hasHeuristicDisclaimerName`); keep bare roots like «займ» for non-text layers only. Do not widen that rule without regression tests for existing layouts.

import { getCopy } from "../core/copy";
import { hasImageOrVideoFill } from "./bannerIndex";
import type { ResizableNode } from "./nodeGuards";
import { visitDescendants } from "./traversal";

/**
 * Whether the layer is flat artwork — vectors and/or pictures without live
 * text or instances (an outlined or raster disclaimer, possibly wrapped in a
 * frame). Such a layer is deformed as a whole when resized.
 */
export function isFlatArtwork(node: SceneNode): boolean {
  let artwork = 0;
  let foreign = false;

  visitDescendants(node, (child) => {
    if (foreign) return;
    if (child.type === "TEXT" || child.type === "INSTANCE") {
      foreign = true;
      return;
    }
    if (
      child.type === "VECTOR" ||
      child.type === "BOOLEAN_OPERATION" ||
      hasImageOrVideoFill(child)
    ) {
      artwork += 1;
    }
  });

  return !foreign && artwork > 0;
}

/**
 * Whether the layer is pure vector artwork (outlined text such as an imported
 * SVG): at least one vector and no live text, instances or images inside.
 * Only such layers may be deformed by rewriting their children's constraints.
 */
export function isVectorArtwork(node: SceneNode): boolean {
  if (hasImageOrVideoFill(node)) return false;
  let vectors = 0;
  let foreign = false;

  visitDescendants(node, (child) => {
    if (foreign) return;
    if (
      child.type === "TEXT" ||
      child.type === "INSTANCE" ||
      hasImageOrVideoFill(child)
    ) {
      foreign = true;
      return;
    }
    if (child.type === "VECTOR" || child.type === "BOOLEAN_OPERATION") {
      vectors += 1;
    }
  });

  return !foreign && vectors > 0;
}

/**
 * Make a generated SVG node stretchable: clip overflow and switch every
 * descendant to SCALE constraints so a root resize deforms the artwork
 * uniformly instead of leaving children pinned to their original positions.
 */
export function prepareSvgNodeForDeformation(node: SceneNode): void {
  if ("clipsContent" in node) {
    try {
      (node as SceneNode & { clipsContent: boolean }).clipsContent = true;
    } catch {
      // Existing SVGs can contain read-only descendants; root resize is still useful.
    }
  }

  visitDescendants(node, (child) => {
    if ("constraints" in child) {
      try {
        (child as SceneNode & { constraints: Constraints }).constraints = {
          horizontal: "SCALE",
          vertical: "SCALE",
        };
      } catch {
        // Keep best-effort preparation from blocking editable root layers.
      }
    }
  });
}

export function resizeSvgNodeToFrame(
  node: ResizableNode,
  width: number,
  height: number
): void {
  prepareSvgNodeForDeformation(node);

  if (!("resize" in node) || typeof node.resize !== "function") {
    throw new Error(getCopy("plugin.errors.disclaimerChangeFailed"));
  }

  (node as ResizableNode & { resize: (w: number, h: number) => void }).resize(
    width,
    height
  );
}

type PaintList = readonly Paint[];
type MutableAppearance = Record<string, unknown>;

const ROOT_APPEARANCE_KEYS = [
  "strokes",
  "strokeWeight",
  "strokeAlign",
  "effects",
  "cornerRadius",
] as const;

interface GlyphStyle {
  fills: PaintList;
  opacity: number;
  blendMode: BlendMode;
}

function withoutBoundVariables(paints: PaintList): PaintList {
  return paints.map((paint) => {
    const { boundVariables: _ignored, ...rest } = paint as Paint & {
      boundVariables?: unknown;
    };
    return rest as Paint;
  });
}

/**
 * Assign paints, falling back to the plain colors when a variable-bound paint
 * cannot be applied to the target (e.g. the variable is not available there).
 */
function assignFills(target: SceneNode, paints: PaintList): void {
  const node = target as unknown as MutableAppearance;
  try {
    node.fills = paints;
  } catch {
    try {
      node.fills = withoutBoundVariables(paints);
    } catch {
      // Keep the target's own fills; appearance copy is best effort.
    }
  }
}

function readGlyphStyle(node: SceneNode): GlyphStyle | null {
  if (!("fills" in node) || !Array.isArray((node as GeometryMixin).fills)) {
    return null;
  }
  const blend = node as SceneNode & { opacity?: number; blendMode?: BlendMode };
  return {
    fills: (node as GeometryMixin).fills as PaintList,
    opacity: typeof blend.opacity === "number" ? blend.opacity : 1,
    blendMode: blend.blendMode ?? "PASS_THROUGH",
  };
}

/** The most common VECTOR style among the source's descendants. */
function findDominantGlyphStyle(source: SceneNode): GlyphStyle | null {
  const counts = new Map<string, { style: GlyphStyle; count: number }>();

  visitDescendants(source, (node) => {
    if (node.type !== "VECTOR") return;
    const style = readGlyphStyle(node);
    if (!style) return;
    const key = JSON.stringify(style);
    const entry = counts.get(key);
    if (entry) {
      entry.count += 1;
    } else {
      counts.set(key, { style, count: 1 });
    }
  });

  let best: { style: GlyphStyle; count: number } | null = null;
  for (const entry of counts.values()) {
    if (!best || entry.count > best.count) {
      best = entry;
    }
  }

  return best ? best.style : null;
}

/**
 * Carry a disclaimer's look over to a freshly generated SVG disclaimer: the
 * root background/strokes/effects/radius and the dominant glyph style (fills,
 * layer opacity, blend mode). Used when an overlay replaces a disclaimer built
 * into a component (light glyphs on a dark band) and when a re-apply swaps the
 * SVG variant, so a designer's styling is never reset to the raw asset colors.
 * Every assignment is best effort: a read-only property never aborts the copy.
 */
export function copyDisclaimerAppearance(
  source: SceneNode,
  target: SceneNode
): void {
  if (source === target) return;

  const sourceProps = source as unknown as MutableAppearance;
  const targetProps = target as unknown as MutableAppearance;

  if (
    "fills" in source &&
    "fills" in target &&
    Array.isArray((source as GeometryMixin).fills)
  ) {
    assignFills(target, (source as GeometryMixin).fills as PaintList);
  }

  for (const key of ROOT_APPEARANCE_KEYS) {
    if (!(key in source) || !(key in target)) continue;
    const value = sourceProps[key];
    if (value === undefined || typeof value === "symbol") continue;
    try {
      targetProps[key] = value;
    } catch {
      // Best effort: keep the target's own value.
    }
  }

  const glyphStyle = findDominantGlyphStyle(source);
  if (!glyphStyle) return;

  visitDescendants(target, (node) => {
    if (node.type !== "VECTOR") return;
    const glyph = node as unknown as MutableAppearance;
    if ("fills" in node) assignFills(node, glyphStyle.fills);
    try {
      glyph.opacity = glyphStyle.opacity;
    } catch {
      // Best effort.
    }
    try {
      glyph.blendMode = glyphStyle.blendMode;
    } catch {
      // Best effort.
    }
  });
}

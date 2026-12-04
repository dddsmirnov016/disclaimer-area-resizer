import { getCopy } from "../core/copy";

/**
 * Figma refuses to change a text layer's layout (e.g. `textAutoResize`) until
 * every font used in it is loaded. Returns a promise that loads them, or
 * `null` when the node is not text or there is nothing to load — so callers
 * only yield to the event loop when they really have to. Throws a Russian
 * error when a font is missing on this machine (the edit cannot succeed).
 */
export function loadFontsForTextEdit(node: SceneNode): Promise<void> | null {
  if (node.type !== "TEXT") return null;
  const text = node as TextNode;

  if (text.hasMissingFont) {
    throw new Error(getCopy("plugin.errors.textDisclaimerMissingFont"));
  }
  if (typeof figma.loadFontAsync !== "function") return null;

  const fonts: FontName[] = [];
  const length = typeof text.characters === "string" ? text.characters.length : 0;
  if (length > 0 && typeof text.getRangeAllFontNames === "function") {
    fonts.push(...text.getRangeAllFontNames(0, length));
  } else if (text.fontName && typeof text.fontName === "object") {
    fonts.push(text.fontName as FontName);
  }
  if (fonts.length === 0) return null;

  return Promise.all(fonts.map((font) => figma.loadFontAsync(font))).then(
    () => undefined
  );
}

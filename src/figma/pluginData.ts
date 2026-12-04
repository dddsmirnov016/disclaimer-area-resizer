export const PLUGIN_DATA_NAMESPACE = "disclaimerAreaResizer";
export const PLUGIN_DATA_ASSET_KEY = "assetKey";
export const PLUGIN_DATA_PRESET_KEY = "presetKey";
/**
 * Set on overlays that replaced a disclaimer built into a component instance:
 * how many parent hops above the overlay the area (percent-basis) frame sits.
 * A relative depth survives duplication, unlike a node id.
 */
export const PLUGIN_DATA_AREA_FRAME_DEPTH_KEY = "areaFrameDepth";

/**
 * Set on the same overlays: the boolean component property of the host
 * instance that switched the built-in disclaimer off. Ties the overlay to its
 * host so a pasted/moved overlay is not mistaken for a replacement.
 */
export const PLUGIN_DATA_AREA_HOST_PROPERTY_KEY = "areaHostProperty";

/**
 * Set to "1" on every SVG disclaimer the plugin creates. Only such layers (or
 * legacy plugin SVGs, see `isPluginGeneratedDisclaimer`) may be deleted and
 * regenerated; a designer's own disclaimer is only ever resized.
 */
export const PLUGIN_DATA_GENERATED_KEY = "generated";

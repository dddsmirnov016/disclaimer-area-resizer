import {
  findOverlayHostInstance,
  isKnownDisclaimerNode,
  isPluginCreatedDisclaimerCandidate,
} from "./disclaimerDetection";
import {
  canInsertChildren,
  findOutermostInstanceAncestor,
  isInsideInstance,
  isResizable,
  isVisibleOnPage,
  type BannerFrame,
} from "./nodeGuards";
import {
  PLUGIN_DATA_AREA_FRAME_DEPTH_KEY,
  PLUGIN_DATA_NAMESPACE,
} from "./pluginData";
import { isSameOrDescendantOf } from "./traversal";

/**
 * Where an overlay for a disclaimer built into a component instance goes:
 * right after the outermost instance, inside that instance's parent.
 */
export interface InstanceDisclaimerHost {
  hostInstance: InstanceNode;
  insertParent: FrameNode | ComponentNode;
}

/**
 * Resolve the host for a disclaimer built into a component instance. The
 * overlay must land in an editable frame: never on a page or section (when
 * the whole banner is an instance), never in a group (children of a group use
 * the group parent's coordinates and ignore constraints), and never inside
 * another instance.
 */
export function resolveInstanceDisclaimerHost(
  node: SceneNode
): InstanceDisclaimerHost | null {
  const hostInstance = findOutermostInstanceAncestor(node);
  if (!hostInstance) return null;

  const parent = hostInstance.parent;
  if (!parent || (parent.type !== "FRAME" && parent.type !== "COMPONENT")) {
    return null;
  }

  const insertParent = parent as FrameNode | ComponentNode;
  // A canvas lock does not stop the Plugin API from inserting; like the other
  // flows, only the selected layer's own lock is refused (by the caller).
  if (isInsideInstance(insertParent) || !canInsertChildren(insertParent)) {
    return null;
  }

  return { hostInstance, insertParent };
}

/**
 * Whether a disclaimer inside a component instance can be replaced by a
 * plugin overlay: it is a visible, plugin-recognized SVG disclaimer (live text
 * stays out of scope), and its overlay would land inside the area frame.
 */
export function canReplaceInstanceDisclaimer(
  node: SceneNode,
  areaFrame: BannerFrame
): boolean {
  if (!isInsideInstance(node) || node.type === "TEXT") return false;
  if (!isResizable(node) || !isVisibleOnPage(node)) return false;
  if (!isKnownDisclaimerNode(node)) return false;

  const host = resolveInstanceDisclaimerHost(node);
  return Boolean(host && isSameOrDescendantOf(host.insertParent, areaFrame));
}

function findInstanceOwningProperty(
  node: SceneNode,
  propertyName: string
): InstanceNode | null {
  let current: BaseNode | null = node.parent;

  while (current && current.type !== "PAGE" && current.type !== "DOCUMENT") {
    if (current.type === "INSTANCE") {
      const instance = current as InstanceNode;
      const property = instance.componentProperties
        ? instance.componentProperties[propertyName]
        : undefined;
      if (property && property.type === "BOOLEAN") {
        return instance;
      }
    }
    current = current.parent;
  }

  return null;
}

/**
 * Switch a built-in disclaimer off. Prefer the component's own boolean
 * property (that is how designers toggle it, and the instance stays a clean
 * library instance); fall back to a plain visibility override. Throws when
 * neither works, leaving the property value as it was.
 *
 * The node must not be touched once it is hidden: with
 * `figma.skipInvisibleInstanceChildren` enabled, any property access on an
 * invisible node inside an instance throws. Success is therefore checked on
 * the (still visible) owner instance, and the direct override is only used
 * while the node is still visible.
 *
 * Returns the boolean property that was switched off, or `null` when a plain
 * visibility override was used.
 */
export function hideInstanceDisclaimer(node: SceneNode): string | null {
  const references = node.componentPropertyReferences;
  const propertyName = references ? references.visible : undefined;
  const owner = propertyName
    ? findInstanceOwningProperty(node, propertyName)
    : null;

  if (owner && propertyName) {
    const previous = owner.componentProperties[propertyName].value;
    try {
      owner.setProperties({ [propertyName]: false });
    } catch {
      // The property could not be changed; the node is still visible, so the
      // direct override below is safe.
      node.visible = false;
      return null;
    }

    const current = owner.componentProperties[propertyName];
    if (current && current.value === false) {
      return propertyName;
    }

    // The property did not take: restore it before reporting the failure.
    try {
      owner.setProperties({ [propertyName]: previous as boolean });
    } catch {
      // Nothing else to restore.
    }
    throw new Error("Built-in disclaimer property did not switch off");
  }

  node.visible = false;
  return null;
}

/**
 * The plugin overlay that replaced this instance's built-in disclaimer: the
 * plugin disclaimer placed right after the instance by
 * `replaceInstanceDisclaimer` that still sits on it.
 */
export function findReplacementOverlayForInstance(
  instance: InstanceNode
): SceneNode | null {
  const parent = instance.parent;
  if (!parent || !("children" in parent)) return null;

  const siblings = (parent as ChildrenMixin).children;
  const next = siblings[siblings.indexOf(instance) + 1];
  if (!next || !isPluginCreatedDisclaimerCandidate(next)) return null;
  if (
    !next.getSharedPluginData(
      PLUGIN_DATA_NAMESPACE,
      PLUGIN_DATA_AREA_FRAME_DEPTH_KEY
    )
  ) {
    return null;
  }

  return findOverlayHostInstance(next) === instance ? next : null;
}

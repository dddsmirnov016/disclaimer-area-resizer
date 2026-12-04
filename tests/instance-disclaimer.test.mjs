import assert from "node:assert/strict";
import test from "node:test";

import { bundleAndImport, loadPlugin, modulePath } from "./helpers/bundle.mjs";
import { loadCopyModule } from "./helpers/copy.mjs";
import {
  linkTree,
  makeFakeFigma,
  makeFakeNode,
  withFakeFigma,
} from "./helpers/fakeFigma.mjs";
import {
  ASSETS,
  BUILT_IN_FILLS,
  BUILT_IN_GLYPH_FILLS,
  BUILT_IN_GLYPH_OPACITY,
  NS,
  PRESETS,
  PROPERTY_KEYS,
  bottomOf,
  percentOf,
  productSnippetWithInstanceDisclaimer,
} from "./helpers/snippetFixture.mjs";

// Disclaimers embedded in a library component instance ("Product Snippet Old"
// cards): the plugin hides the built-in layer through the instance property
// and places its own best-fitting SVG over it, sized against the whole card.

const copyMod = await loadCopyModule();

const state = await bundleAndImport(`
  export { buildState } from ${modulePath("src/state/selectionState.ts")};
`);

const geometry = await bundleAndImport(`
  export { calcReplacementOverlayFrame } from ${modulePath("src/core/geometry.ts")};
`);

const APPLY = {
  type: "apply-resize",
  addTarget: "body",
  createAll: false,
  expectedNodeId: null,
};

const CARD_AREA = 175.5 * 287.5;

function lastOfType(harness, type) {
  return harness.postedMessages.filter((m) => m.type === type).at(-1) ?? null;
}

/**
 * Real Figma refuses any property access on a hidden layer inside an instance
 * while invisible instance children are skipped; tests peek at the fake's raw
 * state instead.
 */
function rawVisible(node) {
  return node._raw.visible;
}

function vectorsOf(node) {
  return (node._children ?? node.children).filter((c) => c.type === "VECTOR");
}

async function applyOnSnippet(presetKey, options = {}) {
  const fixture = productSnippetWithInstanceDisclaimer(options);
  const selection = options.select ? options.select(fixture) : fixture.card;
  const { figma, harness } = makeFakeFigma({ selection: [selection] });
  const plugin = await loadPlugin(figma);
  plugin.sendFromUi({ ...APPLY, presetKey });
  return { ...fixture, figma, harness, plugin };
}

function overlayOf(fixture) {
  return fixture.wrapper._children.find(
    (child) => child !== fixture.top && child !== fixture.meta
  );
}

// ── geometry ────────────────────────────────────────────────────────────────

test("replacement overlay keeps the source x/width and bottom edge", () => {
  const frame = geometry.calcReplacementOverlayFrame(175.5, 287.5, 7, {
    x: 4,
    y: 129.5,
    width: 167.5,
    height: 42,
  });

  assert.equal(frame.x, 4);
  assert.equal(frame.width, 167.5);
  assert.ok(Math.abs(frame.height - (CARD_AREA * 0.07) / 167.5) < 1e-9);
  assert.ok(Math.abs(frame.y + frame.height - 171.5) < 1e-9);
});

// ── selection state ─────────────────────────────────────────────────────────

const SELECTIONS = {
  card: (f) => f.card,
  "image block": (f) => f.wrapper,
  "Meta instance": (f) => f.meta,
  "built-in disclaimer": (f) => f.builtIn,
  "glyph inside the built-in": (f) => f.glyph,
};

for (const [label, pick] of Object.entries(SELECTIONS)) {
  test(`buildState recognizes the instance disclaimer when the ${label} is selected`, async () => {
    const fixture = productSnippetWithInstanceDisclaimer();
    const { figma } = makeFakeFigma({ skipInvisibleInstanceChildren: true });

    const result = await withFakeFigma(figma, () =>
      state.buildState([pick(fixture)])
    );

    assert.equal(result.type, "ready", result.error);
    assert.equal(result.info.mode, "resize-existing");
    assert.equal(result.info.disclaimerName, `Дисклеймер — ${ASSETS.medicine}`);
    assert.equal(result.info.bannerName, "Product Snippet Old");
    assert.equal(result.info.bannerWidth, 175.5);
    assert.equal(result.info.bannerHeight, 287.5);
    assert.equal(result.info.currentPercent, 13.94);
    assert.equal(result.info.detectedPresetKey, PRESETS.medicine);
    assert.equal(result.info.replacesInstanceDisclaimer, true);
  });
}

test("buildState explains a hidden built-in disclaimer instead of touching it", async () => {
  const fixture = productSnippetWithInstanceDisclaimer();
  const { figma } = makeFakeFigma({ skipInvisibleInstanceChildren: true });

  const result = await withFakeFigma(figma, () =>
    state.buildState([fixture.builtIns.bad])
  );

  assert.equal(result.type, "invalid");
  assert.equal(result.error, copyMod.getCopy("plugin.errors.hiddenLayer"));
});

test("selecting a hidden built-in disclaimer in the running plugin posts a clear state and Apply refuses", async () => {
  const fixture = productSnippetWithInstanceDisclaimer();
  const { figma, harness } = makeFakeFigma({ selection: [fixture.card] });
  const plugin = await loadPlugin(figma);

  figma.currentPage.selection = [fixture.builtIns.bad];
  plugin.fireSelectionChange();
  const posted = harness.postedMessages.at(-1);
  assert.equal(posted.type, "invalid");
  assert.equal(posted.error, copyMod.getCopy("plugin.errors.hiddenLayer"));

  plugin.sendFromUi({ ...APPLY, presetKey: PRESETS.medicine });
  assert.equal(lastOfType(harness, "error").message, copyMod.getCopy("plugin.errors.hiddenLayer"));
  assert.equal(harness.createdNodes.length, 0);
});

test("a hidden non-disclaimer layer inside an instance gets the neutral hidden-layer message", async () => {
  const fixture = productSnippetWithInstanceDisclaimer();
  const icon = makeFakeNode({ name: "Icon", type: "RECTANGLE", width: 12, height: 12 });
  const badge = makeFakeNode({
    name: "Badge",
    type: "INSTANCE",
    width: 24,
    height: 24,
    x: 140,
    y: 8,
    visible: false,
    children: [icon],
  });
  fixture.card._children.push(badge);
  linkTree(fixture.card);
  const { figma } = makeFakeFigma({ skipInvisibleInstanceChildren: true });

  const result = await withFakeFigma(figma, () => state.buildState([icon]));

  assert.equal(result.type, "invalid");
  assert.equal(result.error, copyMod.getCopy("plugin.errors.hiddenLayer"));
  assert.doesNotMatch(result.error, /компонент/, "never claims a component switched it off");
});

test("buildState keeps refusing when the whole card is a component instance", async () => {
  const fixture = productSnippetWithInstanceDisclaimer({ cardIsInstance: true });
  const { figma } = makeFakeFigma({ skipInvisibleInstanceChildren: true });

  const result = await withFakeFigma(figma, () =>
    state.buildState([fixture.card])
  );

  assert.equal(result.type, "invalid");
  assert.equal(result.error, copyMod.getCopy("plugin.errors.instanceOverride"));
});

test("a live text disclaimer inside an instance is still refused", async () => {
  const fixture = productSnippetWithInstanceDisclaimer();
  const { figma } = makeFakeFigma({ skipInvisibleInstanceChildren: true });
  const textDisclaimer = makeFakeNode({
    name: "Дисклеймер — " + ASSETS.bad,
    type: "TEXT",
    width: 150,
    height: 20,
    pluginData: { [`${NS}:assetKey`]: ASSETS.bad },
  });
  fixture.builtIn._raw.visible = false;
  fixture.meta._children.push(textDisclaimer);
  textDisclaimer.parent = fixture.meta;

  const result = await withFakeFigma(figma, () =>
    state.buildState([textDisclaimer])
  );

  assert.equal(result.type, "invalid");
  assert.equal(result.error, copyMod.getCopy("plugin.errors.instanceOverride"));
});

test("an ordinary (non-instance) banner keeps its image-frame area basis", async () => {
  const image = makeFakeNode({
    name: "Image",
    type: "RECTANGLE",
    width: 300,
    height: 250,
    fills: [{ type: "IMAGE" }],
  });
  const disclaimer = makeFakeNode({
    name: "Дисклеймер — " + ASSETS.bad,
    type: "FRAME",
    width: 280,
    height: 20,
    x: 10,
    y: 225,
    pluginData: { [`${NS}:assetKey`]: ASSETS.bad, [`${NS}:presetKey`]: PRESETS.bad },
  });
  const banner = makeFakeNode({
    name: "Banner",
    type: "FRAME",
    width: 300,
    height: 250,
    children: [image, disclaimer],
  });
  const label = makeFakeNode({ name: "300×250", type: "TEXT", width: 80, height: 16, y: 256 });
  const note = makeFakeNode({ name: "Статика", type: "TEXT", width: 80, height: 16, y: 274 });
  const holder = makeFakeNode({
    name: "Holder",
    type: "FRAME",
    width: 300,
    height: 292,
    layoutMode: "VERTICAL",
    children: [banner, label, note],
  });
  const page = makeFakeNode({ name: "Page", type: "PAGE", children: [holder] });
  linkTree(page);
  const { figma } = makeFakeFigma({ skipInvisibleInstanceChildren: true });

  const result = await withFakeFigma(figma, () => state.buildState([holder]));

  assert.equal(result.type, "ready", result.error);
  assert.equal(result.info.bannerName, "Banner");
  assert.equal(result.info.bannerWidth, 300);
  assert.equal(result.info.bannerHeight, 250);
  assert.equal(result.info.replacesInstanceDisclaimer, false);
});

// ── apply: replace the built-in with a plugin overlay ───────────────────────

test("apply hides the built-in disclaimer and adds a matching overlay sized to 7 % of the card", async () => {
  const f = await applyOnSnippet(PRESETS.medicine);

  assert.equal(lastOfType(f.harness, "error"), null);
  const overlay = overlayOf(f);
  assert.ok(overlay, "an overlay is placed next to the instance");
  assert.equal(f.wrapper._children.indexOf(overlay), f.wrapper._children.indexOf(f.meta) + 1);
  assert.equal(overlay.layoutPositioning, "ABSOLUTE");
  assert.equal(overlay.name, `Дисклеймер — ${ASSETS.medicine}`);
  assert.equal(overlay.getSharedPluginData(NS, "assetKey"), ASSETS.medicine);
  assert.equal(overlay.getSharedPluginData(NS, "presetKey"), PRESETS.medicine);
  assert.equal(overlay.getSharedPluginData(NS, "areaFrameDepth"), "2");
  assert.equal(overlay.x, 4);
  assert.equal(overlay.width, 167.5);
  assert.ok(Math.abs(bottomOf(overlay) - 171.5) < 1e-6);
  assert.ok(Math.abs(percentOf(overlay, f.card) - 7) < 0.01);
  assert.deepEqual(overlay.constraints, { horizontal: "STRETCH", vertical: "MAX" });

  assert.equal(rawVisible(f.builtIn), false);
  assert.equal(f.meta.componentProperties[PROPERTY_KEYS.medicine].value, false);

  assert.deepEqual(overlay.fills, BUILT_IN_FILLS);
  assert.ok(vectorsOf(overlay).length > 0);
  for (const glyph of vectorsOf(overlay)) {
    assert.deepEqual(glyph.fills, BUILT_IN_GLYPH_FILLS);
    assert.equal(glyph.opacity, BUILT_IN_GLYPH_OPACITY);
  }

  assert.equal(f.figma.currentPage.selection[0], overlay);
  assert.match(lastOfType(f.harness, "success").message, /7\s?%/);
  assert.equal(f.harness.createdNodes.filter((n) => !n.removed).length, 1);

  const finalState = lastOfType(f.harness, "ready");
  assert.equal(finalState.info.mode, "resize-existing");
  assert.equal(finalState.info.bannerWidth, 175.5);
  assert.equal(finalState.info.bannerHeight, 287.5);
  assert.equal(finalState.info.currentPercent, 7);
  assert.equal(finalState.info.replacesInstanceDisclaimer, false);
});

test("apply with another type replaces the built-in with the chosen type", async () => {
  const f = await applyOnSnippet(PRESETS.bad);

  const overlay = overlayOf(f);
  assert.ok(overlay);
  assert.equal(overlay.getSharedPluginData(NS, "assetKey"), ASSETS.bad);
  assert.equal(overlay.name, `Дисклеймер — ${ASSETS.bad}`);
  assert.ok(Math.abs(percentOf(overlay, f.card) - 10) < 0.01);
  assert.equal(rawVisible(f.builtIn), false);
});

test("apply works the same when the built-in layer itself is selected", async () => {
  const f = await applyOnSnippet(PRESETS.medicine, { select: (fx) => fx.builtIn });

  const overlay = overlayOf(f);
  assert.ok(overlay);
  assert.ok(Math.abs(percentOf(overlay, f.card) - 7) < 0.01);
  assert.equal(rawVisible(f.builtIn), false);
});

test("after replacement the overlay is the only disclaimer and the card stays the area basis", async () => {
  const f = await applyOnSnippet(PRESETS.medicine);
  const overlay = overlayOf(f);

  for (const target of [f.card, f.wrapper, overlay, vectorsOf(overlay)[0]]) {
    f.figma.currentPage.selection = [target];
    f.plugin.sendFromUi({ type: "request-state" });
    const ready = f.harness.postedMessages.at(-1);
    assert.equal(ready.type, "ready", `${target.name}: ${ready.error}`);
    assert.equal(ready.info.disclaimerName, overlay.name);
    assert.equal(ready.info.bannerWidth, 175.5);
    assert.equal(ready.info.bannerHeight, 287.5);
    assert.equal(ready.info.currentPercent, 7);
  }
});

test("re-applying keeps the overlay look and its bottom edge, also when switching type", async () => {
  const f = await applyOnSnippet(PRESETS.medicine);

  f.figma.currentPage.selection = [f.card];
  f.plugin.sendFromUi({ type: "request-state" });
  f.plugin.sendFromUi({ ...APPLY, presetKey: PRESETS.bad });

  assert.equal(lastOfType(f.harness, "error"), null);
  const overlays = f.wrapper._children.filter(
    (child) => child !== f.top && child !== f.meta
  );
  assert.equal(overlays.length, 1, "the previous overlay is replaced, not duplicated");
  const overlay = overlays[0];
  assert.equal(overlay.getSharedPluginData(NS, "assetKey"), ASSETS.bad);
  assert.equal(overlay.name, `Дисклеймер — ${ASSETS.bad}`);
  assert.equal(overlay.getSharedPluginData(NS, "areaFrameDepth"), "2");
  assert.ok(Math.abs(percentOf(overlay, f.card) - 10) < 0.01);
  assert.ok(Math.abs(bottomOf(overlay) - 171.5) < 1e-6, "grows upwards from the image bottom");
  assert.equal(overlay.layoutPositioning, "ABSOLUTE");
  assert.deepEqual(overlay.fills, BUILT_IN_FILLS);
  for (const glyph of vectorsOf(overlay)) {
    assert.deepEqual(glyph.fills, BUILT_IN_GLYPH_FILLS);
    assert.equal(glyph.opacity, BUILT_IN_GLYPH_OPACITY);
  }
  assert.equal(overlay.getSharedPluginData(NS, "areaHostProperty"), PROPERTY_KEYS.medicine);

  f.figma.currentPage.selection = [f.meta];
  f.plugin.sendFromUi({ type: "request-state" });
  assert.equal(
    f.harness.postedMessages.at(-1).error,
    copyMod.getCopy("plugin.errors.instanceDisclaimerReplaced"),
    "the regenerated overlay still counts as the instance's replacement"
  );
});

test("a failed hide removes the overlay and leaves the built-in untouched", async () => {
  const fixture = productSnippetWithInstanceDisclaimer();
  fixture.meta.setProperties = () => {
    throw new Error("in setProperties: internal 0xBAD");
  };
  Object.defineProperty(fixture.builtIn, "visible", {
    get: () => true,
    set: () => {
      throw new Error("in set_visible: internal 0xBAD");
    },
    configurable: true,
  });
  const { figma, harness } = makeFakeFigma({ selection: [fixture.card] });
  const plugin = await loadPlugin(figma);

  plugin.sendFromUi({ ...APPLY, presetKey: PRESETS.medicine });

  const error = lastOfType(harness, "error");
  assert.ok(error, "an error is reported");
  assert.equal(error.message, copyMod.getCopy("plugin.errors.instanceDisclaimerReplaceFailed"));
  assert.equal(overlayOf(fixture), undefined);
  assert.equal(fixture.builtIn.visible, true);
  assert.ok(harness.createdNodes.every((node) => node.removed));
});

test("apply refuses and creates nothing when the whole card is an instance", async () => {
  const f = await applyOnSnippet(PRESETS.medicine, { cardIsInstance: true });

  assert.equal(lastOfType(f.harness, "error").message, copyMod.getCopy("plugin.errors.instanceOverride"));
  assert.equal(f.harness.createdNodes.length, 0);
  assert.equal(rawVisible(f.builtIn), true);
  assert.equal(f.section._children.length, 1);
});

test("selecting the Meta instance after replacement points to the overlay instead of suggesting a detach", async () => {
  const f = await applyOnSnippet(PRESETS.medicine);

  f.figma.currentPage.selection = [f.meta];
  f.plugin.sendFromUi({ type: "request-state" });

  const last = f.harness.postedMessages.at(-1);
  assert.equal(last.type, "invalid");
  assert.equal(last.feedbackTone, "info");
  assert.equal(last.error, copyMod.getCopy("plugin.errors.instanceDisclaimerReplaced"));
});

// ── review regressions ──────────────────────────────────────────────────────

function cardWithImageInsideInstance() {
  const fixture = productSnippetWithInstanceDisclaimer();
  // Image block becomes one instance holding both the photo and Meta.
  const imageBlock = makeFakeNode({
    id: "2087:90001",
    name: "Image block",
    type: "INSTANCE",
    width: 175.5,
    height: 171.5,
    layoutMode: "HORIZONTAL",
    componentProperties: {},
    children: [fixture.top, fixture.meta],
  });
  fixture.card._children = [imageBlock, fixture.bottom];
  const feed = makeFakeNode({
    name: "Feed",
    type: "FRAME",
    width: 800,
    height: 600,
    x: 10,
    y: 10,
    children: [fixture.card],
  });
  fixture.section._children = [feed];
  linkTree(fixture.page);
  return { ...fixture, imageBlock, feed };
}

test("an image inside the outer instance still measures against the card, not the surrounding feed", async () => {
  const f = cardWithImageInsideInstance();
  const { figma, harness } = makeFakeFigma({ selection: [f.builtIn] });
  const plugin = await loadPlugin(figma);

  const initial = harness.postedMessages.at(-1);
  assert.equal(initial.type, "ready", initial.error);
  assert.equal(initial.info.bannerWidth, 175.5);
  assert.equal(initial.info.bannerHeight, 287.5);
  assert.equal(initial.info.replacesInstanceDisclaimer, true);

  plugin.sendFromUi({ ...APPLY, presetKey: PRESETS.medicine });

  assert.equal(lastOfType(harness, "error"), null);
  const overlay = figma.currentPage.selection[0];
  assert.equal(overlay.parent, f.card, "overlay goes into the card, next to the outer instance");
  assert.equal(f.card._children.indexOf(overlay), f.card._children.indexOf(f.imageBlock) + 1);
  assert.equal(overlay.getSharedPluginData(NS, "areaFrameDepth"), "1");
  assert.ok(Math.abs(percentOf(overlay, f.card) - 7) < 0.01);
  assert.ok(Math.abs(bottomOf(overlay) - 171.5) < 1e-6);
  assert.equal(lastOfType(harness, "ready").info.currentPercent, 7);
});

test("a pasted overlay with a stale area marker keeps the ordinary banner basis", async () => {
  const image = makeFakeNode({ name: "Image", type: "RECTANGLE", width: 300, height: 250, fills: [{ type: "IMAGE" }] });
  const overlay = makeFakeNode({
    name: "Дисклеймер — " + ASSETS.bad,
    type: "FRAME",
    width: 280,
    height: 20,
    x: 10,
    y: 228,
    pluginData: {
      [`${NS}:assetKey`]: ASSETS.bad,
      [`${NS}:presetKey`]: PRESETS.bad,
      [`${NS}:areaFrameDepth`]: "2",
    },
  });
  const banner = makeFakeNode({ name: "Banner", type: "FRAME", width: 300, height: 250, children: [image, overlay] });
  const label = makeFakeNode({ name: "300×250", type: "TEXT", width: 80, height: 16, y: 256 });
  const note = makeFakeNode({ name: "Статика", type: "TEXT", width: 80, height: 16, y: 274 });
  const holder = makeFakeNode({
    name: "Holder",
    type: "FRAME",
    width: 300,
    height: 292,
    layoutMode: "VERTICAL",
    children: [banner, label, note],
  });
  linkTree(makeFakeNode({ name: "Page", type: "PAGE", children: [holder] }));
  const { figma } = makeFakeFigma({ skipInvisibleInstanceChildren: true });

  for (const selected of [holder, overlay]) {
    const result = await withFakeFigma(figma, () => state.buildState([selected]));
    assert.equal(result.type, "ready", result.error);
    assert.equal(result.info.bannerName, "Banner");
    assert.equal(result.info.bannerHeight, 250);
  }
});

test("re-applying a bottom-pinned overlay that sits at the top keeps its top edge", async () => {
  const overlay = makeFakeNode({
    name: "Дисклеймер — " + ASSETS.bad,
    type: "FRAME",
    width: 300,
    height: 10,
    x: 0,
    y: 20,
    constraints: { horizontal: "STRETCH", vertical: "MAX" },
    pluginData: { [`${NS}:assetKey`]: ASSETS.bad, [`${NS}:presetKey`]: PRESETS.bad, [`${NS}:generated`]: "1" },
  });
  const banner = makeFakeNode({ name: "Banner", type: "FRAME", width: 300, height: 250, children: [overlay] });
  linkTree(makeFakeNode({ name: "Page", type: "PAGE", children: [banner] }));
  const { figma, harness } = makeFakeFigma({ selection: [banner] });
  const plugin = await loadPlugin(figma);

  plugin.sendFromUi({ ...APPLY, presetKey: PRESETS.bad });

  assert.equal(lastOfType(harness, "error"), null);
  const replacement = figma.currentPage.selection[0];
  assert.notEqual(replacement, overlay);
  assert.equal(replacement.y, 20, "keeps its top edge instead of growing upwards");
  assert.ok(Math.abs(replacement.height - 25) < 1e-9);
});

function boundMedicineDisclaimerInMainComponent() {
  const disclaimer = makeFakeNode({
    name: "Дисклеймер — " + ASSETS.medicine,
    type: "FRAME",
    width: 199,
    height: 42,
    y: 238,
    componentPropertyReferences: { visible: PROPERTY_KEYS.medicine },
    pluginData: { [`${NS}:assetKey`]: ASSETS.medicine, [`${NS}:presetKey`]: PRESETS.medicine },
  });
  const component = makeFakeNode({
    name: "State=ADS · Disclaimer",
    type: "COMPONENT",
    width: 199,
    height: 280,
    children: [disclaimer],
  });
  linkTree(makeFakeNode({ name: "Page", type: "PAGE", children: [component] }));
  return { disclaimer, component };
}

test("a disclaimer bound to a component property is resized in place, never regenerated", async () => {
  const { disclaimer, component } = boundMedicineDisclaimerInMainComponent();
  const { figma, harness } = makeFakeFigma({ selection: [disclaimer] });
  const plugin = await loadPlugin(figma);

  plugin.sendFromUi({ ...APPLY, presetKey: PRESETS.medicine });

  assert.equal(lastOfType(harness, "error"), null);
  assert.equal(harness.createdNodes.length, 0, "no SVG is regenerated");
  assert.equal(disclaimer.removed, false);
  assert.equal(disclaimer.parent, component);
  assert.ok(Math.abs(percentOf(disclaimer, component) - 7) < 0.01);
});

test("switching the type of a property-bound disclaimer is refused instead of relabelling its artwork", async () => {
  const { disclaimer } = boundMedicineDisclaimerInMainComponent();
  const { figma, harness } = makeFakeFigma({ selection: [disclaimer] });
  const plugin = await loadPlugin(figma);

  plugin.sendFromUi({ ...APPLY, presetKey: PRESETS.bad });

  assert.equal(lastOfType(harness, "error").message, copyMod.getCopy("plugin.errors.boundDisclaimerTypeChange"));
  assert.equal(disclaimer.height, 42);
  assert.equal(disclaimer.getSharedPluginData(NS, "assetKey"), ASSETS.medicine);
  assert.equal(harness.createdNodes.length, 0);
});

// ── UI hint ─────────────────────────────────────────────────────────────────

const { mountUi, readyResizeState } = await import("./helpers/uiHarness.mjs");
const { buildSamplePresets } = await import("./helpers/copy.mjs");

function isShown(box) {
  return box.classList.contains("visible");
}

test("UI shows the component hint for an instance disclaimer and hides it otherwise", async () => {
  const presets = buildSamplePresets(copyMod.COPY);
  const ui = await mountUi();
  const hint = copyMod.COPY.ui.hints.instanceDisclaimer;

  ui.send(readyResizeState(presets, { replacesInstanceDisclaimer: true }));
  assert.equal(isShown(ui.elements.infoMsg), true);
  assert.equal(ui.elements.infoMsg.textContent, hint);
  assert.equal(ui.elements.applyBtn.disabled, false);

  ui.send(readyResizeState(presets, { replacesInstanceDisclaimer: false }));
  assert.equal(isShown(ui.elements.infoMsg), false);
  ui.close();
});

test("UI keeps the success message after apply and restores the hint on preset change", async () => {
  const presets = buildSamplePresets(copyMod.COPY);
  const ui = await mountUi();
  const hint = copyMod.COPY.ui.hints.instanceDisclaimer;

  ui.send(readyResizeState(presets, { replacesInstanceDisclaimer: true }));
  ui.send({ type: "success", message: "Применили: 167,5×21,09 px — 7 % площади баннера" });
  ui.send(readyResizeState(presets, { replacesInstanceDisclaimer: true }));
  assert.equal(isShown(ui.elements.successMsg), true);
  assert.equal(isShown(ui.elements.infoMsg), false);

  ui.elements.presetSelect.value = Object.keys(presets)[1];
  ui.elements.presetSelect.dispatchEvent(new ui.window.Event("change"));
  assert.equal(isShown(ui.elements.successMsg), false);
  assert.equal(isShown(ui.elements.infoMsg), true);
  assert.equal(ui.elements.infoMsg.textContent, hint);
  ui.close();
});

// ── review round 2 regressions ──────────────────────────────────────────────

test("re-applying another type in a tall card keeps the overlay on the image bottom", async () => {
  const f = cardWithImageInsideInstance();
  f.bottom.height = 300;
  f.card.height = 471.5;
  const { figma, harness } = makeFakeFigma({ selection: [f.card] });
  const plugin = await loadPlugin(figma);

  plugin.sendFromUi({ ...APPLY, presetKey: PRESETS.medicine });
  assert.ok(Math.abs(bottomOf(figma.currentPage.selection[0]) - 171.5) < 1e-6);

  for (const presetKey of [PRESETS.bankruptcy, PRESETS.medicine]) {
    figma.currentPage.selection = [f.card];
    plugin.sendFromUi({ type: "request-state" });
    plugin.sendFromUi({ ...APPLY, presetKey });
    assert.equal(lastOfType(harness, "error"), null);
    const overlay = figma.currentPage.selection[0];
    assert.ok(Math.abs(bottomOf(overlay) - 171.5) < 1e-6, `${presetKey}: bottom ${bottomOf(overlay)}`);
    assert.equal(overlay.getSharedPluginData(NS, "areaFrameDepth"), "1");
  }
});

test("a card that shrinks when the built-in is switched off still gets the target share", async () => {
  const fixture = productSnippetWithInstanceDisclaimer();
  const setProperties = fixture.meta.setProperties;
  fixture.meta.setProperties = (props) => {
    setProperties(props);
    fixture.card.height -= 42; // in-flow built-in collapsing in a hug card
  };
  const { figma, harness } = makeFakeFigma({ selection: [fixture.card] });
  const plugin = await loadPlugin(figma);

  plugin.sendFromUi({ ...APPLY, presetKey: PRESETS.medicine });

  const overlay = figma.currentPage.selection[0];
  assert.ok(Math.abs(percentOf(overlay, fixture.card) - 7) < 0.01);
  assert.ok(Math.abs(bottomOf(overlay) - 171.5) < 1e-6);
  assert.match(lastOfType(harness, "success").message, /7\s?%/);
});

test("a locked image block does not block the replacement", async () => {
  const fixture = productSnippetWithInstanceDisclaimer();
  fixture.wrapper.locked = true;
  const { figma, harness } = makeFakeFigma({ selection: [fixture.card] });
  const plugin = await loadPlugin(figma);

  const initial = harness.postedMessages.at(-1);
  assert.equal(initial.type, "ready", initial.error);
  assert.equal(initial.info.replacesInstanceDisclaimer, true);

  plugin.sendFromUi({ ...APPLY, presetKey: PRESETS.medicine });
  assert.equal(lastOfType(harness, "error"), null);
  assert.equal(rawVisible(fixture.builtIn), false);
});

for (const withHostProperty of [true, false]) {
test(`an overlay pasted after an unrelated logo instance keeps the ordinary banner basis (${withHostProperty ? "with" : "without"} host property)`, async () => {
  const image = makeFakeNode({ name: "Image", type: "RECTANGLE", width: 300, height: 250, fills: [{ type: "IMAGE" }] });
  const logo = makeFakeNode({ name: "Logo", type: "INSTANCE", width: 40, height: 20, x: 250, y: 10, componentProperties: {} });
  const overlay = makeFakeNode({
    name: "Дисклеймер — " + ASSETS.bad,
    type: "FRAME",
    width: 280,
    height: 20,
    x: 10,
    y: 228,
    pluginData: {
      [`${NS}:assetKey`]: ASSETS.bad,
      [`${NS}:presetKey`]: PRESETS.bad,
      [`${NS}:areaFrameDepth`]: "2",
      ...(withHostProperty ? { [`${NS}:areaHostProperty`]: PROPERTY_KEYS.bad } : {}),
    },
  });
  const banner = makeFakeNode({ name: "Banner", type: "FRAME", width: 300, height: 250, children: [image, logo, overlay] });
  const label = makeFakeNode({ name: "300×250", type: "TEXT", width: 80, height: 16, y: 256 });
  const note = makeFakeNode({ name: "Статика", type: "TEXT", width: 80, height: 16, y: 274 });
  const holder = makeFakeNode({
    name: "Holder",
    type: "FRAME",
    width: 300,
    height: 292,
    layoutMode: "VERTICAL",
    children: [banner, label, note],
  });
  linkTree(makeFakeNode({ name: "Page", type: "PAGE", children: [holder] }));
  const { figma } = makeFakeFigma({ skipInvisibleInstanceChildren: true });

  for (const selected of [holder, overlay]) {
    const result = await withFakeFigma(figma, () => state.buildState([selected]));
    assert.equal(result.type, "ready", result.error);
    assert.equal(result.info.bannerName, "Banner");
    assert.equal(result.info.bannerHeight, 250);
  }
});
}

test("without ad copy the image card outside the instance is the basis, so replacement stays possible", async () => {
  const f = cardWithImageInsideInstance();
  const info = f.bottom._children[0];
  info._children = [info._children[0]]; // only one text layer left
  linkTree(f.page);
  const { figma, harness } = makeFakeFigma({ selection: [f.card] });
  const plugin = await loadPlugin(figma);

  const initial = harness.postedMessages.at(-1);
  assert.equal(initial.type, "ready", initial.error);
  assert.equal(initial.info.bannerName, "Product Snippet Old");
  assert.equal(initial.info.replacesInstanceDisclaimer, true);

  plugin.sendFromUi({ ...APPLY, presetKey: PRESETS.medicine });
  assert.equal(lastOfType(harness, "error"), null);
  assert.ok(Math.abs(percentOf(figma.currentPage.selection[0], f.card) - 7) < 0.01);
});

// ── detached component (user report: Mf2OoXk9UJ0Rq8eDVpvpC5, node 3:1061) ───

for (const [label, pick] of Object.entries(SELECTIONS)) {
  if (label === "Meta instance") continue;
  test(`after detaching Meta the visible disclaimer is still found when the ${label} is selected`, async () => {
    const fixture = productSnippetWithInstanceDisclaimer({ metaDetached: true });
    const { figma } = makeFakeFigma({ skipInvisibleInstanceChildren: true });

    const result = await withFakeFigma(figma, () => state.buildState([pick(fixture)]));

    assert.equal(result.type, "ready", result.error);
    assert.equal(result.info.mode, "resize-existing");
    assert.equal(result.info.disclaimerName, `Дисклеймер — ${ASSETS.medicine}`);
    assert.equal(result.info.bannerName, "Product Snippet Old");
    assert.equal(result.info.bannerWidth, 175.5);
    assert.equal(result.info.bannerHeight, 287.5);
    assert.equal(result.info.currentPercent, 13.94);
    assert.equal(result.info.detectedPresetKey, PRESETS.medicine);
    assert.equal(result.info.replacesInstanceDisclaimer, false);
  });
}

test("after detaching Meta, apply regenerates the disclaimer in place at 7 % of the whole card", async () => {
  const fixture = productSnippetWithInstanceDisclaimer({ metaDetached: true });
  const { figma, harness } = makeFakeFigma({ selection: [fixture.builtIn] });
  const plugin = await loadPlugin(figma);

  plugin.sendFromUi({ ...APPLY, presetKey: PRESETS.medicine });

  assert.equal(lastOfType(harness, "error"), null);
  const regenerated = figma.currentPage.selection[0];
  assert.equal(regenerated.parent, fixture.meta, "stays in the detached Meta frame");
  assert.equal(regenerated.width, 167.5);
  // Previously measured against the image block: 167.5 × 12.58 (7 % of 175.5 × 171.5).
  assert.ok(Math.abs(regenerated.height - (CARD_AREA * 0.07) / 167.5) < 1e-6);
  assert.ok(Math.abs(percentOf(regenerated, fixture.card) - 7) < 0.01);
  assert.deepEqual(regenerated.fills, BUILT_IN_FILLS);
  for (const glyph of vectorsOf(regenerated)) {
    assert.deepEqual(glyph.fills, BUILT_IN_GLYPH_FILLS);
    assert.equal(glyph.opacity, BUILT_IN_GLYPH_OPACITY);
  }
  for (const type of ["bad", "credit", "bankruptcy"]) {
    assert.equal(fixture.builtIns[type].removed, false);
    assert.equal(rawVisible(fixture.builtIns[type]), false);
    assert.equal(fixture.builtIns[type].height, 42, `${type} stays untouched`);
  }
  assert.equal(lastOfType(harness, "ready").info.currentPercent, 7);
});

test("a banner whose only plugin disclaimer is hidden asks to switch it on and never touches the hidden layer", async () => {
  const image = makeFakeNode({ name: "Image", type: "RECTANGLE", width: 300, height: 250, fills: [{ type: "IMAGE" }] });
  const hidden = makeFakeNode({
    name: "Дисклеймер — " + ASSETS.bad,
    type: "FRAME",
    width: 280,
    height: 20,
    x: 10,
    y: 225,
    visible: false,
    pluginData: { [`${NS}:assetKey`]: ASSETS.bad, [`${NS}:presetKey`]: PRESETS.bad },
  });
  const banner = makeFakeNode({ name: "Banner", type: "FRAME", width: 300, height: 250, children: [image, hidden] });
  linkTree(makeFakeNode({ name: "Page", type: "PAGE", children: [banner] }));
  const { figma, harness } = makeFakeFigma({ selection: [banner] });
  const plugin = await loadPlugin(figma);

  const posted = harness.postedMessages.at(-1);
  assert.equal(posted.type, "invalid");
  assert.equal(posted.feedbackTone, "info");
  assert.equal(posted.error, copyMod.getCopy("plugin.errors.onlyHiddenDisclaimers"));

  plugin.sendFromUi({ ...APPLY, presetKey: PRESETS.bad, addTarget: "image" });

  assert.equal(lastOfType(harness, "error").message, copyMod.getCopy("plugin.errors.onlyHiddenDisclaimers"));
  assert.equal(hidden.height, 20, "the hidden layer is left alone");
  assert.equal(harness.createdNodes.length, 0);
});

// ── ad-unit heuristic regressions (review round 3) ──────────────────────────

function overlayBanner(name, width, height, x, y, withDisclaimer = true) {
  const photo = makeFakeNode({ name: "Photo", type: "RECTANGLE", width, height, fills: [{ type: "IMAGE" }] });
  const headline = makeFakeNode({ name: "Headline", type: "TEXT", width: width - 24, height: 40, x: 12, y: 16 });
  const subline = makeFakeNode({ name: "Subline", type: "TEXT", width: width - 24, height: 20, x: 12, y: 60 });
  const cta = makeFakeNode({ name: "Купить", type: "TEXT", width: 80, height: 20, x: 12, y: height - 60 });
  const children = [photo, headline, subline, cta];
  let disclaimer = null;
  if (withDisclaimer) {
    const h = (width * height * 0.07) / width;
    disclaimer = makeFakeNode({
      name: "Дисклеймер — " + ASSETS.medicine,
      type: "FRAME",
      width,
      height: h,
      y: height - h,
      pluginData: { [`${NS}:assetKey`]: ASSETS.medicine, [`${NS}:presetKey`]: PRESETS.medicine },
    });
    children.push(disclaimer);
  }
  const banner = makeFakeNode({ name, type: "FRAME", width, height, x, y, children });
  return { banner, disclaimer };
}

async function stateFor(node) {
  const { figma } = makeFakeFigma({ skipInvisibleInstanceChildren: true });
  return withFakeFigma(figma, () => state.buildState([node]));
}

test("banners side by side in one row are each measured against themselves", async () => {
  const a = overlayBanner("240x400", 240, 400, 0, 0);
  const b = overlayBanner("300x250", 300, 250, 272, 0);
  const row = makeFakeNode({ name: "Медицина", type: "FRAME", width: 572, height: 400, children: [a.banner, b.banner] });
  linkTree(makeFakeNode({ name: "Page", type: "PAGE", children: [row] }));

  for (const [own, selected] of [[a, a.banner], [a, a.disclaimer], [b, b.banner], [b, b.disclaimer]]) {
    const result = await stateFor(selected);
    assert.equal(result.type, "ready", result.error);
    assert.equal(result.info.bannerName, own.banner.name);
    assert.equal(result.info.currentPercent, 7);
  }
});

test("a holder with a size label above and a caption below keeps the banner as the basis", async () => {
  const { banner, disclaimer } = overlayBanner("Banner", 300, 250, 0, 24);
  const label = makeFakeNode({ name: "300×250", type: "TEXT", width: 56, height: 16 });
  const caption = makeFakeNode({ name: "Статика · Медицина", type: "TEXT", width: 180, height: 16, y: 282 });
  const holder = makeFakeNode({
    name: "300×250 — медицина",
    type: "FRAME",
    width: 300,
    height: 298,
    layoutMode: "VERTICAL",
    children: [label, banner, caption],
  });
  linkTree(makeFakeNode({ name: "Page", type: "PAGE", children: [holder] }));

  for (const selected of [holder, banner, disclaimer]) {
    const result = await stateFor(selected);
    assert.equal(result.type, "ready", result.error);
    assert.equal(result.info.bannerName, "Banner");
    assert.equal(result.info.currentPercent, 7);
  }
});

test("product cards whose image is the image frame's own fill are their own basis inside a carousel", async () => {
  function card(name, x, withDisclaimer) {
    const disclaimer = withDisclaimer
      ? makeFakeNode({
          name: "Дисклеймер — " + ASSETS.medicine,
          type: "FRAME",
          width: 167.5,
          height: 21,
          x: 4,
          y: 150.5,
          pluginData: { [`${NS}:assetKey`]: ASSETS.medicine, [`${NS}:presetKey`]: PRESETS.medicine },
        })
      : null;
    const image = makeFakeNode({
      name: "Image",
      type: "FRAME",
      width: 175.5,
      height: 171.5,
      fills: [{ type: "IMAGE" }],
      children: disclaimer ? [disclaimer] : [],
    });
    const info = makeFakeNode({
      name: "Info",
      type: "FRAME",
      width: 175.5,
      height: 116,
      y: 171.5,
      children: [
        makeFakeNode({ name: "Title", type: "TEXT", width: 151.5, height: 36, x: 12, y: 8 }),
        makeFakeNode({ name: "Price", type: "TEXT", width: 63, height: 20, x: 12, y: 46 }),
        makeFakeNode({ name: "Store", type: "TEXT", width: 151.5, height: 18, x: 12, y: 68 }),
      ],
    });
    const node = makeFakeNode({ name, type: "FRAME", width: 175.5, height: 287.5, x, layoutMode: "VERTICAL", children: [image, info] });
    return { node, disclaimer };
  }
  const first = card("Card 1", 0, true);
  const second = card("Card 2", 184.5, false);
  const carousel = makeFakeNode({ name: "Carousel", type: "FRAME", width: 360, height: 287.5, layoutMode: "HORIZONTAL", children: [first.node, second.node] });
  linkTree(makeFakeNode({ name: "Page", type: "PAGE", children: [carousel] }));

  for (const selected of [first.node, first.disclaimer]) {
    const result = await stateFor(selected);
    assert.equal(result.type, "ready", result.error);
    assert.equal(result.info.bannerName, "Card 1");
    assert.equal(result.info.bannerHeight, 287.5);
  }
});

test("an image block named «Дисклеймер» with all types switched off is a banner, never the disclaimer", async () => {
  const fixture = productSnippetWithInstanceDisclaimer({ metaDetached: true });
  fixture.builtIn._raw.visible = false;

  const result = await stateFor(fixture.wrapper);

  assert.notEqual(result.info?.disclaimerName, "Дисклеймер");
  assert.equal(result.type, "invalid");
  assert.equal(result.error, copyMod.getCopy("plugin.errors.onlyHiddenDisclaimers"));
});

test("a hidden credit disclaimer never hands detection to a headline that mentions a loan", async () => {
  const image = makeFakeNode({ name: "Image", type: "RECTANGLE", width: 300, height: 150, fills: [{ type: "IMAGE" }] });
  const headline = makeFakeNode({ name: "Займ до 100 000 ₽ на 30 дней", type: "TEXT", width: 276, height: 28, x: 12, y: 160 });
  const hidden = makeFakeNode({
    name: "Дисклеймер — " + ASSETS.credit,
    type: "FRAME",
    width: 276,
    height: 13.6,
    x: 12,
    y: 225,
    visible: false,
    pluginData: { [`${NS}:assetKey`]: ASSETS.credit, [`${NS}:presetKey`]: PRESETS.credit },
  });
  const banner = makeFakeNode({ name: "Credit 300x250", type: "FRAME", width: 300, height: 250, children: [image, headline, hidden] });
  linkTree(makeFakeNode({ name: "Page", type: "PAGE", children: [banner] }));

  const result = await stateFor(banner);

  assert.equal(result.type, "invalid");
  assert.equal(result.error, copyMod.getCopy("plugin.errors.onlyHiddenDisclaimers"));
});

test("a glyph inside a switched-off disclaimer type is never resized", async () => {
  const fixture = productSnippetWithInstanceDisclaimer({ metaDetached: true });
  const glyph = fixture.builtIns.bad._children[0];
  const { figma, harness } = makeFakeFigma({ selection: [glyph] });
  const plugin = await loadPlugin(figma);

  assert.equal(harness.postedMessages.at(-1).error, copyMod.getCopy("plugin.errors.hiddenLayer"));
  plugin.sendFromUi({ ...APPLY, presetKey: PRESETS.bad });
  assert.equal(glyph.height, 7);
  assert.equal(lastOfType(harness, "error").message, copyMod.getCopy("plugin.errors.hiddenLayer"));
});

test("a row with an image-top neighbour whose copy is large still measures each banner against itself", async () => {
  const a = overlayBanner("240x400", 240, 400, 0, 0);
  const photoB = makeFakeNode({ name: "Photo", type: "RECTANGLE", width: 300, height: 125, fills: [{ type: "IMAGE" }] });
  const headlineB = makeFakeNode({ name: "Headline", type: "TEXT", width: 276, height: 60, x: 12, y: 135 });
  const bodyB = makeFakeNode({ name: "Body", type: "TEXT", width: 276, height: 40, x: 12, y: 200 });
  const b = makeFakeNode({ name: "Image-top 300x250", type: "FRAME", width: 300, height: 250, x: 272, children: [photoB, headlineB, bodyB] });
  const row = makeFakeNode({ name: "Медицина", type: "FRAME", width: 572, height: 400, children: [a.banner, b] });
  linkTree(makeFakeNode({ name: "Page", type: "PAGE", children: [row] }));

  for (const selected of [a.banner, a.disclaimer]) {
    const result = await stateFor(selected);
    assert.equal(result.type, "ready", result.error);
    assert.equal(result.info.bannerName, "240x400");
    assert.equal(result.info.currentPercent, 7);
  }
});

test("a card whose component disclaimers are all switched off never treats the «Дисклеймер» image block as the disclaimer", async () => {
  const fixture = productSnippetWithInstanceDisclaimer();
  fixture.meta.setProperties({ [PROPERTY_KEYS.medicine]: false });

  const result = await stateFor(fixture.wrapper);

  assert.ok(
    !(result.type === "ready" && result.info.mode === "resize-existing" && result.info.disclaimerName === "Дисклеймер"),
    `image block must not be resized as a disclaimer: ${JSON.stringify(result.info ?? result.error)}`
  );
});

// ── ad-unit heuristic regressions (review round 4) ──────────────────────────

function outlinedBanner(name, width, height, x = 0, y = 0) {
  const photo = makeFakeNode({ name: "Creative", type: "RECTANGLE", width, height, fills: [{ type: "IMAGE" }] });
  const h = (width * height * 0.07) / width;
  const disclaimer = makeFakeNode({
    name: "Дисклеймер — " + ASSETS.medicine,
    type: "FRAME",
    width,
    height: h,
    y: height - h,
    pluginData: { [`${NS}:assetKey`]: ASSETS.medicine, [`${NS}:presetKey`]: PRESETS.medicine },
  });
  return { banner: makeFakeNode({ name, type: "FRAME", width, height, x, y, children: [photo, disclaimer] }), disclaimer };
}

function holderAround(banner, labelHeight = 16) {
  const w = banner.width;
  banner.y = labelHeight + 8;
  const label = makeFakeNode({ name: `${w}×${banner.height}`, type: "TEXT", width: w, height: labelHeight });
  const caption = makeFakeNode({ name: "Статика · Медицина", type: "TEXT", width: w, height: labelHeight, y: banner.y + banner.height + 8 });
  const holder = makeFakeNode({
    name: "Holder",
    type: "FRAME",
    width: w,
    height: caption.y + labelHeight,
    layoutMode: "VERTICAL",
    children: [label, banner, caption],
  });
  linkTree(makeFakeNode({ name: "Page", type: "PAGE", children: [holder] }));
  return holder;
}

for (const [w, h] of [[300, 250], [728, 90], [320, 50]]) {
  for (const kind of ["outlined", "overlay"]) {
    test(`a ${kind} ${w}x${h} in a holder with fill-width label and caption keeps the banner basis`, async () => {
      const made = kind === "outlined" ? outlinedBanner("Banner", w, h) : overlayBanner("Banner", w, h, 0, 0);
      const holder = holderAround(made.banner);
      for (const selected of [holder, made.banner, made.disclaimer]) {
        const result = await stateFor(selected);
        assert.equal(result.type, "ready", result.error);
        assert.equal(result.info.bannerName, "Banner", `${selected.name}`);
        assert.equal(result.info.currentPercent, 7);
      }
    });
  }
}

test("a holder with two single-line captions below a banner keeps the banner basis", async () => {
  const { banner, disclaimer } = outlinedBanner("Banner", 300, 250);
  const c1 = makeFakeNode({ name: "Статика", type: "TEXT", width: 300, height: 16, y: 258 });
  const c2 = makeFakeNode({ name: "Медицина, 7 %", type: "TEXT", width: 300, height: 16, y: 278 });
  const holder = makeFakeNode({ name: "Holder", type: "FRAME", width: 300, height: 294, children: [banner, c1, c2] });
  linkTree(makeFakeNode({ name: "Page", type: "PAGE", children: [holder] }));

  const result = await stateFor(disclaimer);
  assert.equal(result.info.bannerName, "Banner");
  assert.equal(result.info.currentPercent, 7);
});

test("a promo banner in a phone feed mockup keeps the banner basis", async () => {
  const { banner, disclaimer } = overlayBanner("Promo", 360, 360, 0, 0);
  const post = makeFakeNode({
    name: "Post",
    type: "FRAME",
    width: 360,
    height: 200,
    y: 372,
    children: [
      makeFakeNode({ name: "Title", type: "TEXT", width: 328, height: 40, x: 16, y: 12 }),
      makeFakeNode({ name: "Body", type: "TEXT", width: 328, height: 60, x: 16, y: 60 }),
    ],
  });
  const feed = makeFakeNode({ name: "iPhone feed", type: "FRAME", width: 360, height: 780, layoutMode: "VERTICAL", children: [banner, post] });
  linkTree(makeFakeNode({ name: "Page", type: "PAGE", children: [feed] }));

  for (const selected of [feed, banner, disclaimer]) {
    const result = await stateFor(selected);
    assert.equal(result.info.bannerName, "Promo", selected.name);
    assert.equal(result.info.currentPercent, 7);
  }
});

test("a product card with «Реклама», a discount and a price sticker on its photo is still the basis", async () => {
  const fixture = productSnippetWithInstanceDisclaimer({ metaDetached: true });
  fixture.thumb._children.push(
    makeFakeNode({ name: "Реклама", type: "TEXT", width: 52, height: 14, x: 8, y: 8 }),
    makeFakeNode({ name: "−20 %", type: "TEXT", width: 40, height: 16, x: 120, y: 8 }),
    makeFakeNode({ name: "1 990 ₽", type: "TEXT", width: 80, height: 24, x: 8, y: 120 })
  );
  linkTree(fixture.page);

  const result = await stateFor(fixture.card);
  assert.equal(result.info.bannerName, "Product Snippet Old");
  assert.equal(result.info.currentPercent, 13.94);
});

test("a neighbour banner with a solid background and a small packshot stops the walk", async () => {
  const a = overlayBanner("A 300x250", 300, 250, 0, 0);
  const packshot = makeFakeNode({ name: "Packshot", type: "RECTANGLE", width: 110, height: 120, x: 180, y: 60, fills: [{ type: "IMAGE" }] });
  const b = makeFakeNode({
    name: "B 300x250",
    type: "FRAME",
    width: 300,
    height: 250,
    x: 332,
    fills: [{ type: "SOLID", color: { r: 0.1, g: 0.3, b: 0.8 } }],
    children: [
      packshot,
      makeFakeNode({ name: "Headline", type: "TEXT", width: 150, height: 60, x: 12, y: 20 }),
      makeFakeNode({ name: "Body", type: "TEXT", width: 150, height: 40, x: 12, y: 90 }),
    ],
  });
  const row = makeFakeNode({ name: "Row", type: "FRAME", width: 632, height: 250, children: [a.banner, b] });
  linkTree(makeFakeNode({ name: "Page", type: "PAGE", children: [row] }));

  const result = await stateFor(a.disclaimer);
  assert.equal(result.info.bannerName, "A 300x250");
  assert.equal(result.info.currentPercent, 7);
});

test("a column of two 728x90 banners where the second has only a tiny packshot keeps each banner as basis", async () => {
  const a = outlinedBanner("A 728x90", 728, 90);
  const b = makeFakeNode({
    name: "B 728x90",
    type: "FRAME",
    width: 728,
    height: 90,
    y: 122,
    children: [
      makeFakeNode({ name: "Background", type: "RECTANGLE", width: 728, height: 90, fills: [{ type: "SOLID", color: { r: 1, g: 0.8, b: 0 } }] }),
      makeFakeNode({ name: "Packshot", type: "RECTANGLE", width: 80, height: 80, x: 640, y: 5, fills: [{ type: "IMAGE" }] }),
      makeFakeNode({ name: "Headline", type: "TEXT", width: 400, height: 30, x: 16, y: 10 }),
      makeFakeNode({ name: "Body", type: "TEXT", width: 400, height: 20, x: 16, y: 50 }),
    ],
  });
  const column = makeFakeNode({ name: "Column", type: "FRAME", width: 728, height: 212, layoutMode: "VERTICAL", children: [a.banner, b] });
  linkTree(makeFakeNode({ name: "Page", type: "PAGE", children: [column] }));

  const result = await stateFor(a.disclaimer);
  assert.equal(result.info.bannerName, "A 728x90");
  assert.equal(result.info.currentPercent, 7);
});

test("adding to a selected image block measures against the card at once, so a second Apply changes nothing", async () => {
  const fixture = productSnippetWithInstanceDisclaimer({ metaDetached: true });
  fixture.wrapper._children = [fixture.top]; // Meta removed: no disclaimer yet
  linkTree(fixture.page);
  const { figma, harness } = makeFakeFigma({ selection: [fixture.wrapper] });
  const plugin = await loadPlugin(figma);
  assert.equal(harness.postedMessages.at(-1).info.mode, "add-missing");

  plugin.sendFromUi({ ...APPLY, presetKey: PRESETS.medicine, addTarget: "image" });
  assert.equal(lastOfType(harness, "error"), null);
  const added = figma.currentPage.selection[0];
  const first = { width: added.width, height: added.height };
  assert.ok(Math.abs(percentOf(added, fixture.card) - 7) < 0.01, `first add: ${percentOf(added, fixture.card)}`);
  assert.equal(lastOfType(harness, "ready").info.currentPercent, 7);

  plugin.sendFromUi({ ...APPLY, presetKey: PRESETS.medicine });
  const again = figma.currentPage.selection[0];
  assert.ok(Math.abs(again.width - first.width) < 1e-6 && Math.abs(again.height - first.height) < 1e-6);
});

test("a product card with a one-line title and a price is recognized as the ad unit", async () => {
  const fixture = productSnippetWithInstanceDisclaimer({ metaDetached: true });
  const info = fixture.bottom._children[0];
  const [title, price] = info._children;
  title.height = 18;
  price.y = 22;
  info._children = [title, price];
  info.height = 42;
  fixture.bottom.height = 58;
  fixture.card.height = 229.5;
  linkTree(fixture.page);

  const result = await stateFor(fixture.builtIn);
  assert.equal(result.info.bannerName, "Product Snippet Old");
  assert.equal(result.info.bannerHeight, 229.5);
});

test("a neighbour banner without its own background but with a mid-size packshot stops the walk", async () => {
  const a = outlinedBanner("A 300x250", 300, 250);
  const b = makeFakeNode({
    name: "B 300x250",
    type: "FRAME",
    width: 300,
    height: 250,
    x: 332,
    children: [
      makeFakeNode({ name: "Packshot", type: "RECTANGLE", width: 110, height: 120, x: 180, y: 60, fills: [{ type: "IMAGE" }] }),
      makeFakeNode({ name: "Headline", type: "TEXT", width: 150, height: 60, x: 12, y: 20 }),
      makeFakeNode({ name: "Body", type: "TEXT", width: 150, height: 40, x: 12, y: 90 }),
    ],
  });
  const row = makeFakeNode({ name: "Row", type: "FRAME", width: 632, height: 250, children: [a.banner, b] });
  linkTree(makeFakeNode({ name: "Page", type: "PAGE", children: [row] }));

  const result = await stateFor(a.disclaimer);
  assert.equal(result.info.bannerName, "A 300x250");
});

test("a header block above and a footer block below a banner never add up to ad copy", async () => {
  const { banner, disclaimer } = outlinedBanner("Banner", 728, 90);
  banner.y = 24;
  const header = makeFakeNode({
    name: "Header",
    type: "FRAME",
    width: 728,
    height: 16,
    children: [makeFakeNode({ name: "Медицина", type: "TEXT", width: 728, height: 16 })],
  });
  const footer = makeFakeNode({
    name: "Footer",
    type: "FRAME",
    width: 728,
    height: 16,
    y: 122,
    children: [makeFakeNode({ name: "Статика", type: "TEXT", width: 728, height: 16 })],
  });
  const holder = makeFakeNode({ name: "Holder", type: "FRAME", width: 728, height: 138, children: [header, banner, footer] });
  linkTree(makeFakeNode({ name: "Page", type: "PAGE", children: [holder] }));

  const result = await stateFor(disclaimer);
  assert.equal(result.info.bannerName, "Banner");
  assert.equal(result.info.currentPercent, 7);
});

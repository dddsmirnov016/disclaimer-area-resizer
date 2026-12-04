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
import { ASSETS, NS, PRESETS } from "./helpers/snippetFixture.mjs";

// Regression tests for the reliability audit (P0): detection must not take
// ad copy or arbitrary layers for a disclaimer, must never regenerate a
// designer's own disclaimer, must load fonts before editing text, must reach
// the legal share after adding, and must tell the designer what it measured.

const copyMod = await loadCopyModule();
const state = await bundleAndImport(`
  export { buildState } from ${modulePath("src/state/selectionState.ts")};
`);

const APPLY = { type: "apply-resize", addTarget: "body", createAll: false, expectedNodeId: null };

function lastOfType(harness, type) {
  return harness.postedMessages.filter((m) => m.type === type).at(-1) ?? null;
}

async function stateFor(node) {
  const { figma } = makeFakeFigma({ skipInvisibleInstanceChildren: true });
  return withFakeFigma(figma, () => state.buildState([node]));
}

function textBanner(headlineName) {
  const photo = makeFakeNode({ name: "Photo", type: "RECTANGLE", width: 300, height: 150, fills: [{ type: "IMAGE" }] });
  const headline = makeFakeNode({ name: headlineName, type: "TEXT", width: 276, height: 28, x: 12, y: 160 });
  const cta = makeFakeNode({ name: "Оформить", type: "TEXT", width: 80, height: 20, x: 12, y: 210 });
  const banner = makeFakeNode({ name: "Banner 300x250", type: "FRAME", width: 300, height: 250, children: [photo, headline, cta] });
  linkTree(makeFakeNode({ name: "Page", type: "PAGE", children: [banner] }));
  return { banner, headline };
}

// ── 1. ad copy is never taken for a disclaimer ──────────────────────────────

for (const headline of ["Займ до 30 000 ₽ под 0%", "Банкротство физлиц под ключ", "Лекарство от простуды за 199 ₽"]) {
  test(`a headline «${headline}» does not count as an existing disclaimer`, async () => {
    const { banner } = textBanner(headline);
    const result = await stateFor(banner);
    assert.equal(result.type, "ready", result.error);
    assert.equal(result.info.mode, "add-missing");
  });
}

for (const legal of [ASSETS.bad, ASSETS.medicine, ASSETS.credit, ASSETS.bankruptcy]) {
  test(`a live text disclaimer «${legal.slice(0, 30)}…» is still recognized by its wording`, async () => {
    const { banner } = textBanner(legal);
    const result = await stateFor(banner);
    assert.equal(result.type, "ready", result.error);
    assert.equal(result.info.mode, "resize-existing");
    assert.equal(result.info.disclaimerName, legal);
  });
}

// ── 2. a designer's own disclaimer is never regenerated ─────────────────────

function bannerWithOwnDisclaimer(disclaimer) {
  const photo = makeFakeNode({ name: "Photo", type: "RECTANGLE", width: 300, height: 180, fills: [{ type: "IMAGE" }] });
  const banner = makeFakeNode({ name: "Banner", type: "FRAME", width: 300, height: 250, children: [photo, disclaimer] });
  linkTree(makeFakeNode({ name: "Page", type: "PAGE", children: [banner] }));
  return banner;
}

function ownTextFrameDisclaimer() {
  const line = makeFakeNode({
    name: "Есть противопоказания",
    type: "TEXT",
    width: 280,
    height: 14,
    x: 10,
    y: 3,
    constraints: { horizontal: "MIN", vertical: "CENTER" },
  });
  return {
    line,
    frame: makeFakeNode({
      name: "Дисклеймер",
      type: "FRAME",
      width: 300,
      height: 20,
      y: 230,
      fills: [{ type: "SOLID", color: { r: 0, g: 0, b: 0 }, opacity: 0.4 }],
      children: [line],
    }),
  };
}

test("re-applying to a designer's text-frame disclaimer resizes it in place and never replaces it", async () => {
  const { frame, line } = ownTextFrameDisclaimer();
  const banner = bannerWithOwnDisclaimer(frame);
  const { figma, harness } = makeFakeFigma({ selection: [banner] });
  const plugin = await loadPlugin(figma);

  await plugin.sendFromUi({ ...APPLY, presetKey: PRESETS.medicine });
  figma.currentPage.selection = [banner];
  await plugin.sendFromUi({ type: "request-state" });
  await plugin.sendFromUi({ ...APPLY, presetKey: PRESETS.medicine });

  assert.equal(lastOfType(harness, "error"), null);
  assert.equal(harness.createdNodes.length, 0, "no stock SVG is created");
  assert.equal(frame.removed, false);
  assert.equal(frame.parent, banner);
  assert.equal(line.parent, frame, "the designer's text stays inside");
  assert.deepEqual(line.constraints, { horizontal: "MIN", vertical: "CENTER" }, "child constraints untouched");
  assert.ok(Math.abs((frame.width * frame.height) / (300 * 250) * 100 - 7) < 0.01);
});

test("a raster disclaimer image is resized in place, never swapped for the stock SVG", async () => {
  const png = makeFakeNode({ name: "disclaimer.png", type: "RECTANGLE", width: 300, height: 20, y: 230, fills: [{ type: "IMAGE" }] });
  const banner = bannerWithOwnDisclaimer(png);
  const { figma, harness } = makeFakeFigma({ selection: [banner] });
  const plugin = await loadPlugin(figma);

  await plugin.sendFromUi({ ...APPLY, presetKey: PRESETS.bad });
  await plugin.sendFromUi({ ...APPLY, presetKey: PRESETS.bad });

  assert.equal(lastOfType(harness, "error"), null);
  assert.equal(harness.createdNodes.length, 0);
  assert.equal(png.removed, false);
});

test("a designer's own disclaimer cannot be given a type its text contradicts, and nothing changes", async () => {
  const { frame } = ownTextFrameDisclaimer();
  frame._pluginData[`${NS}:assetKey`] = ASSETS.medicine;
  frame._pluginData[`${NS}:presetKey`] = PRESETS.medicine;
  const banner = bannerWithOwnDisclaimer(frame);
  const { figma, harness } = makeFakeFigma({ selection: [banner] });
  const plugin = await loadPlugin(figma);

  await plugin.sendFromUi({ ...APPLY, presetKey: PRESETS.bad });

  assert.equal(
    lastOfType(harness, "error").message,
    copyMod.formatCopy("plugin.errors.disclaimerTextTypeMismatch", { presetLabel: "Медицина" })
  );
  assert.equal(frame.height, 20);
  assert.equal(frame.getSharedPluginData(NS, "assetKey"), ASSETS.medicine);
});

test("disclaimers created by the plugin are flagged as generated and are regenerated on type switch", async () => {
  const photo = makeFakeNode({ name: "Photo", type: "RECTANGLE", width: 300, height: 250, fills: [{ type: "IMAGE" }] });
  const banner = makeFakeNode({ name: "Banner", type: "FRAME", width: 300, height: 250, children: [photo] });
  linkTree(makeFakeNode({ name: "Page", type: "PAGE", children: [banner] }));
  const { figma, harness } = makeFakeFigma({ selection: [banner] });
  const plugin = await loadPlugin(figma);

  await plugin.sendFromUi({ ...APPLY, presetKey: PRESETS.medicine, addTarget: "image" });
  const created = figma.currentPage.selection[0];
  assert.equal(created.getSharedPluginData(NS, "generated"), "1");

  figma.currentPage.selection = [banner];
  await plugin.sendFromUi({ type: "request-state" });
  await plugin.sendFromUi({ ...APPLY, presetKey: PRESETS.bad });
  const swapped = figma.currentPage.selection[0];
  assert.notEqual(swapped, created);
  assert.equal(created.removed, true);
  assert.equal(swapped.getSharedPluginData(NS, "assetKey"), ASSETS.bad);
  assert.equal(swapped.getSharedPluginData(NS, "generated"), "1");
  assert.equal(lastOfType(harness, "error"), null);
});

// ── 3. layers that do not look like a disclaimer are refused ────────────────

function plainBanner() {
  const photo = makeFakeNode({ name: "Photo", type: "RECTANGLE", width: 300, height: 150, fills: [{ type: "IMAGE" }] });
  const logoImage = makeFakeNode({ name: "logo.png", type: "RECTANGLE", width: 60, height: 20, fills: [{ type: "IMAGE" }] });
  const logo = makeFakeNode({ name: "Logo", type: "GROUP", width: 60, height: 20, x: 228, y: 8, children: [logoImage] });
  const headline = makeFakeNode({ name: "Скидки до 50 %", type: "TEXT", width: 276, height: 28, x: 12, y: 160 });
  const note = makeFakeNode({ name: "Frame 12", type: "TEXT", width: 276, height: 12, x: 12, y: 232 });
  const banner = makeFakeNode({ name: "Banner", type: "FRAME", width: 300, height: 250, children: [photo, logo, headline, note] });
  linkTree(makeFakeNode({ name: "Page", type: "PAGE", children: [banner] }));
  return { banner, photo, logo, headline, note };
}

for (const pick of ["photo", "logo"]) {
  test(`selecting the ${pick} is refused instead of squashing it as a disclaimer`, async () => {
    const parts = plainBanner();
    const target = parts[pick];
    const before = { w: target.width, h: target.height };
    const { figma, harness } = makeFakeFigma({ selection: [target] });
    const plugin = await loadPlugin(figma);

    const posted = harness.postedMessages.at(-1);
    assert.equal(posted.type, "invalid");
    assert.equal(posted.error, copyMod.getCopy("plugin.errors.notADisclaimer"));

    await plugin.sendFromUi({ ...APPLY, presetKey: PRESETS.bad });
    assert.deepEqual({ w: target.width, h: target.height }, before);
    assert.equal(target.getSharedPluginData(NS, "assetKey"), "");
  });
}

test("a small unnamed text line picked by hand is still accepted as the disclaimer", async () => {
  const { note } = plainBanner();
  const result = await stateFor(note);
  assert.equal(result.type, "ready", result.error);
  assert.equal(result.info.mode, "resize-existing");
  assert.equal(result.info.disclaimerName, "Frame 12");
});

test("a nested banner selected in a board is refused instead of being resized as a disclaimer", async () => {
  const banners = [0, 1, 2].map((i) =>
    makeFakeNode({
      name: `Креатив ${i + 1}`,
      type: "FRAME",
      width: 300,
      height: 250,
      x: i * 320,
      fills: [{ type: "SOLID", color: { r: 1, g: 0.8, b: 0 } }],
      children: [
        makeFakeNode({ name: "Headline", type: "TEXT", width: 276, height: 40, x: 12, y: 20 }),
        makeFakeNode({ name: "Body", type: "TEXT", width: 276, height: 20, x: 12, y: 70 }),
      ],
    })
  );
  const board = makeFakeNode({ name: "Board", type: "FRAME", width: 940, height: 250, children: banners });
  linkTree(makeFakeNode({ name: "Page", type: "PAGE", children: [board] }));

  const result = await stateFor(banners[1]);
  assert.notEqual(result.info?.mode, "resize-existing", JSON.stringify(result.info ?? result.error));
});

test("a holder with several banners asks to select one banner and adds nothing", async () => {
  const banners = [0, 1, 2].map((i) =>
    makeFakeNode({
      name: "300x250",
      type: "FRAME",
      width: 300,
      height: 250,
      x: i * 320,
      children: [
        makeFakeNode({ name: "Photo", type: "RECTANGLE", width: 300, height: 250, fills: [{ type: "IMAGE" }] }),
        makeFakeNode({ name: "Headline", type: "TEXT", width: 276, height: 40, x: 12, y: 20 }),
      ],
    })
  );
  const holder = makeFakeNode({ name: "Баннеры", type: "FRAME", width: 940, height: 250, children: banners });
  linkTree(makeFakeNode({ name: "Page", type: "PAGE", children: [holder] }));
  const { figma, harness } = makeFakeFigma({ selection: [holder] });
  const plugin = await loadPlugin(figma);

  const posted = harness.postedMessages.at(-1);
  assert.equal(posted.type, "invalid");
  assert.equal(posted.error, copyMod.getCopy("plugin.errors.selectOneBanner"));

  await plugin.sendFromUi({ ...APPLY, presetKey: PRESETS.bad, addTarget: "image" });
  assert.equal(harness.createdNodes.length, 0);
});

test("a product banner with framed packshots is not mistaken for a holder of banners", async () => {
  const tiles = [0, 1, 2].map((i) =>
    makeFakeNode({
      name: `Tile ${i + 1}`,
      type: "FRAME",
      width: 150,
      height: 80,
      x: 150 + i * 160,
      y: 5,
      children: [
        makeFakeNode({ name: "Packshot", type: "RECTANGLE", width: 80, height: 80, fills: [{ type: "IMAGE" }] }),
        makeFakeNode({ name: "1 990 ₽", type: "TEXT", width: 60, height: 20, x: 85, y: 30 }),
      ],
    })
  );
  const banner = makeFakeNode({ name: "Promo", type: "FRAME", width: 728, height: 90, children: tiles });
  linkTree(makeFakeNode({ name: "Page", type: "PAGE", children: [banner] }));

  const result = await stateFor(banner);
  assert.equal(result.type, "ready", result.error);
  assert.equal(result.info.mode, "add-missing");
});

// ── 4. fonts are loaded before a text disclaimer is edited ──────────────────

function bannerWithTextDisclaimer(overrides = {}) {
  const photo = makeFakeNode({ name: "Photo", type: "RECTANGLE", width: 300, height: 180, fills: [{ type: "IMAGE" }] });
  const disclaimer = makeFakeNode({
    name: ASSETS.bad,
    type: "TEXT",
    width: 200,
    height: 14,
    x: 12,
    y: 228,
    textAutoResize: "WIDTH_AND_HEIGHT",
    fontName: { family: "YS Text", style: "Regular" },
    ...overrides,
  });
  const banner = makeFakeNode({ name: "Banner", type: "FRAME", width: 300, height: 250, children: [photo, disclaimer] });
  linkTree(makeFakeNode({ name: "Page", type: "PAGE", children: [banner] }));
  return { banner, disclaimer };
}

test("a live text disclaimer is resized after its fonts are loaded", async () => {
  const { banner, disclaimer } = bannerWithTextDisclaimer();
  const { figma, harness } = makeFakeFigma({ selection: [banner], strictFonts: true });
  const plugin = await loadPlugin(figma);

  await plugin.sendFromUi({ ...APPLY, presetKey: PRESETS.bad });

  assert.equal(lastOfType(harness, "error"), null, lastOfType(harness, "error")?.message);
  assert.ok(harness.loadedFonts.has("YS Text::Regular"));
  assert.equal(disclaimer.textAutoResize, "NONE");
  assert.ok(Math.abs((disclaimer.width * disclaimer.height) / (300 * 250) * 100 - 10) < 0.01);
});

test("a text disclaimer with a missing font is refused with a clear message and left untouched", async () => {
  const { banner, disclaimer } = bannerWithTextDisclaimer({ hasMissingFont: true });
  const { figma, harness } = makeFakeFigma({ selection: [banner], strictFonts: true });
  const plugin = await loadPlugin(figma);

  await plugin.sendFromUi({ ...APPLY, presetKey: PRESETS.bad });

  assert.equal(lastOfType(harness, "error").message, copyMod.getCopy("plugin.errors.textDisclaimerMissingFont"));
  assert.equal(disclaimer.height, 14);
  assert.equal(disclaimer.textAutoResize, "WIDTH_AND_HEIGHT");
});

// ── 5. adding reaches the legal share even when the card grows with it ──────

const { enableHugLayout } = await import("./helpers/hugLayout.mjs");

function hugProductCard() {
  const image = makeFakeNode({ name: "Image", type: "RECTANGLE", width: 175.5, height: 171.5, fills: [{ type: "IMAGE" }] });
  const title = makeFakeNode({ name: "Мультиварка", type: "TEXT", width: 151.5, height: 36 });
  const price = makeFakeNode({ name: "100 000 ₽", type: "TEXT", width: 63, height: 20 });
  const info = makeFakeNode({
    name: "Info",
    type: "FRAME",
    width: 175.5,
    height: 56,
    layoutMode: "VERTICAL",
    layoutSizingVertical: "HUG",
    paddingLeft: 12,
    paddingRight: 12,
    children: [title, price],
  });
  const card = makeFakeNode({
    name: "Card",
    type: "FRAME",
    width: 175.5,
    height: 227.5,
    layoutMode: "VERTICAL",
    layoutSizingVertical: "HUG",
    children: [image, info],
  });
  linkTree(makeFakeNode({ name: "Page", type: "PAGE", children: [card] }));
  return { card, info };
}

function shareOf(node, frame) {
  return ((node.width * node.height) / (frame.width * frame.height)) * 100;
}

test("adding to a hug-height card keeps fitting until the card's share is met", async () => {
  const { card, info } = hugProductCard();
  const { figma, harness } = makeFakeFigma({ selection: [card] });
  enableHugLayout(card, figma);
  const plugin = await loadPlugin(figma);

  await plugin.sendFromUi({ ...APPLY, presetKey: PRESETS.bad });

  const added = figma.currentPage.selection[0];
  assert.equal(added.parent, info);
  assert.ok(Math.abs(shareOf(added, card) - 10) < 0.05, `share ${shareOf(added, card)}`);
  assert.equal(lastOfType(harness, "error"), null, lastOfType(harness, "error")?.message);
  assert.match(lastOfType(harness, "success").message, /10\s?%/);
});

test("create-all variants of a hug-height card each reach their share", async () => {
  const { card } = hugProductCard();
  const holder = card.parent;
  const { figma, harness } = makeFakeFigma({ selection: [card] });
  enableHugLayout(holder, figma);
  const plugin = await loadPlugin(figma);

  await plugin.sendFromUi({ ...APPLY, presetKey: PRESETS.bad, createAll: true });

  assert.equal(lastOfType(harness, "error"), null, lastOfType(harness, "error")?.message);
  const duplicates = holder._children.filter((node) => node !== card);
  assert.equal(duplicates.length, 4);
  for (const duplicate of duplicates) {
    const disclaimer = harness.createdNodes.find((node) => !node.removed && (function inside(n) {
      for (let p = n.parent; p; p = p.parent) if (p === duplicate) return true;
      return false;
    })(node));
    assert.ok(disclaimer, `${duplicate.name} has a disclaimer`);
    const target = disclaimer.getSharedPluginData(NS, "presetKey") === PRESETS.medicine ? 7 : 10;
    assert.ok(Math.abs(shareOf(disclaimer, duplicate) - target) < 0.05, `${duplicate.name}: ${shareOf(disclaimer, duplicate)}`);
  }
});

test("when the share cannot be reached the designer gets a warning, not a success", async () => {
  const { card } = hugProductCard();
  card.layoutSizingVertical = "FIXED";
  const { figma, harness } = makeFakeFigma({ selection: [card] });
  // A banner that keeps growing faster than its disclaimer can follow (e.g.
  // a text block that reflows on every resize): the share never settles.
  figma.createNodeFromSvg = ((create) => (svg) => {
    const node = create(svg);
    const resize = node.resize;
    node.resize = (w, h) => {
      resize(w, h);
      card._raw.height += 40;
    };
    return node;
  })(figma.createNodeFromSvg);
  const plugin = await loadPlugin(figma);

  await plugin.sendFromUi({ ...APPLY, presetKey: PRESETS.bad });

  const warning = lastOfType(harness, "warning");
  assert.ok(warning, "a warning is shown");
  assert.match(warning.message, /вместо 10\s?%/);
  assert.equal(lastOfType(harness, "success"), null);
  assert.equal(lastOfType(harness, "error"), null);
});

test("the UI keeps a warning visible after the following state refresh", async () => {
  const { mountUi, readyResizeState } = await import("./helpers/uiHarness.mjs");
  const { buildSamplePresets } = await import("./helpers/copy.mjs");
  const ui = await mountUi();
  const presets = buildSamplePresets(copyMod.COPY);

  ui.send(readyResizeState(presets));
  ui.send({ type: "warning", message: "Добавили: 100×10 px, но это 9 % площади вместо 10 %." });
  ui.send(readyResizeState(presets));

  assert.equal(ui.elements.errorBox.classList.contains("visible"), true);
  assert.match(ui.elements.errorBox.textContent, /вместо 10/);
  assert.equal(ui.elements.applyBtn.disabled, false);
  ui.close();
});

// ── 6. the panel says what it measured ──────────────────────────────────────

test("the state tells how the disclaimer was found", async () => {
  const marked = await stateFor(bannerWithOwnDisclaimer(makeFakeNode({
    name: "Слой 7",
    type: "FRAME",
    width: 300,
    height: 20,
    y: 230,
    pluginData: { [`${NS}:assetKey`]: ASSETS.bad },
  })));
  assert.equal(marked.info.detectionSource, "plugin");

  const byName = await stateFor(textBanner(ASSETS.medicine).banner);
  assert.equal(byName.info.detectionSource, "name");

  const { note } = plainBanner();
  const manual = await stateFor(note);
  assert.equal(manual.info.detectionSource, "manual");

  const { banner } = textBanner("Скидки до 50 %");
  const adding = await stateFor(banner);
  assert.equal(adding.info.detectionSource, null);
});

test("the panel shows the layer and the frame the percent is measured against", async () => {
  const { mountUi, readyResizeState, readyAddMissingState } = await import("./helpers/uiHarness.mjs");
  const { buildSamplePresets } = await import("./helpers/copy.mjs");
  const ui = await mountUi();
  const presets = buildSamplePresets(copyMod.COPY);

  ui.send(readyResizeState(presets, {
    disclaimerName: "Не является лекарством",
    bannerName: "Product Snippet Old",
    bannerWidth: 175.5,
    bannerHeight: 287.5,
    detectionSource: "plugin",
  }));
  const layer = ui.document.getElementById("layerCaption").textContent;
  const basis = ui.document.getElementById("basisCaption").textContent;
  assert.match(layer, /Не является лекарством/);
  assert.match(basis, /Product Snippet Old/);
  assert.match(basis, /175,5×287,5/);
  assert.equal(ui.elements.infoMsg.classList.contains("visible"), false);

  ui.send(readyResizeState(presets, { detectionSource: "name" }));
  assert.equal(ui.elements.infoMsg.classList.contains("visible"), true);
  assert.equal(ui.elements.infoMsg.textContent, copyMod.COPY.ui.hints.nameDetected);

  ui.send(readyResizeState(presets, { detectionSource: "manual" }));
  assert.equal(ui.elements.infoMsg.textContent, copyMod.COPY.ui.hints.manualPick);

  ui.send(readyAddMissingState(presets));
  assert.equal(ui.document.getElementById("layerCaption").textContent, copyMod.COPY.ui.labels.newLayerCaption);
  assert.match(ui.document.getElementById("basisCaption").textContent, /Banner/);
  ui.close();
});

// ── verification round: wording variants ───────────────────────────────────

const NBSP = " ";
for (const [wording, preset] of [
  [`Не${NBSP}является лекарством`, PRESETS.bad],
  ["НЕ ЯВЛЯЕТСЯ\nЛЕКАРСТВЕННЫМ СРЕДСТВОМ", PRESETS.bad],
  ["БАД. Не является лекарственным средством", PRESETS.bad],
  ["БАД. Не лекарство", PRESETS.bad],
  ["Процедура банкротства влечёт негативные последствия", PRESETS.bankruptcy],
  [`Есть противопоказания.${NBSP}Посоветуйтесь${NBSP}с${NBSP}врачом`, PRESETS.medicine],
  ["Изучите все условия займа на сайте", PRESETS.credit],
]) {
  test(`live text «${wording.replace(/\s+/g, " ").slice(0, 34)}» is recognized and typed`, async () => {
    const { banner } = textBanner(wording);
    const result = await stateFor(banner);
    assert.equal(result.type, "ready", result.error);
    assert.equal(result.info.mode, "resize-existing");
    assert.equal(result.info.detectedPresetKey, preset);
  });
}

// ── verification round: single banners are not holders ──────────────────────

function pageWith(frame) {
  linkTree(makeFakeNode({ name: "Page", type: "PAGE", children: [frame] }));
  return frame;
}
const image = (name, w, h, x = 0, y = 0) =>
  makeFakeNode({ name, type: "RECTANGLE", width: w, height: h, x, y, fills: [{ type: "IMAGE" }] });
const text = (name, w, h, x = 0, y = 0) => makeFakeNode({ name, type: "TEXT", width: w, height: h, x, y });
const frameOf = (name, w, h, x, y, children, extra = {}) =>
  makeFakeNode({ name, type: "FRAME", width: w, height: h, x, y, children, ...extra });

const SINGLE_BANNERS = {
  "two full-canvas PNG layers": () =>
    frameOf("Banner", 300, 250, 0, 0, [
      frameOf("Bg", 300, 250, 0, 0, [image("bg.png", 300, 250)]),
      frameOf("Cutout", 300, 250, 0, 0, [image("cutout.png", 300, 250)]),
      text("Headline", 276, 30, 12, 12),
    ]),
  "packshots named after the banner size": () =>
    frameOf("Promo 640x250", 640, 250, 0, 0, [
      frameOf("pack_300x250", 300, 250, 0, 0, [image("p", 300, 250)]),
      frameOf("pack2_300x250", 300, 250, 20, 0, [image("p", 300, 250)]),
    ]),
  "a half-page built from two 300x250 panels": () =>
    frameOf("Half-page", 300, 600, 0, 0, [
      frameOf("Top", 300, 250, 0, 0, [image("photo", 300, 250)]),
      frameOf("Bottom", 300, 250, 0, 350, [image("pack", 300, 250)]),
      text("Headline", 276, 30, 12, 260),
    ]),
  "a half-page of two panels named after their size": () =>
    frameOf("Half-page", 300, 600, 0, 0, [
      frameOf("300x250 top", 300, 250, 0, 0, [image("photo", 300, 250)]),
      frameOf("300x250 bottom", 300, 250, 0, 350, [image("pack", 300, 250)]),
    ]),
  "two 300x300 product tiles": () =>
    frameOf("Promo 600x300", 600, 300, 0, 0, [
      frameOf("Tile A", 300, 300, 0, 0, [image("a", 300, 260), text("1 990 ₽", 80, 20, 8, 270)]),
      frameOf("Tile B", 300, 300, 300, 0, [image("b", 300, 260), text("2 490 ₽", 80, 20, 8, 270)]),
    ]),
};

for (const [label, build] of Object.entries(SINGLE_BANNERS)) {
  test(`a single banner with ${label} offers to add a disclaimer`, async () => {
    const banner = pageWith(build());
    const result = await stateFor(banner);
    assert.equal(result.type, "ready", result.error);
    assert.equal(result.info.mode, "add-missing");
  });
}

test("a holder of plain-colour creatives named by size asks to select one banner", async () => {
  const creative = (name, w, h, x) =>
    frameOf(name, w, h, x, 0, [text("Headline", w - 24, 30, 12, 12), text("Body", w - 24, 20, 12, 50), text("CTA", 80, 20, 12, h - 30)], {
      fills: [{ type: "SOLID", color: { r: 0.9, g: 0.2, b: 0.2 } }],
    });
  const holder = pageWith(frameOf("Кредит", 1000, 700, 0, 0, [
    creative("Кредит 240x400", 240, 400, 0),
    creative("Кредит 300x250", 300, 250, 280),
    creative("Кредит 300x600", 300, 600, 620),
  ]));
  const result = await stateFor(holder);
  assert.equal(result.type, "invalid");
  assert.equal(result.error, copyMod.getCopy("plugin.errors.selectOneBanner"));
});

// ── verification round: whole creatives vs real disclaimers picked by hand ──

function boardOfCreatives() {
  const solid = (name, w, h, x, y) =>
    frameOf(name, w, h, x, y, [text("Headline", w - 24, 30, 12, 8), text("Body", w - 24, 20, 12, 40), text("Оформить", 80, 20, 12, h - 26)], {
      fills: [{ type: "SOLID", color: { r: 0.1, g: 0.3, b: 0.8 } }],
    });
  const named = solid("Кредит 728x90", 728, 90, 0, 0);
  const unnamed = solid("Креатив", 728, 90, 0, 120);
  const board = pageWith(frameOf("Board", 1968, 700, 0, 0, [named, unnamed]));
  return { board, named, unnamed };
}

for (const pick of ["named", "unnamed"]) {
  test(`a whole plain-colour creative (${pick}) picked on a board is treated as a banner, never resized as a disclaimer`, async () => {
    const parts = boardOfCreatives();
    const result = await stateFor(parts[pick]);
    assert.equal(result.type, "ready", result.error);
    assert.equal(result.info.mode, "add-missing");
    assert.equal(result.info.bannerName, parts[pick].name);
  });
}

const HAND_PICKED_DISCLAIMERS = {
  "a raster disclaimer band": () => {
    const band = image("image 12", 300, 22, 0, 228);
    return { banner: pageWith(frameOf("Banner", 300, 250, 0, 0, [image("Photo", 300, 200), band])), layer: band };
  },
  "an outlined disclaimer group on a leaderboard": () => {
    const glyphs = [0, 1, 2].map((i) => makeFakeNode({ name: "Vector", type: "VECTOR", width: 60, height: 12, x: i * 70, y: 14 }));
    const group = makeFakeNode({ name: "Group 5", type: "GROUP", width: 220, height: 40, x: 500, y: 25, children: glyphs });
    return { banner: pageWith(frameOf("Leaderboard", 728, 90, 0, 0, [image("Photo", 400, 90), group])), layer: group };
  },
  "a small text frame in a mobile banner": () => {
    const frame = frameOf("Frame 3", 110, 22, 200, 25, [text("Не является лекарством", 100, 12, 5, 5)]);
    return { banner: pageWith(frameOf("Mobile", 320, 50, 0, 0, [image("Photo", 180, 50), frame])), layer: frame };
  },
};

for (const [label, build] of Object.entries(HAND_PICKED_DISCLAIMERS)) {
  test(`${label} picked by hand is accepted as the disclaimer`, async () => {
    const { layer } = build();
    const result = await stateFor(layer);
    assert.equal(result.type, "ready", result.error);
    assert.equal(result.info.mode, "resize-existing");
    // A frame holding a recognized disclaimer text resolves to that text.
    assert.ok([layer.name, "Не является лекарством"].includes(result.info.disclaimerName), result.info.disclaimerName);
  });
}

test("a vector logo picked by hand is refused (it would be stretched far beyond its size)", async () => {
  const glyphs = [0, 1].map((i) => makeFakeNode({ name: "Vector", type: "VECTOR", width: 25, height: 20, x: i * 30 }));
  const logo = makeFakeNode({ name: "Logo", type: "GROUP", width: 60, height: 20, x: 228, y: 8, children: glyphs });
  pageWith(frameOf("Banner", 300, 250, 0, 0, [image("Photo", 300, 200), logo]));
  const result = await stateFor(logo);
  assert.equal(result.type, "invalid");
  assert.equal(result.error, copyMod.getCopy("plugin.errors.notADisclaimer"));
});

// ── verification round: types are not locked by a mistaken apply ────────────

test("a live text disclaimer cannot be given a type its wording contradicts, and the right type still works", async () => {
  const { banner, headline } = textBanner(ASSETS.bad);
  const { figma, harness } = makeFakeFigma({ selection: [banner] });
  const plugin = await loadPlugin(figma);

  await plugin.sendFromUi({ ...APPLY, presetKey: PRESETS.medicine });
  assert.match(lastOfType(harness, "error").message, /БАД/);
  assert.equal(headline.getSharedPluginData(NS, "assetKey"), "");

  await plugin.sendFromUi({ ...APPLY, presetKey: PRESETS.bad });
  assert.equal(headline.getSharedPluginData(NS, "assetKey"), ASSETS.bad);
});

test("a designer's raster disclaimer without readable wording can be re-typed after a mistaken apply", async () => {
  const png = image("disclaimer.png", 300, 20, 0, 230);
  const banner = bannerWithOwnDisclaimer(png);
  const { figma, harness } = makeFakeFigma({ selection: [banner] });
  const plugin = await loadPlugin(figma);

  await plugin.sendFromUi({ ...APPLY, presetKey: PRESETS.medicine });
  await plugin.sendFromUi({ ...APPLY, presetKey: PRESETS.bad });

  assert.equal(lastOfType(harness, "error"), null, lastOfType(harness, "error")?.message);
  assert.equal(png.getSharedPluginData(NS, "assetKey"), ASSETS.bad);
  assert.equal(harness.createdNodes.length, 0);
});

test("a renamed plugin SVG from before the generated flag is still regenerated on a type switch", async () => {
  const glyphs = Array.from({ length: 20 }, (_, i) => makeFakeNode({ name: "Vector", type: "VECTOR", width: 10, height: 10, x: i * 12 }));
  const legacy = frameOf("Дисклеймер", 280, 20, 10, 228, glyphs, {
    pluginData: { [`${NS}:assetKey`]: ASSETS.bad, [`${NS}:presetKey`]: PRESETS.bad },
  });
  const banner = bannerWithOwnDisclaimer(legacy);
  const { figma, harness } = makeFakeFigma({ selection: [banner] });
  const plugin = await loadPlugin(figma);

  await plugin.sendFromUi({ ...APPLY, presetKey: PRESETS.medicine });

  assert.equal(lastOfType(harness, "error"), null, lastOfType(harness, "error")?.message);
  assert.equal(legacy.removed, true);
  const swapped = figma.currentPage.selection[0];
  assert.equal(swapped.getSharedPluginData(NS, "assetKey"), ASSETS.medicine);
  assert.equal(swapped.getSharedPluginData(NS, "generated"), "1");
});

test("a result message stays while its layer is selected and clears when the selection moves", async () => {
  const { mountUi, readyResizeState } = await import("./helpers/uiHarness.mjs");
  const { buildSamplePresets } = await import("./helpers/copy.mjs");
  const ui = await mountUi();
  const presets = buildSamplePresets(copyMod.COPY);
  const ready = (selectionId) => ({ ...readyResizeState(presets), selectionId });

  ui.send(ready("banner"));
  ui.send({ type: "warning", message: "Применили, но это 9 % вместо 10 %.", nodeId: "disc" });
  ui.send(ready("disc"));
  ui.send(ready("disc"));
  assert.equal(ui.elements.errorBox.classList.contains("visible"), true);

  ui.send(ready("other"));
  assert.equal(ui.elements.errorBox.classList.contains("visible"), false);
  ui.close();
});

test("in add mode the panel names the frame the new disclaimer will be measured against", async () => {
  const { productSnippetWithInstanceDisclaimer } = await import("./helpers/snippetFixture.mjs");
  const fixture = productSnippetWithInstanceDisclaimer({ metaDetached: true });
  fixture.wrapper._children = [fixture.top];
  linkTree(fixture.page);

  const result = await stateFor(fixture.wrapper);
  assert.equal(result.info.mode, "add-missing");
  assert.equal(result.info.bannerName, "Product Snippet Old");
  assert.equal(result.info.bannerHeight, 287.5);
});

test("in add mode a nested content frame names the outer banner it will be measured against", async () => {
  const content = frameOf("Content", 300, 150, 0, 50, [text("Скидки", 276, 30, 12, 12)], { layoutMode: "VERTICAL" });
  const banner = pageWith(frameOf("Banner", 300, 250, 0, 0, [content]));
  const result = await stateFor(content);
  assert.equal(result.info.mode, "add-missing");
  assert.equal(result.info.bannerName, "Banner");
  void banner;
});

// ── final verification round ─────────────────────────────────────────────────

const solidFill = [{ type: "SOLID", color: { r: 1, g: 1, b: 1 } }];

test("an imageless banner with a filled text plate keeps the banner as the basis", async () => {
  const disclaimer = makeFakeNode({
    name: "Дисклеймер — " + ASSETS.bad,
    type: "FRAME",
    width: 260,
    height: 30,
    x: 8,
    y: 110,
    pluginData: { [`${NS}:assetKey`]: ASSETS.bad, [`${NS}:presetKey`]: PRESETS.bad, [`${NS}:generated`]: "1" },
  });
  const plate = frameOf("Content", 276, 150, 12, 80, [text("Headline", 252, 30, 12, 8), text("Body", 252, 20, 12, 44), text("CTA", 80, 20, 12, 74), disclaimer], {
    fills: solidFill,
  });
  const banner = pageWith(frameOf("Banner", 300, 250, 0, 0, [plate], { fills: [{ type: "SOLID", color: { r: 0.9, g: 0.1, b: 0.1 } }] }));
  const result = await stateFor(banner);
  assert.equal(result.info.mode, "resize-existing");
  assert.equal(result.info.bannerName, "Banner");
});

test("a full BAD disclaimer that also mentions contraindications is typed as БАД", async () => {
  const { banner } = textBanner("БАД. Не является лекарственным средством. Имеются противопоказания, необходима консультация специалиста");
  const result = await stateFor(banner);
  assert.equal(result.info.detectedPresetKey, PRESETS.bad);
});

test("a holder of unnamed standard-size banners asks to select one banner", async () => {
  const banners = [0, 1, 2].map((i) =>
    frameOf(`Banner ${i}`, 300, 250, i * 340, 0, [image("Photo", 300, 150), text("Headline", 276, 30, 12, 160), text("Body", 276, 20, 12, 196), text("CTA", 80, 20, 12, 222)], { fills: solidFill })
  );
  const holder = pageWith(frameOf("Баннеры", 1000, 250, 0, 0, banners));
  const result = await stateFor(holder);
  assert.equal(result.error, copyMod.getCopy("plugin.errors.selectOneBanner"));
});

test("a standard-size creative picked on a board is never resized as a disclaimer", async () => {
  const leaderboard = frameOf("Leaderboard", 728, 90, 0, 0, [
    makeFakeNode({ name: "Logo", type: "GROUP", width: 80, height: 30, x: 10, y: 30, children: [makeFakeNode({ name: "Vector", type: "VECTOR", width: 80, height: 30 })] }),
    text("Headline", 400, 30, 100, 20),
    text("Оформить", 80, 20, 620, 35),
  ], { fills: solidFill });
  const other = frameOf("Other", 300, 250, 0, 200, [image("Photo", 300, 250)]);
  pageWith(frameOf("Board", 1500, 1000, 0, 0, [leaderboard, other]));
  const result = await stateFor(leaderboard);
  assert.notEqual(result.info?.mode, "resize-existing", JSON.stringify(result.info ?? result.error));
});

test("a typical vector logo picked by hand is refused rather than stretched", async () => {
  const logo = makeFakeNode({ name: "Logo", type: "GROUP", width: 100, height: 28, x: 190, y: 8, children: [makeFakeNode({ name: "Vector", type: "VECTOR", width: 100, height: 28 })] });
  pageWith(frameOf("Banner", 300, 250, 0, 0, [image("Photo", 300, 200), logo]));
  const result = await stateFor(logo);
  assert.equal(result.error, copyMod.getCopy("plugin.errors.notADisclaimer"));
});

const REAL_NON_TEXT_DISCLAIMERS = {
  "a side outlined block on a leaderboard": () => {
    const group = makeFakeNode({ name: "Group 9", type: "GROUP", width: 180, height: 36, x: 540, y: 27, children: [makeFakeNode({ name: "Vector", type: "VECTOR", width: 180, height: 36 })] });
    pageWith(frameOf("Leaderboard", 728, 90, 0, 0, [image("Photo", 500, 90), group]));
    return group;
  },
  "a vertical disclaimer in a skyscraper": () => {
    const vertical = makeFakeNode({ name: "Vector 7", type: "VECTOR", width: 20, height: 560, x: 136, y: 20 });
    pageWith(frameOf("Skyscraper", 160, 600, 0, 0, [image("Photo", 130, 600), vertical]));
    return vertical;
  },
  "a two-line PNG disclaimer": () => {
    const png = image("image 3", 220, 50, 10, 340);
    pageWith(frameOf("Banner 240x400", 240, 400, 0, 0, [image("Photo", 240, 330), png]));
    return png;
  },
};
for (const [label, build] of Object.entries(REAL_NON_TEXT_DISCLAIMERS)) {
  test(`${label} picked by hand is accepted`, async () => {
    const layer = build();
    const result = await stateFor(layer);
    assert.equal(result.type, "ready", result.error);
    assert.equal(result.info.mode, "resize-existing");
  });
}

test("a disclaimer plate with legal lines picked by hand is resized, not treated as a creative", async () => {
  const plate = frameOf("Frame 12", 280, 36, 10, 210, [
    text("Есть противопоказания.", 260, 10, 10, 2),
    text("Посоветуйтесь с врачом.", 260, 10, 10, 13),
    text("Возможен вред здоровью.", 260, 10, 10, 24),
  ], { fills: solidFill });
  pageWith(frameOf("Banner", 300, 250, 0, 0, [image("Photo", 300, 200), plate]));
  const result = await stateFor(plate);
  assert.equal(result.info?.mode, "resize-existing", JSON.stringify(result.info ?? result.error));
});

test("a raster disclaimer wrapped in a named frame scales with the frame", async () => {
  const png = image("disclaimer.png", 280, 20, 0, 0);
  png.constraints = { horizontal: "MIN", vertical: "MIN" };
  const wrapper = frameOf("Дисклеймер", 280, 20, 10, 225, [png]);
  const banner = bannerWithOwnDisclaimer(wrapper);
  const { figma, harness } = makeFakeFigma({ selection: [banner] });
  const plugin = await loadPlugin(figma);

  await plugin.sendFromUi({ ...APPLY, presetKey: PRESETS.bad });

  assert.equal(lastOfType(harness, "error"), null);
  assert.deepEqual(png.constraints, { horizontal: "SCALE", vertical: "SCALE" }, "the picture follows the frame");
});

test("a legacy plugin SVG that an older version relabelled is still regenerated", async () => {
  const glyphs = Array.from({ length: 20 }, (_, i) => makeFakeNode({ name: "Vector", type: "VECTOR", width: 10, height: 10, x: i * 12 }));
  const legacy = frameOf("Дисклеймер — " + ASSETS.bad, 280, 20, 10, 228, glyphs, {
    pluginData: { [`${NS}:assetKey`]: ASSETS.medicine, [`${NS}:presetKey`]: PRESETS.medicine },
  });
  const banner = bannerWithOwnDisclaimer(legacy);
  const { figma, harness } = makeFakeFigma({ selection: [banner] });
  const plugin = await loadPlugin(figma);

  await plugin.sendFromUi({ ...APPLY, presetKey: PRESETS.medicine });

  assert.equal(lastOfType(harness, "error"), null, lastOfType(harness, "error")?.message);
  assert.equal(legacy.removed, true);
});

test("ad copy about loan terms is not taken for the credit disclaimer", async () => {
  const { banner } = textBanner("Условия кредита лучше всех");
  const result = await stateFor(banner);
  assert.equal(result.info.mode, "add-missing");
});

test("a single feed creative whose blocks are named by size is not a holder", async () => {
  const creative = pageWith(frameOf("Feed 1080x1350", 1080, 1350, 0, 0, [
    frameOf("Image 1080x1080", 1080, 1080, 0, 0, [image("photo", 1080, 1080)]),
    frameOf("Footer 1080x270", 1080, 270, 0, 1080, [text("Headline", 1000, 60, 40, 40), text("Body", 1000, 40, 40, 120)], { fills: solidFill }),
  ]));
  const result = await stateFor(creative);
  assert.equal(result.info?.mode, "add-missing", JSON.stringify(result.info ?? result.error));
});

test("a standard-size creative inside a page mockup (not a board) is never resized as a disclaimer", async () => {
  const leaderboard = frameOf("Leaderboard", 728, 90, 356, 120, [
    makeFakeNode({ name: "Logo", type: "GROUP", width: 80, height: 30, x: 10, y: 30, children: [makeFakeNode({ name: "Vector", type: "VECTOR", width: 80, height: 30 })] }),
    text("Headline", 400, 30, 100, 20),
    text("Оформить", 80, 20, 620, 35),
  ], { fills: solidFill });
  pageWith(frameOf("Site mockup", 1440, 900, 0, 0, [text("Новости", 600, 40, 40, 40), leaderboard, text("Статья", 1000, 400, 40, 260)]));
  const result = await stateFor(leaderboard);
  assert.notEqual(result.info?.mode, "resize-existing", JSON.stringify(result.info ?? result.error));
});

// ── baseline comparison round ───────────────────────────────────────────────

test("a multi-product creative whose tiles have standard sizes is one banner, not a holder", async () => {
  const tiles = [0, 1, 2, 3].map((i) =>
    frameOf(`Товар ${i + 1}`, 200, 200, 24 + i * 224, 100, [image("photo", 200, 140), text("Название", 180, 18, 10, 146), text("1 990 ₽", 80, 20, 10, 170)])
  );
  const creative = pageWith(frameOf("Смарт-баннер 1000x320", 1000, 320, 0, 0, [
    text("Скидки недели", 600, 40, 24, 16),
    text("Только до воскресенья", 400, 20, 24, 60),
    ...tiles,
    text("Купить", 120, 24, 856, 24),
  ], { fills: solidFill }));
  const result = await stateFor(creative);
  assert.equal(result.type, "ready", result.error);
  assert.equal(result.info.mode, "add-missing");
});

test("a filled holder with only size labels still asks to select one banner", async () => {
  const banners = [0, 1].map((i) =>
    frameOf(`Banner ${i}`, 300, 250, i * 340, 30, [image("Photo", 300, 150), text("Headline", 276, 30, 12, 160), text("Body", 276, 20, 12, 196)])
  );
  const holder = pageWith(frameOf("Ресайзы", 640, 290, 0, 0, [text("300×250", 60, 16, 0, 0), text("300×250 v2", 80, 16, 340, 0), ...banners], { fills: solidFill }));
  const result = await stateFor(holder);
  assert.equal(result.error, copyMod.getCopy("plugin.errors.selectOneBanner"));
});

for (const [wording, preset] of [
  ["Банкротство физических лиц влечёт негативные последствия", PRESETS.bankruptcy],
  ["Банкротство может повлечь ограничения на получение кредита", PRESETS.bankruptcy],
  ["Изучите условия кредита на сайте банка", PRESETS.credit],
]) {
  test(`live text «${wording.slice(0, 36)}» is recognized and typed`, async () => {
    const { banner } = textBanner(wording);
    const result = await stateFor(banner);
    assert.equal(result.info.mode, "resize-existing");
    assert.equal(result.info.detectedPresetKey, preset);
  });
}

test("ad copy «Банкротство не влечёт потери жилья» is not taken for the disclaimer", async () => {
  const { banner } = textBanner("Банкротство не влечёт потери жилья");
  const result = await stateFor(banner);
  assert.equal(result.info.mode, "add-missing");
});

import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it, mock } from "bun:test";
import { I18nextProvider } from "react-i18next";

import i18n from "@/lib/i18n";
import {
  createEmptyFloorPlanDocument,
  type FloorPlanStorageLocationMarker,
} from "@/types/floorPlan";
import type { StorageLocation } from "@/types/item";

import { FloorPlanEditor } from "./FloorPlanEditor";

const storageLocation: StorageLocation = {
  id: "location-1",
  user_id: "user-1",
  name: "冷蔵庫",
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

const makeMarker = (
  overrides: Partial<FloorPlanStorageLocationMarker> = {},
): FloorPlanStorageLocationMarker => ({
  id: "marker-1",
  user_id: "user-1",
  floor_plan_id: "plan-1",
  storage_location_id: "location-1",
  object_id: null,
  x: 100,
  y: 100,
  z: 0,
  rotation: 0,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  ...overrides,
});

describe("FloorPlanEditor", () => {
  const renderWithCircle = () =>
    render(
      <I18nextProvider i18n={i18n}>
        <FloorPlanEditor
          initialDocument={{
            ...createEmptyFloorPlanDocument(),
            shapes: [
              {
                id: "circle-1",
                kind: "circle",
                x: 100,
                y: 60,
                width: 80,
                height: 40,
                rotation: 0,
                label: null,
              },
            ],
          }}
          onSave={() => undefined}
        />
      </I18nextProvider>,
    );

  it("動かさずに離しただけの図形は追加せず、ラベルだけを置く", () => {
    const onSave = mock((_: { walls: unknown[]; shapes: { kind: string }[] }) => undefined);
    const { getByRole } = render(
      <I18nextProvider i18n={i18n}>
        <FloorPlanEditor initialDocument={createEmptyFloorPlanDocument()} onSave={onSave} />
      </I18nextProvider>,
    );
    const svg = getByRole("application");
    Object.defineProperty(svg, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ left: 0, top: 0, width: 600, height: 400 }),
    });
    for (const tool of ["mapToolWall", "mapToolRectangle", "mapToolCircle", "mapToolLabel"]) {
      fireEvent.click(getByRole("button", { name: i18n.t(`common:${tool}`) }));
      fireEvent.pointerDown(svg, { clientX: 100, clientY: 100, pointerId: 1 });
      fireEvent.pointerUp(svg, { clientX: 100, clientY: 100, pointerId: 1 });
    }
    fireEvent.click(getByRole("button", { name: i18n.t("common:save") }));
    const saved = onSave.mock.calls[0]![0];
    expect(saved.walls).toEqual([]);
    expect(saved.shapes.map((shape) => shape.kind)).toEqual(["label"]);
  });

  it("円は楕円で描く (#1528)", () => {
    const { getByRole } = renderWithCircle();
    const circle = getByRole("button", { name: `${i18n.t("common:mapToolCircle")} 1` });
    const ellipse = circle.querySelector("ellipse");
    expect(circle.querySelector("rect")).toBeNull();
    expect(["cx", "cy", "rx", "ry"].map((name) => ellipse?.getAttribute(name))).toEqual([
      "140",
      "80",
      "40",
      "20",
    ]);
  });

  it("選択中は、図形の上から始まる 1 本指の操作だけスクロールを止める (#1527)", () => {
    const { getByRole } = renderWithCircle();
    const svg = getByRole("application");
    const circle = getByRole("button", { name: `${i18n.t("common:mapToolCircle")} 1` });
    const ellipse = circle.querySelector("ellipse") as Element;
    // fireEvent は preventDefault されると false を返す
    const touch = (target: Element, count = 1) =>
      fireEvent.touchStart(target, {
        touches: Array.from({ length: count }, (_, identifier) => ({ identifier, target })),
      });

    expect(touch(ellipse)).toBe(false);
    expect(touch(ellipse, 2)).toBe(true);
    expect(touch(svg)).toBe(true);

    fireEvent.click(getByRole("button", { name: i18n.t("common:mapToolWall") }));
    expect(touch(ellipse)).toBe(true);
  });

  it("ドラッグ中は線のプレビューを表示し、同じツールで連続して確定できる", () => {
    const onSave = mock(() => undefined);
    const { getByRole, queryByTestId } = render(
      <I18nextProvider i18n={i18n}>
        <FloorPlanEditor initialDocument={createEmptyFloorPlanDocument()} onSave={onSave} />
      </I18nextProvider>,
    );
    const svg = getByRole("application");
    Object.defineProperty(svg, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ left: 0, top: 0, width: 600, height: 400 }),
    });
    fireEvent.click(getByRole("button", { name: i18n.t("common:mapToolWall") }));

    fireEvent.pointerDown(svg, { clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(svg, { clientX: 300, clientY: 200, pointerId: 1 });

    const preview = getByRole("application").querySelector(
      '[data-testid="floor-plan-drawing-preview"] line',
    );
    expect(preview?.getAttribute("x1")).toBe("100");
    expect(preview?.getAttribute("y1")).toBe("100");
    expect(preview?.getAttribute("x2")).toBe("300");
    expect(preview?.getAttribute("y2")).toBe("200");

    fireEvent.pointerUp(svg, { clientX: 300, clientY: 200, pointerId: 1 });
    expect(queryByTestId("floor-plan-drawing-preview")).toBeNull();

    fireEvent.pointerDown(svg, { clientX: 200, clientY: 300, pointerId: 2 });
    fireEvent.pointerMove(svg, { clientX: 400, clientY: 300, pointerId: 2 });
    fireEvent.pointerUp(svg, { clientX: 400, clientY: 300, pointerId: 2 });

    fireEvent.click(getByRole("button", { name: i18n.t("common:save") }));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        walls: [
          expect.objectContaining({
            start: { x: 100, y: 100 },
            end: { x: 300, y: 200 },
          }),
          expect.objectContaining({
            start: { x: 200, y: 300 },
            end: { x: 400, y: 300 },
          }),
        ],
      }),
    );
  });

  it("選択ツールで既存の図形をドラッグすると move-shape が発行され座標が更新される (#870)", () => {
    const onSave = mock(() => undefined);
    const initialDocument = {
      ...createEmptyFloorPlanDocument(),
      shapes: [
        {
          id: "shape-1",
          kind: "rectangle" as const,
          x: 50,
          y: 60,
          width: 40,
          height: 30,
          rotation: 0,
          label: null,
        },
      ],
    };
    const { getByRole, container } = render(
      <I18nextProvider i18n={i18n}>
        <FloorPlanEditor initialDocument={initialDocument} onSave={onSave} />
      </I18nextProvider>,
    );
    const svg = getByRole("application");
    Object.defineProperty(svg, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ left: 0, top: 0, width: 600, height: 400 }),
    });

    // Default tool is "select" — no need to switch tools before dragging.
    const shapeGroup = container.querySelector("g rect")?.parentElement;
    expect(shapeGroup).not.toBeNull();
    fireEvent.pointerDown(shapeGroup as Element, { clientX: 60, clientY: 70, pointerId: 5 });
    fireEvent.pointerMove(svg, { clientX: 90, clientY: 100, pointerId: 5 });

    const rect = container.querySelector("g rect");
    expect(rect?.getAttribute("x")).toBe("80");
    expect(rect?.getAttribute("y")).toBe("90");

    fireEvent.pointerUp(svg, { clientX: 90, clientY: 100, pointerId: 5 });

    fireEvent.click(getByRole("button", { name: i18n.t("common:save") }));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        shapes: [expect.objectContaining({ id: "shape-1", x: 80, y: 90 })],
      }),
    );
  });

  it("選択ツールで既存の壁をドラッグすると move-wall が発行され両端座標が更新される (#870)", () => {
    const onSave = mock(() => undefined);
    const initialDocument = {
      ...createEmptyFloorPlanDocument(),
      walls: [{ id: "wall-1", start: { x: 10, y: 10 }, end: { x: 110, y: 10 }, thickness: 8 }],
    };
    const { getByRole, container } = render(
      <I18nextProvider i18n={i18n}>
        <FloorPlanEditor initialDocument={initialDocument} onSave={onSave} />
      </I18nextProvider>,
    );
    const svg = getByRole("application");
    Object.defineProperty(svg, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ left: 0, top: 0, width: 600, height: 400 }),
    });

    const line = container.querySelector("line");
    expect(line).not.toBeNull();
    fireEvent.pointerDown(line as Element, { clientX: 10, clientY: 10, pointerId: 6 });
    fireEvent.pointerMove(svg, { clientX: 40, clientY: 10, pointerId: 6 });
    fireEvent.pointerUp(svg, { clientX: 40, clientY: 10, pointerId: 6 });

    fireEvent.click(getByRole("button", { name: i18n.t("common:save") }));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        walls: [
          expect.objectContaining({
            id: "wall-1",
            start: { x: 40, y: 10 },
            end: { x: 140, y: 10 },
          }),
        ],
      }),
    );
  });

  it("選択中の図形を矢印キーでグリッド1マス分移動できる (#870)", () => {
    const onSave = mock(() => undefined);
    const initialDocument = {
      ...createEmptyFloorPlanDocument(),
      shapes: [
        {
          id: "shape-1",
          kind: "rectangle" as const,
          x: 50,
          y: 60,
          width: 40,
          height: 30,
          rotation: 0,
          label: null,
        },
      ],
    };
    const { getByRole, container } = render(
      <I18nextProvider i18n={i18n}>
        <FloorPlanEditor initialDocument={initialDocument} onSave={onSave} />
      </I18nextProvider>,
    );
    const svg = getByRole("application");
    Object.defineProperty(svg, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ left: 0, top: 0, width: 600, height: 400 }),
    });

    const shapeGroup = container.querySelector("g rect")?.parentElement;
    // pointerdown selects without moving (no pointermove), leaving the
    // shape at its committed position but focused for keyboard input.
    fireEvent.pointerDown(shapeGroup as Element, { clientX: 70, clientY: 75, pointerId: 7 });
    fireEvent.pointerUp(svg, { clientX: 70, clientY: 75, pointerId: 7 });

    fireEvent.keyDown(svg, { key: "ArrowRight" });

    const rect = container.querySelector("g rect");
    expect(rect?.getAttribute("x")).toBe(String(50 + initialDocument.gridSize));
    expect(rect?.getAttribute("y")).toBe("60");

    fireEvent.click(getByRole("button", { name: i18n.t("common:save") }));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        shapes: [
          expect.objectContaining({ id: "shape-1", x: 50 + initialDocument.gridSize, y: 60 }),
        ],
      }),
    );
  });

  it("選択中の壁を矢印キーで移動すると両端が同じ量だけ動く (#870)", () => {
    const onSave = mock(() => undefined);
    const initialDocument = {
      ...createEmptyFloorPlanDocument(),
      walls: [{ id: "wall-1", start: { x: 10, y: 10 }, end: { x: 110, y: 10 }, thickness: 8 }],
    };
    const { getByRole, container } = render(
      <I18nextProvider i18n={i18n}>
        <FloorPlanEditor initialDocument={initialDocument} onSave={onSave} />
      </I18nextProvider>,
    );
    const svg = getByRole("application");
    Object.defineProperty(svg, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ left: 0, top: 0, width: 600, height: 400 }),
    });

    const line = container.querySelector("line");
    fireEvent.pointerDown(line as Element, { clientX: 10, clientY: 10, pointerId: 8 });
    fireEvent.pointerUp(svg, { clientX: 10, clientY: 10, pointerId: 8 });

    fireEvent.keyDown(svg, { key: "ArrowDown" });

    fireEvent.click(getByRole("button", { name: i18n.t("common:save") }));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        walls: [
          expect.objectContaining({
            id: "wall-1",
            start: { x: 10, y: 10 + initialDocument.gridSize },
            end: { x: 110, y: 10 + initialDocument.gridSize },
          }),
        ],
      }),
    );
  });

  it("壁要素はTab移動可能でEnterキーのみで選択・矢印キーで移動できる (#987)", () => {
    const onSave = mock(() => undefined);
    const initialDocument = {
      ...createEmptyFloorPlanDocument(),
      walls: [{ id: "wall-1", start: { x: 10, y: 10 }, end: { x: 110, y: 10 }, thickness: 8 }],
    };
    const { getByRole, container } = render(
      <I18nextProvider i18n={i18n}>
        <FloorPlanEditor initialDocument={initialDocument} onSave={onSave} />
      </I18nextProvider>,
    );
    const svg = getByRole("application");
    Object.defineProperty(svg, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ left: 0, top: 0, width: 600, height: 400 }),
    });

    const line = container.querySelector("line");
    expect(line).not.toBeNull();
    expect(line?.getAttribute("tabindex")).toBe("0");
    expect(line?.getAttribute("role")).toBe("button");

    // No pointer interaction at all: focus reaches the wall via Tab order
    // (tabIndex=0) and Enter selects it, matching keyboard-only usage.
    fireEvent.keyDown(line as Element, { key: "Enter" });
    fireEvent.keyDown(svg, { key: "ArrowDown" });

    fireEvent.click(getByRole("button", { name: i18n.t("common:save") }));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        walls: [
          expect.objectContaining({
            id: "wall-1",
            start: { x: 10, y: 10 + initialDocument.gridSize },
            end: { x: 110, y: 10 + initialDocument.gridSize },
          }),
        ],
      }),
    );
  });

  it("図形要素はTab移動可能でSpaceキーのみで選択・矢印キーで移動できる (#987)", () => {
    const onSave = mock(() => undefined);
    const initialDocument = {
      ...createEmptyFloorPlanDocument(),
      shapes: [
        {
          id: "shape-1",
          kind: "rectangle" as const,
          x: 50,
          y: 60,
          width: 40,
          height: 30,
          rotation: 0,
          label: null,
        },
      ],
    };
    const { getByRole, container } = render(
      <I18nextProvider i18n={i18n}>
        <FloorPlanEditor initialDocument={initialDocument} onSave={onSave} />
      </I18nextProvider>,
    );
    const svg = getByRole("application");
    Object.defineProperty(svg, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ left: 0, top: 0, width: 600, height: 400 }),
    });

    const shapeGroup = container.querySelector("g rect")?.parentElement;
    expect(shapeGroup).not.toBeNull();
    expect(shapeGroup?.getAttribute("tabindex")).toBe("0");
    expect(shapeGroup?.getAttribute("role")).toBe("button");

    fireEvent.keyDown(shapeGroup as Element, { key: " " });
    fireEvent.keyDown(svg, { key: "ArrowRight" });

    const rect = container.querySelector("g rect");
    expect(rect?.getAttribute("x")).toBe(String(50 + initialDocument.gridSize));
    expect(rect?.getAttribute("y")).toBe("60");

    fireEvent.click(getByRole("button", { name: i18n.t("common:save") }));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        shapes: [
          expect.objectContaining({ id: "shape-1", x: 50 + initialDocument.gridSize, y: 60 }),
        ],
      }),
    );
  });

  it("線ツール選択中はポインタ操作なしで矢印キー+Enterのみで壁を新規作成できる (#987)", () => {
    const onSave = mock(() => undefined);
    const { getByRole, container } = render(
      <I18nextProvider i18n={i18n}>
        <FloorPlanEditor initialDocument={createEmptyFloorPlanDocument()} onSave={onSave} />
      </I18nextProvider>,
    );
    const svg = getByRole("application");
    Object.defineProperty(svg, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ left: 0, top: 0, width: 600, height: 400 }),
    });
    fireEvent.click(getByRole("button", { name: i18n.t("common:mapToolWall") }));

    // Center of the 600x400 canvas is (300, 200); moving the keyboard
    // cursor left by one grid step (10) lands it at (290, 200) before any
    // start point exists — the crosshair should reflect that.
    fireEvent.keyDown(svg, { key: "ArrowLeft" });
    const cursorLine = container.querySelector('[data-testid="floor-plan-keyboard-cursor"] line');
    expect(cursorLine?.getAttribute("x1")).toBe("280");

    fireEvent.keyDown(svg, { key: "Enter" });
    expect(container.querySelector('[data-testid="floor-plan-keyboard-cursor"]')).toBeNull();

    fireEvent.keyDown(svg, { key: "ArrowRight" });
    fireEvent.keyDown(svg, { key: "Enter" });

    fireEvent.click(getByRole("button", { name: i18n.t("common:save") }));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        walls: [expect.objectContaining({ start: { x: 290, y: 200 }, end: { x: 300, y: 200 } })],
      }),
    );
  });

  it("矩形ツール選択中はポインタ操作なしで矢印キー+Enterのみで図形を新規作成できる (#987)", () => {
    const onSave = mock(() => undefined);
    const { getByRole, container } = render(
      <I18nextProvider i18n={i18n}>
        <FloorPlanEditor initialDocument={createEmptyFloorPlanDocument()} onSave={onSave} />
      </I18nextProvider>,
    );
    const svg = getByRole("application");
    Object.defineProperty(svg, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ left: 0, top: 0, width: 600, height: 400 }),
    });
    fireEvent.click(getByRole("button", { name: i18n.t("common:mapToolRectangle") }));

    fireEvent.keyDown(svg, { key: "ArrowUp" });
    fireEvent.keyDown(svg, { key: "Enter" });
    fireEvent.keyDown(svg, { key: "ArrowDown" });
    fireEvent.keyDown(svg, { key: "ArrowDown" });
    fireEvent.keyDown(svg, { key: "ArrowRight" });
    fireEvent.keyDown(svg, { key: "Enter" });

    expect(container.querySelector('[data-testid="floor-plan-drawing-preview"]')).toBeNull();
    fireEvent.click(getByRole("button", { name: i18n.t("common:save") }));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        shapes: [
          expect.objectContaining({ x: 300, y: 190, width: 10, height: 20, kind: "rectangle" }),
        ],
      }),
    );
  });

  it("壁を選択した後にツールを切り替えても、矢印キーは新規描画用のキーボードカーソルを動かす (#987)", () => {
    const onSave = mock(() => undefined);
    const initialDocument = {
      ...createEmptyFloorPlanDocument(),
      walls: [{ id: "wall-1", start: { x: 10, y: 10 }, end: { x: 110, y: 10 }, thickness: 8 }],
    };
    const { getAllByRole, getByRole, container } = render(
      <I18nextProvider i18n={i18n}>
        <FloorPlanEditor initialDocument={initialDocument} onSave={onSave} />
      </I18nextProvider>,
    );
    const svg = getByRole("application");
    Object.defineProperty(svg, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ left: 0, top: 0, width: 600, height: 400 }),
    });

    // Select the existing wall via keyboard first (Tab+Enter), same as a
    // real keyboard-only user would before deciding to draw a new one.
    const line = container.querySelector("line");
    fireEvent.keyDown(line as Element, { key: "Enter" });

    // Switch to the wall tool to draw a *new* wall, without ever pressing
    // Escape to clear the previous selection.
    fireEvent.click(getAllByRole("button", { name: i18n.t("common:mapToolWall") })[0]);
    fireEvent.keyDown(svg, { key: "ArrowRight" });

    // The arrow key must move the new-drawing keyboard cursor, not nudge the
    // still-selected pre-existing wall (regression: it used to move the
    // wall instead, silently blocking keyboard-only creation of a new one).
    expect(container.querySelector('[data-testid="floor-plan-keyboard-cursor"]')).not.toBeNull();

    fireEvent.click(getAllByRole("button", { name: i18n.t("common:save") })[0]);
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        walls: [
          expect.objectContaining({
            id: "wall-1",
            start: { x: 10, y: 10 },
            end: { x: 110, y: 10 },
          }),
        ],
      }),
    );
  });

  it("壁・図形が複数あっても一意なaria-labelを持つ (Tabで区別できる)", () => {
    const initialDocument = {
      ...createEmptyFloorPlanDocument(),
      walls: [
        { id: "wall-1", start: { x: 10, y: 10 }, end: { x: 110, y: 10 }, thickness: 8 },
        { id: "wall-2", start: { x: 10, y: 30 }, end: { x: 110, y: 30 }, thickness: 8 },
      ],
      shapes: [
        {
          id: "shape-1",
          kind: "rectangle" as const,
          x: 50,
          y: 60,
          width: 40,
          height: 30,
          rotation: 0,
          label: null,
        },
        {
          id: "shape-2",
          kind: "rectangle" as const,
          x: 150,
          y: 60,
          width: 40,
          height: 30,
          rotation: 0,
          label: null,
        },
      ],
    };
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <FloorPlanEditor initialDocument={initialDocument} onSave={mock(() => undefined)} />
      </I18nextProvider>,
    );

    const wallLabels = Array.from(container.querySelectorAll("line")).map((el) =>
      el.getAttribute("aria-label"),
    );
    expect(wallLabels).toHaveLength(2);
    expect(new Set(wallLabels).size).toBe(wallLabels.length);

    const shapeLabels = Array.from(container.querySelectorAll("g > rect")).map((rect) =>
      rect.parentElement?.getAttribute("aria-label"),
    );
    expect(shapeLabels).toHaveLength(2);
    expect(new Set(shapeLabels).size).toBe(shapeLabels.length);
  });

  it("マーカー配置モード中に既存の図形をポインタ操作しても選択状態にならない (#1034)", () => {
    const onSave = mock(() => undefined);
    const onStorageLocationMarkerChange = mock(() => undefined);
    const initialDocument = {
      ...createEmptyFloorPlanDocument(),
      shapes: [
        {
          id: "shape-1",
          kind: "rectangle" as const,
          x: 50,
          y: 60,
          width: 40,
          height: 30,
          rotation: 0,
          label: null,
        },
      ],
    };
    const { getByRole, container } = render(
      <I18nextProvider i18n={i18n}>
        <FloorPlanEditor
          initialDocument={initialDocument}
          onSave={onSave}
          storageLocations={[storageLocation]}
          selectedStorageLocationId={storageLocation.id}
          onSelectStorageLocation={() => undefined}
          onStorageLocationMarkerChange={onStorageLocationMarkerChange}
        />
      </I18nextProvider>,
    );
    const svg = getByRole("application");
    Object.defineProperty(svg, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ left: 0, top: 0, width: 600, height: 400 }),
    });

    fireEvent.click(getByRole("button", { name: i18n.t("common:mapPlaceMarker") }));

    const shapeGroup = container.querySelector("g rect")?.parentElement as Element;
    fireEvent.pointerDown(shapeGroup, { clientX: 60, clientY: 70, pointerId: 9 });
    fireEvent.pointerUp(svg, { clientX: 60, clientY: 70, pointerId: 9 });

    // Tapping the shape while placing a marker must place the marker (via
    // the bubbled event reaching the canvas), not select the shape.
    expect(onStorageLocationMarkerChange).toHaveBeenCalledWith({ x: 60, y: 70 });
    const rect = container.querySelector("g rect");
    expect(rect?.getAttribute("fill")).toBe("hsl(var(--primary) / 0.12)");
    expect(shapeGroup.getAttribute("aria-pressed")).toBe("false");
  });

  it("マーカー配置モード中は矢印キーでプレビュー位置を移動し、Enterで配置できる (#1033)", () => {
    const onSave = mock(() => undefined);
    const onStorageLocationMarkerChange = mock(() => undefined);
    const { getByRole, container, queryByTestId } = render(
      <I18nextProvider i18n={i18n}>
        <FloorPlanEditor
          initialDocument={createEmptyFloorPlanDocument()}
          onSave={onSave}
          storageLocations={[storageLocation]}
          selectedStorageLocationId={storageLocation.id}
          onSelectStorageLocation={() => undefined}
          onStorageLocationMarkerChange={onStorageLocationMarkerChange}
        />
      </I18nextProvider>,
    );
    const svg = getByRole("application");
    Object.defineProperty(svg, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ left: 0, top: 0, width: 600, height: 400 }),
    });

    fireEvent.click(getByRole("button", { name: i18n.t("common:mapPlaceMarker") }));

    // Center of the 600x400 canvas is (300, 200); one ArrowLeft step (grid
    // size 10) should move the marker preview to (290, 200).
    fireEvent.keyDown(svg, { key: "ArrowLeft" });
    const preview = container.querySelector('[data-testid="floor-plan-marker-preview"]');
    expect(preview?.getAttribute("cx")).toBe("290");
    expect(preview?.getAttribute("cy")).toBe("200");

    fireEvent.keyDown(svg, { key: "Enter" });

    expect(onStorageLocationMarkerChange).toHaveBeenCalledWith({ x: 290, y: 200 });
    // Marker mode is exited and the preview cleared after commit, matching
    // pointerUp's handling of marker placement.
    expect(queryByTestId("floor-plan-marker-preview")).toBeNull();
    expect(getByRole("button", { name: i18n.t("common:mapPlaceMarker") })).not.toBeNull();
  });

  it("選択中の保管場所に既存マーカーがあるときだけ削除ボタンが有効になる (#1034)", () => {
    const onSave = mock(() => undefined);
    const onDeleteStorageLocationMarker = mock(() => undefined);
    const marker = makeMarker();
    const { getByRole } = render(
      <I18nextProvider i18n={i18n}>
        <FloorPlanEditor
          initialDocument={createEmptyFloorPlanDocument()}
          onSave={onSave}
          storageLocations={[storageLocation]}
          selectedStorageLocationId={storageLocation.id}
          onSelectStorageLocation={() => undefined}
          storageLocationMarkers={[marker]}
          onDeleteStorageLocationMarker={onDeleteStorageLocationMarker}
        />
      </I18nextProvider>,
    );

    const deleteButton = getByRole("button", {
      name: i18n.t("common:mapDeleteMarker"),
    }) as HTMLButtonElement;
    expect(deleteButton.disabled).toBe(false);
    fireEvent.click(deleteButton);
    expect(onDeleteStorageLocationMarker).toHaveBeenCalledWith(marker);
  });

  it("選択中の保管場所にマーカーがなければ削除ボタンは無効になる (#1034)", () => {
    const onSave = mock(() => undefined);
    const onDeleteStorageLocationMarker = mock(() => undefined);
    const { getByRole } = render(
      <I18nextProvider i18n={i18n}>
        <FloorPlanEditor
          initialDocument={createEmptyFloorPlanDocument()}
          onSave={onSave}
          storageLocations={[storageLocation]}
          selectedStorageLocationId={storageLocation.id}
          onSelectStorageLocation={() => undefined}
          storageLocationMarkers={[]}
          onDeleteStorageLocationMarker={onDeleteStorageLocationMarker}
        />
      </I18nextProvider>,
    );

    const deleteButton = getByRole("button", {
      name: i18n.t("common:mapDeleteMarker"),
    }) as HTMLButtonElement;
    expect(deleteButton.disabled).toBe(true);
  });
});

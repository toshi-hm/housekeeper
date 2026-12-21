import { fireEvent, render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, mock } from "bun:test";
import { type ReactNode } from "react";
import { I18nextProvider } from "react-i18next";

import type { MenuShoppingCandidate } from "@/lib/menuShopping";

import i18n from "../../lib/i18n";
import { expectNoA11yViolations } from "../../test/a11y";
import { MenuShoppingSheet } from "./MenuShoppingSheet";

const wrapper = ({ children }: { children: ReactNode }) => (
  <I18nextProvider i18n={i18n}>{children}</I18nextProvider>
);

const candidates: MenuShoppingCandidate[] = [
  {
    key: "egg",
    name: "卵",
    linkedItemId: "item-egg",
    reason: "short",
    desiredUnits: 1,
    alreadyPlanned: false,
  },
  {
    key: "salmon",
    name: "鮭",
    linkedItemId: null,
    reason: "missing",
    desiredUnits: 1,
    alreadyPlanned: false,
  },
  {
    key: "salt",
    name: "塩",
    linkedItemId: null,
    reason: "unlinked",
    desiredUnits: 1,
    alreadyPlanned: false,
  },
  {
    key: "milk",
    name: "牛乳",
    linkedItemId: "item-milk",
    reason: "short",
    desiredUnits: 1,
    alreadyPlanned: true,
  },
];

const renderSheet = (props: Partial<Parameters<typeof MenuShoppingSheet>[0]> = {}) => {
  const onSubmit = mock((items: MenuShoppingCandidate[]) => items.length);
  const onClose = mock(() => {});
  const utils = render(
    <MenuShoppingSheet
      open
      recipeName="親子丼"
      candidates={candidates}
      onSubmit={onSubmit}
      onClose={onClose}
      {...props}
    />,
    { wrapper },
  );
  return { ...utils, onSubmit, onClose };
};

const checkbox = (getByRole: ReturnType<typeof render>["getByRole"], name: string) =>
  getByRole("checkbox", { name: new RegExp(name) }) as HTMLInputElement;

describe("MenuShoppingSheet", () => {
  it("keeps unedited quantities dynamic after focus and blur", async () => {
    const user = userEvent.setup();
    const props = {
      recipeName: "親子丼",
      candidates: [{ ...candidates[0]!, desiredUnits: 2 }],
      onSubmit: mock(() => {}),
      onClose: () => {},
    };
    const { getByRole, rerender } = render(<MenuShoppingSheet open {...props} />, { wrapper });
    await user.click(getByRole("spinbutton"));
    await user.tab();
    rerender(
      <MenuShoppingSheet open {...props} candidates={[{ ...candidates[0]!, desiredUnits: 4 }]} />,
    );
    expect((getByRole("spinbutton") as HTMLInputElement).value).toBe("4");
  });

  it("submits edited quantities, preserves edits on refresh, and resets when reopened", async () => {
    const user = userEvent.setup();
    const initial = [{ ...candidates[0]!, desiredUnits: 2 }];
    const onSubmit = mock(() => {});
    const props = { recipeName: "親子丼", candidates: initial, onSubmit, onClose: () => {} };
    const { getByRole, rerender } = render(<MenuShoppingSheet open {...props} />, { wrapper });
    const quantity = getByRole("spinbutton") as HTMLInputElement;
    expect(quantity.value).toBe("2");
    await user.clear(quantity);
    await user.type(quantity, "5");
    rerender(
      <MenuShoppingSheet open {...props} candidates={[{ ...initial[0]!, desiredUnits: 3 }]} />,
    );
    expect((getByRole("spinbutton") as HTMLInputElement).value).toBe("5");
    await user.click(
      getByRole("button", { name: i18n.t("menu:shoppingSheetSubmit", { count: 1 }) }),
    );
    expect(onSubmit).toHaveBeenCalledWith([{ ...initial[0], desiredUnits: 5 }]);
    rerender(<MenuShoppingSheet open={false} {...props} />);
    rerender(<MenuShoppingSheet open {...props} />);
    expect((getByRole("spinbutton") as HTMLInputElement).value).toBe("2");
  });

  it.each(["", "0", "-2", "1.2", "9999999999"])("normalizes quantity %p on blur", async (text) => {
    const user = userEvent.setup();
    const { getByRole } = renderSheet({ candidates: [candidates[0]!] });
    const input = getByRole("spinbutton") as HTMLInputElement;
    await user.clear(input);
    if (text) await user.type(input, text);
    await user.tab();
    expect(input.value).toBe(text === "1.2" ? "2" : text === "9999999999" ? "2147483647" : "1");
  });

  it("disables quantities for unselected, already planned and saving candidates", () => {
    const { getAllByRole, unmount } = renderSheet();
    expect(getAllByRole("spinbutton").map((input) => (input as HTMLInputElement).disabled)).toEqual(
      [false, false, true, true],
    );
    unmount();
    const saving = renderSheet({ isSaving: true });
    expect(
      saving.getAllByRole("spinbutton").every((input) => (input as HTMLInputElement).disabled),
    ).toBe(true);
  });

  it("open=false なら何も描画しない", () => {
    const { container } = render(
      <MenuShoppingSheet
        open={false}
        recipeName="親子丼"
        candidates={candidates}
        onSubmit={() => {}}
        onClose={() => {}}
      />,
      { wrapper },
    );
    expect(container.innerHTML).toBe("");
  });

  it("不足・在庫削除済みは選択済み、未紐づけは未選択、追加済みは選べない", async () => {
    const { getByRole, getByText, baseElement } = renderSheet();
    expect(
      getByRole("dialog", { name: i18n.t("menu:shoppingSheetTitle", { name: "親子丼" }) }),
    ).toBeDefined();
    expect(checkbox(getByRole, "卵").checked).toBe(true);
    expect(checkbox(getByRole, "鮭").checked).toBe(true);
    expect(checkbox(getByRole, "塩").checked).toBe(false);
    expect(checkbox(getByRole, "牛乳").checked).toBe(false);
    expect(checkbox(getByRole, "牛乳").disabled).toBe(true);
    expect(getByText(i18n.t("menu:shoppingAlreadyPlanned"))).toBeDefined();
    expect(getByText(i18n.t("menu:shoppingReasonMissing"))).toBeDefined();
    expect(getByText(i18n.t("menu:shoppingReasonUnlinked"))).toBeDefined();
    await expectNoA11yViolations(baseElement);
  });

  it("選択を切り替えて、選んだ候補の key で onSubmit する", () => {
    const { getByRole, onSubmit } = renderSheet();
    fireEvent.click(checkbox(getByRole, "鮭"));
    fireEvent.click(checkbox(getByRole, "塩"));
    fireEvent.click(
      getByRole("button", { name: i18n.t("menu:shoppingSheetSubmit", { count: 2 }) }),
    );
    expect(onSubmit).toHaveBeenCalledWith([candidates[0], candidates[2]]);
  });

  it("何も選んでいなければ追加ボタンは押せない", () => {
    const { getByRole, onSubmit } = renderSheet();
    fireEvent.click(checkbox(getByRole, "卵"));
    fireEvent.click(checkbox(getByRole, "鮭"));
    const submit = getByRole("button", {
      name: i18n.t("menu:shoppingSheetSubmit", { count: 0 }),
    }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.submit(submit.closest("form")!);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("キャンセルで onClose、保存中は閉じられない", () => {
    const { getByRole, onClose, unmount } = renderSheet();
    fireEvent.click(getByRole("button", { name: i18n.t("common:cancel") }));
    expect(onClose).toHaveBeenCalledTimes(1);
    unmount();

    const saving = renderSheet({ isSaving: true });
    expect(
      (saving.getByRole("button", { name: i18n.t("common:cancel") }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(checkbox(saving.getByRole, "卵").disabled).toBe(true);
  });

  it("title で見出しを差し替え、recipeNames があれば使うレシピ名を並べる (#1347)", async () => {
    const { getByRole, getByText, baseElement } = renderSheet({
      title: "12/8 (火) の食材を買い物リストへ",
      candidates: [
        { ...candidates[0]!, recipeNames: ["卵焼き", "親子丼"] },
        { ...candidates[2]!, recipeNames: ["味噌汁"] },
      ],
    });
    expect(getByRole("dialog", { name: "12/8 (火) の食材を買い物リストへ" })).toBeDefined();
    expect(getByText(/卵焼き.*親子丼/)).toBeDefined();
    expect(getByText("味噌汁")).toBeDefined();
    await expectNoA11yViolations(baseElement);
  });

  it("開いている間に新しく出た候補は既定の選択を足し、外した候補は選び直さない (#1360)", () => {
    const { getByRole, rerender } = renderSheet();
    // 卵の選択を外してから候補が増える
    fireEvent.click(checkbox(getByRole, "卵"));
    expect(checkbox(getByRole, "卵").checked).toBe(false);

    const next: MenuShoppingCandidate[] = [
      ...candidates,
      {
        key: "rice",
        name: "米",
        linkedItemId: "item-rice",
        reason: "short",
        desiredUnits: 1,
        alreadyPlanned: false,
      },
      {
        key: "pepper",
        name: "胡椒",
        linkedItemId: null,
        reason: "unlinked",
        desiredUnits: 1,
        alreadyPlanned: false,
      },
    ];
    rerender(
      <MenuShoppingSheet
        open
        recipeName="親子丼"
        candidates={next}
        onSubmit={() => {}}
        onClose={() => {}}
      />,
    );
    expect(checkbox(getByRole, "米").checked).toBe(true);
    expect(checkbox(getByRole, "胡椒").checked).toBe(false);
    expect(checkbox(getByRole, "卵").checked).toBe(false);
    expect(checkbox(getByRole, "鮭").checked).toBe(true);
  });
});

import { fireEvent, render, waitFor, within } from "@testing-library/react";
import { describe, expect, it, mock } from "bun:test";
import { I18nextProvider } from "react-i18next";

import i18n from "@/lib/i18n";

import { QuickAddSelect } from "./QuickAddSelect";

const renderSelect = (props: Partial<React.ComponentProps<typeof QuickAddSelect>> = {}) => {
  const onChange = mock(() => {});
  const onDelete = mock(() => Promise.resolve());
  const result = render(
    <I18nextProvider i18n={i18n}>
      <QuickAddSelect
        value="custom"
        onChange={onChange}
        options={[
          { value: "preset", label: "Preset" },
          { value: "custom", label: "Custom" },
        ]}
        onAdd={() => Promise.resolve()}
        onDelete={onDelete}
        {...props}
      />
    </I18nextProvider>,
  );
  return { ...result, onChange, onDelete };
};

const confirmDelete = (getByRole: ReturnType<typeof render>["getByRole"]) =>
  fireEvent.click(
    within(getByRole("alertdialog")).getByRole("button", { name: i18n.t("common:delete") }),
  );

describe("QuickAddSelect deletion", () => {
  it("clears a selected master-data reference by default", async () => {
    const { getByRole, getAllByRole, onChange, onDelete } = renderSelect();
    fireEvent.click(getByRole("button", { name: /Custom/i }));
    fireEvent.click(getAllByRole("button", { name: i18n.t("common:delete") })[1]!);

    confirmDelete(getByRole);
    await waitFor(() => expect(onDelete).toHaveBeenCalledWith("custom"));
    expect(onChange).toHaveBeenCalledWith("");
  });

  it("keeps copied text selected when its custom-unit row is deleted", async () => {
    const { getByRole, getAllByRole, onChange, onDelete } = renderSelect({
      allowClear: false,
      clearSelectionOnDelete: false,
    });
    fireEvent.click(getByRole("button", { name: /Custom/i }));
    fireEvent.click(getAllByRole("button", { name: i18n.t("common:delete") })[1]!);

    confirmDelete(getByRole);
    await waitFor(() => expect(onDelete).toHaveBeenCalledWith("custom"));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("deletes the focused option via the Delete key, without ever clicking the delete button (#774)", async () => {
    const { getByRole, getAllByRole, onDelete } = renderSelect();
    fireEvent.click(getByRole("button", { name: /Custom/i }));

    const presetOption = getAllByRole("option", { name: /Preset/i })[0]!;
    fireEvent.keyDown(presetOption, { key: "Delete" });

    confirmDelete(getByRole);
    await waitFor(() => expect(onDelete).toHaveBeenCalledWith("preset"));
  });

  it("deletes the focused option via the Backspace key (Mac physical delete key) (#774)", async () => {
    const { getByRole, getAllByRole, onDelete } = renderSelect();
    fireEvent.click(getByRole("button", { name: /Custom/i }));

    const customOption = getAllByRole("option", { name: /Custom/i })[0]!;
    fireEvent.keyDown(customOption, { key: "Backspace" });

    confirmDelete(getByRole);
    await waitFor(() => expect(onDelete).toHaveBeenCalledWith("custom"));
  });

  it("does not attempt to delete the clear/no-selection pseudo-option", () => {
    const { getByRole, getByText, onDelete } = renderSelect();
    fireEvent.click(getByRole("button", { name: /Custom/i }));

    const clearOption = getByText(i18n.t("common:select"));
    fireEvent.keyDown(clearOption, { key: "Delete" });

    expect(onDelete).not.toHaveBeenCalled();
  });

  it("asks before deleting, and cancelling keeps the option", () => {
    const { getByRole, getAllByRole, queryByRole, onDelete } = renderSelect();
    fireEvent.click(getByRole("button", { name: /Custom/i }));
    fireEvent.click(getAllByRole("button", { name: i18n.t("common:delete") })[0]!);

    const dialog = getByRole("alertdialog");
    expect(dialog.textContent).toContain("Preset");
    expect(onDelete).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: i18n.t("common:cancel") }));
    expect(queryByRole("alertdialog")).toBeNull();
    expect(onDelete).not.toHaveBeenCalled();
  });

  it("confirming inside a form does not submit it", () => {
    const onSubmit = mock((e: React.FormEvent) => e.preventDefault());
    const { getByRole, getAllByRole } = render(
      <I18nextProvider i18n={i18n}>
        <form onSubmit={onSubmit}>
          <QuickAddSelect
            value=""
            onChange={() => {}}
            options={[{ value: "a", label: "Alpha" }]}
            onAdd={() => Promise.resolve()}
            onDelete={() => Promise.resolve()}
          />
        </form>
      </I18nextProvider>,
    );
    fireEvent.click(getAllByRole("button")[0]!);
    fireEvent.click(getAllByRole("button", { name: i18n.t("common:delete") })[0]!);
    confirmDelete(getByRole);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("Escape closes only the list, not a surrounding dialog", () => {
    const onDocumentKey = mock(() => {});
    document.addEventListener("keydown", onDocumentKey);
    const { getByRole, getAllByRole, queryByRole } = renderSelect();
    fireEvent.click(getByRole("button", { name: /Custom/i }));
    fireEvent.keyDown(getAllByRole("option")[1]!, { key: "Escape" });
    document.removeEventListener("keydown", onDocumentKey);

    expect(queryByRole("listbox")).toBeNull();
    expect(onDocumentKey).not.toHaveBeenCalled();
  });
});

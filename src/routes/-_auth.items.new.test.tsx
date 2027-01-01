import { fireEvent, render } from "@testing-library/react";
import { afterEach, expect, spyOn, test } from "bun:test";
import { useState } from "react";

import * as NewItemPageModule from "@/components/pages/NewItemPage";

import { Route } from "./_auth.items.new";

const spies: ReturnType<typeof spyOn>[] = [];
afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore();
});

test("複製の画面から「追加」に移ると、複製した内容を残さず作り直す", () => {
  const StubPage = ({ cloneFrom }: { cloneFrom?: string }) => {
    const [name, setName] = useState(cloneFrom ?? "");
    return <input aria-label="name" value={name} onChange={(e) => setName(e.target.value)} />;
  };
  let search: { cloneFrom?: string } = { cloneFrom: "item-1" };
  spies.push(
    spyOn(NewItemPageModule, "NewItemPage").mockImplementation(StubPage as never),
    spyOn(Route, "useSearch").mockImplementation((() => search) as never),
  );
  const Page = Route.options.component as React.ComponentType;
  const { getByLabelText, rerender } = render(<Page />);
  const field = () => getByLabelText("name") as HTMLInputElement;
  fireEvent.change(field(), { target: { value: "複製した商品" } });
  search = {};
  rerender(<Page />);
  expect(field().value).toBe("");
});

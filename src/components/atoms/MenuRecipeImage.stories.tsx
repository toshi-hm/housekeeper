import type { Meta, StoryObj } from "@storybook/react";

import { MenuRecipeImage } from "./MenuRecipeImage";

const SAMPLE_IMAGE =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="#f97316"/><circle cx="48" cy="48" r="28" fill="#fde68a"/></svg>',
  );

const meta = {
  component: MenuRecipeImage,
  tags: ["autodocs"],
  args: { className: "h-12 w-12 rounded-md" },
} satisfies Meta<typeof MenuRecipeImage>;

export default meta;
type Story = StoryObj<typeof meta>;

export const NoImage: Story = {
  args: { imagePath: null },
};

export const WithImage: Story = {
  args: { imagePath: "household-id/recipe-id.webp", src: SAMPLE_IMAGE, alt: "鮭の塩焼き" },
};

export const Large: Story = {
  args: {
    imagePath: "household-id/recipe-id.webp",
    src: SAMPLE_IMAGE,
    className: "h-40 w-full rounded-lg",
  },
};

// 画像の読み込みに失敗したらアイコンに切り替わる
export const LoadError: Story = {
  args: { imagePath: "household-id/recipe-id.webp", src: "https://example.invalid/broken.jpg" },
};

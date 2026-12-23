import { describe, expect, test } from "bun:test";

const css = await Bun.file(new URL("../index.css", import.meta.url)).text();

type Rgb = [number, number, number];

const readTokens = (selector: ":root" | ".dark"): Map<string, Rgb> => {
  const block = css.split(`\n${selector} {`)[1]?.split("\n}")[0] ?? "";
  const tokens = new Map<string, Rgb>();
  for (const [, name, h, s, l] of block.matchAll(/--([\w-]+): ([\d.]+) ([\d.]+)% ([\d.]+)%;/g)) {
    const [hue, sat, light] = [Number(h), Number(s) / 100, Number(l) / 100];
    const a = sat * Math.min(light, 1 - light);
    const channel = (n: number) => {
      const k = (n + hue / 30) % 12;
      return light - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    };
    tokens.set(name ?? "", [channel(0), channel(8), channel(4)]);
  }
  return tokens;
};

const luminance = (color: Rgb): number => {
  const [r, g, b] = color.map((v) =>
    v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4,
  ) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const contrast = (a: Rgb, b: Rgb): number => {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

const over = (top: Rgb, bottom: Rgb, alpha: number): Rgb =>
  top.map((v, i) => v * alpha + (bottom[i] ?? 0) * (1 - alpha)) as Rgb;

describe.each([":root", ".dark"] as const)(
  "status text contrast in %s (WCAG AA 4.5:1)",
  (theme) => {
    const tokens = readTokens(theme);
    const get = (name: string): Rgb => {
      const value = tokens.get(name);
      if (!value) throw new Error(`missing token --${name}`);
      return value;
    };

    test.each([
      ["destructive-text", "card", 1],
      ["destructive-text", "background", 1],
      ["destructive-text", "muted", 1],
      ["destructive-text", "destructive", 0.05],
      ["destructive-text", "destructive", 0.1],
      ["destructive-text", "destructive", 0.2],
      ["muted-foreground", "background", 1],
      ["muted-foreground", "muted", 1],
      ["muted-foreground", "primary", 0.05],
      ["muted-foreground", "primary", 0.1],
      ["muted-foreground", "destructive", 0.1],
      ["warning-text", "card", 1],
      ["warning-text", "background", 1],
      ["warning-text", "muted", 1],
      ["destructive-foreground", "destructive", 1],
      ["destructive-foreground", "destructive", 0.9],
      ["warning-foreground", "warning", 1],
      ["warning-foreground", "warning", 0.8],
      ["popover-foreground", "popover", 1],
    ] as const)("%s on %s at opacity %d", (text, surface, alpha) => {
      const background = over(get(surface), get("background"), alpha);
      expect(contrast(get(text), background)).toBeGreaterThanOrEqual(4.5);
    });

    test("text-warning / text-destructive use the text tokens", () => {
      expect(css).toContain("--text-color-warning: hsl(var(--warning-text));");
      expect(css).toContain("--text-color-destructive: hsl(var(--destructive-text));");
    });
  },
);

describe("chart colors (#1452)", () => {
  test("legend, axis and tooltip text override the Recharts defaults", () => {
    expect(css).toMatch(
      /\.recharts-legend-item-text \{\s+color: hsl\(var\(--foreground\)\) !important;/,
    );
    expect(css).toMatch(
      /\.recharts-cartesian-axis-tick-value \{\s+fill: hsl\(var\(--muted-foreground\)\);/,
    );
    expect(css).toMatch(
      /\.recharts-default-tooltip \{\s+background-color: hsl\(var\(--popover\)\) !important;\s+border-color: hsl\(var\(--border\)\) !important;\s+color: hsl\(var\(--popover-foreground\)\) !important;/,
    );
    expect(css).toMatch(
      /\.recharts-tooltip-item \{\s+color: hsl\(var\(--popover-foreground\)\) !important;/,
    );
  });

  test.each(["ExpiryChart", "ConsumptionChart", "WasteStatsChart"])(
    "%s series reach 3:1 on both backgrounds",
    async (name) => {
      const source = await Bun.file(
        new URL(`../components/organisms/${name}.tsx`, import.meta.url),
      ).text();
      const colors = [...source.matchAll(/"#([\da-f]{6})"/g)].map(([, hex = ""]) => hex);
      expect(colors.length).toBeGreaterThan(3);
      for (const theme of [":root", ".dark"] as const) {
        const background = readTokens(theme).get("background") as Rgb;
        for (const hex of colors) {
          const color = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as Rgb;
          expect(contrast(color, background)).toBeGreaterThanOrEqual(3);
        }
      }
    },
  );
});

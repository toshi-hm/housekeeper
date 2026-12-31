import { z } from "zod";

export const dashboardSearchSchema = z.object({
  q: z.string().optional().default(""),
  cat: z.string().optional().default(""),
  loc: z.string().optional().default(""),
  expiry: z.string().optional().default(""),
  /** 種別タブ（すべて/食料品/日用品）。不正値は parseItemTypeTab で "all" に丸める。 */
  type: z.string().optional().default("all"),
});

export type DashboardSearch = z.infer<typeof dashboardSearchSchema>;

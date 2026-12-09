/**
 * menu-images の孤立オブジェクト（どのレシピからも参照されていないもの）を消す。
 * docs/specs/features/agent-menu.md §4.6。
 */

export interface OrphanMenuImageStore {
  /** 参照されておらず猶予時間を過ぎたオブジェクト名を古い順に最大 limit 件返す */
  listOrphans(limit: number): Promise<string[]>;
  /** Storage API で削除し、実際に削除できたオブジェクト名を返す（消せなかったものはエラーにならず含まれない） */
  remove(paths: string[]): Promise<string[]>;
}

export interface CleanupResult {
  removed: number;
  batches: number;
  /** maxBatches に達して打ち切った（残りは次回） */
  truncated: boolean;
}

export const BATCH_SIZE = 500;
export const MAX_BATCHES = 20;

export const cleanupOrphanMenuImages = async (
  store: OrphanMenuImageStore,
  { batchSize = BATCH_SIZE, maxBatches = MAX_BATCHES } = {},
): Promise<CleanupResult> => {
  let removed = 0;
  let batches = 0;
  while (batches < maxBatches) {
    const paths = await store.listOrphans(batchSize);
    if (paths.length === 0) return { removed, batches, truncated: false };
    const deleted = await store.remove(paths);
    removed += deleted.length;
    batches += 1;
    // 1 件も消せなかったら次の一覧も同じになるので打ち切る（残りは翌日。ログで気づけるようにする）
    if (deleted.length === 0) return { removed, batches, truncated: true };
    // 削除できたものは次の一覧に出ないので、件数が上限未満ならこれで終わり
    if (paths.length < batchSize) return { removed, batches, truncated: false };
  }
  return { removed, batches, truncated: true };
};

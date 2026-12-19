import { describe, expect, test } from "bun:test";

import { OfflineError } from "@/lib/requireOnline";
import {
  classifySaveError,
  getErrorDetail,
  isNetworkFetchError,
  isPermanentReplayError,
  isSchemaMismatchError,
} from "@/lib/supabaseErrors";

/** PostgREST が返すエラーオブジェクトの最小形。 */
const postgrestError = (code: string, message: string) => ({
  code,
  message,
  details: null,
  hint: null,
});

describe("isSchemaMismatchError", () => {
  test("送信した列がスキーマキャッシュに無い場合 (PGRST204) を検出する", () => {
    // 本番DBに 20260801000001_add_expiry_type_to_items.sql が未適用のまま
    // アイテムを保存したときに実際に返るエラー。
    const error = postgrestError(
      "PGRST204",
      "Could not find the 'expiry_type' column of 'items' in the schema cache",
    );
    expect(isSchemaMismatchError(error)).toBe(true);
  });

  test("RPC がスキーマキャッシュに無い場合 (PGRST202) を検出する", () => {
    const error = postgrestError(
      "PGRST202",
      "Could not find the function public.import_items_batch",
    );
    expect(isSchemaMismatchError(error)).toBe(true);
  });

  test("Postgres の undefined_column / undefined_table / undefined_function を検出する", () => {
    expect(
      isSchemaMismatchError(postgrestError("42703", 'column "store_name" does not exist')),
    ).toBe(true);
    expect(
      isSchemaMismatchError(postgrestError("42P01", 'relation "meal_plans" does not exist')),
    ).toBe(true);
    expect(
      isSchemaMismatchError(
        postgrestError("42883", "function public.bulk_consume_items does not exist"),
      ),
    ).toBe(true);
  });

  test("RLS 違反などスキーマずれ以外のDBエラーは false", () => {
    expect(
      isSchemaMismatchError(
        postgrestError("42501", 'new row violates row-level security policy for table "items"'),
      ),
    ).toBe(false);
    expect(isSchemaMismatchError(postgrestError("23505", "duplicate key value"))).toBe(false);
  });

  test("code を持たないエラーは false", () => {
    expect(isSchemaMismatchError(new Error("boom"))).toBe(false);
    expect(isSchemaMismatchError(new OfflineError())).toBe(false);
    expect(isSchemaMismatchError(null)).toBe(false);
    expect(isSchemaMismatchError(undefined)).toBe(false);
    expect(isSchemaMismatchError("PGRST204")).toBe(false);
  });

  test("code が文字列でない場合は false", () => {
    expect(isSchemaMismatchError({ code: 42703 })).toBe(false);
  });
});

describe("isNetworkFetchError", () => {
  test("Chrome/Edgeのfetch失敗メッセージ(Failed to fetch)を検出する", () => {
    expect(isNetworkFetchError(new TypeError("Failed to fetch"))).toBe(true);
  });

  test("Firefoxのfetch失敗メッセージ(NetworkError)を検出する", () => {
    expect(
      isNetworkFetchError(new TypeError("NetworkError when attempting to fetch resource.")),
    ).toBe(true);
  });

  test("大文字小文字を区別しない", () => {
    expect(isNetworkFetchError(new TypeError("FAILED TO FETCH"))).toBe(true);
  });

  test("TypeErrorでも無関係なメッセージなら false", () => {
    expect(isNetworkFetchError(new TypeError("Cannot read properties of undefined"))).toBe(false);
  });

  test("TypeError以外(通常のErrorやPostgrestError)は false", () => {
    expect(isNetworkFetchError(new Error("Failed to fetch"))).toBe(false);
    expect(isNetworkFetchError({ code: "23505", message: "duplicate key value" })).toBe(false);
    expect(isNetworkFetchError(null)).toBe(false);
    expect(isNetworkFetchError(undefined)).toBe(false);
  });
});

describe("isNetworkFetchError (#1398: postgrest-js / auth-js が返す通信失敗)", () => {
  test("postgrest-js が変換した TypeError: Failed to fetch を Error でラップしても検出する", () => {
    expect(isNetworkFetchError(new Error("TypeError: Failed to fetch"))).toBe(true);
    expect(isNetworkFetchError({ code: "", message: "TypeError: Failed to fetch" })).toBe(true);
    expect(
      isNetworkFetchError(new Error("TypeError: NetworkError when attempting to fetch resource.")),
    ).toBe(true);
    expect(isNetworkFetchError(new Error("FetchError: fetch failed"))).toBe(true);
  });

  test("Safari の TypeError: Load failed を検出する（生の TypeError / ラップ後の両方）", () => {
    expect(isNetworkFetchError(new TypeError("Load failed"))).toBe(true);
    expect(isNetworkFetchError(new Error("TypeError: Load failed"))).toBe(true);
    expect(isNetworkFetchError({ code: "", message: "TypeError: Load failed" })).toBe(true);
  });

  test("auth-js の AuthRetryableFetchError を検出する", () => {
    const error = new Error("Failed to fetch");
    error.name = "AuthRetryableFetchError";
    expect(isNetworkFetchError(error)).toBe(true);
  });

  test("先頭が TypeError でない文言や、他の認証エラーは false", () => {
    expect(isNetworkFetchError(new Error("could not fetch the item"))).toBe(false);
    expect(isNetworkFetchError(new Error("TypeError: x is not a function"))).toBe(false);
    const authError = new Error("Auth session missing!");
    authError.name = "AuthSessionMissingError";
    expect(isNetworkFetchError(authError)).toBe(false);
  });
});

describe("isPermanentReplayError", () => {
  test("PostgreSQLの制約違反系コードを恒久的エラーとして検出する", () => {
    expect(isPermanentReplayError(postgrestError("23502", 'null value in column "name"'))).toBe(
      true,
    );
    expect(isPermanentReplayError(postgrestError("23503", "violates foreign key constraint"))).toBe(
      true,
    );
    expect(isPermanentReplayError(postgrestError("23514", "violates check constraint"))).toBe(true);
    expect(
      isPermanentReplayError(postgrestError("22P02", "invalid input syntax for type uuid")),
    ).toBe(true);
    expect(
      isPermanentReplayError(postgrestError("42501", "new row violates row-level security policy")),
    ).toBe(true);
  });

  test("コードが失われた(new Error(message)でラップされた)場合もメッセージ文言から検出する", () => {
    // useShoppingList.ts の upsertShoppingItem 等は PostgrestError を
    // `throw new Error(error.message)` でラップしており、.code は失われる。
    expect(
      isPermanentReplayError(new Error('null value in column "name" violates not-null constraint')),
    ).toBe(true);
    expect(isPermanentReplayError(new Error("invalid input syntax for type integer"))).toBe(true);
  });

  test("一意制約違反(23505)は恒久的エラーとして扱わない(状況次第で回復し得るため)", () => {
    expect(isPermanentReplayError(postgrestError("23505", "duplicate key value"))).toBe(false);
  });

  test("スキーマ不一致(マイグレーション未適用)は恒久的エラーとして扱わない", () => {
    expect(
      isPermanentReplayError(postgrestError("PGRST204", "Could not find the 'expiry_type' column")),
    ).toBe(false);
  });

  test("コード・メッセージのどちらも持たないエラーは恒久的エラーとして扱わない", () => {
    expect(isPermanentReplayError(new Error("Not authenticated"))).toBe(false);
    expect(isPermanentReplayError(new OfflineError())).toBe(false);
    expect(isPermanentReplayError(null)).toBe(false);
    expect(isPermanentReplayError(undefined)).toBe(false);
  });
});

describe("classifySaveError", () => {
  test("RLS 拒否はコードでもメッセージでも permission", () => {
    expect(classifySaveError(postgrestError("42501", "permission denied"))).toBe("permission");
    expect(
      classifySaveError(
        new Error('new row violates row-level security policy for table "shopping_list_items"'),
      ),
    ).toBe("permission");
  });

  test("制約違反・不正な入力値は invalidInput", () => {
    expect(classifySaveError(postgrestError("23514", "violates check constraint"))).toBe(
      "invalidInput",
    );
    expect(classifySaveError(new Error('invalid input syntax for type integer: "abc"'))).toBe(
      "invalidInput",
    );
    expect(classifySaveError(postgrestError("22003", "numeric field overflow"))).toBe(
      "invalidInput",
    );
  });

  test("一意制約違反は duplicate", () => {
    expect(classifySaveError(postgrestError("23505", "duplicate key value"))).toBe("duplicate");
  });

  test("未ログインは auth、fetch 失敗は network、スキーマ不一致は schemaMismatch", () => {
    expect(classifySaveError(new Error("Not authenticated"))).toBe("auth");
    expect(classifySaveError(new TypeError("Failed to fetch"))).toBe("network");
    // postgrest-js が fetch 失敗を変換して返す形
    expect(classifySaveError({ message: "TypeError: Failed to fetch", code: "" })).toBe("network");
    expect(classifySaveError(postgrestError("PGRST204", "column not found"))).toBe(
      "schemaMismatch",
    );
  });

  test("判別できないものは unknown", () => {
    expect(classifySaveError(new Error("boom"))).toBe("unknown");
    expect(classifySaveError(null)).toBe("unknown");
  });
});

describe("getErrorDetail", () => {
  test("メッセージとコードを併記する", () => {
    expect(getErrorDetail(postgrestError("42501", "permission denied"))).toBe(
      "permission denied (42501)",
    );
  });

  test("コードが無ければメッセージのみ、メッセージが無ければコードのみ", () => {
    expect(getErrorDetail(new Error("boom"))).toBe("boom");
    expect(getErrorDetail({ code: "XX000" })).toBe("XX000");
    expect(getErrorDetail(null)).toBeUndefined();
  });
});

import { expect, test } from "@playwright/test";

import { installSupabaseMock } from "./fixtures/supabaseMock";

/**
 * 認証画面のスモーク E2E (#178 / #350)。
 * バックエンド未接続でも通る、ルーティング・フォーム描画・クライアント挙動を検証する。
 * ログイン後のフロー（在庫追加→消費→買い物リスト）はテスト用 Supabase を CI に
 * 用意した段階で e2e/ 配下に追加していく（playwright.config.ts 参照）。
 */
test.describe("認証フロー（スモーク）", () => {
  test("未ログインでトップへアクセスすると /login へリダイレクトされる", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByText("Housekeeper")).toBeVisible();
  });

  test("ログインフォームが表示される", async ({ page }) => {
    await page.goto("/login");
    await expect(page.locator("#email")).toBeVisible();
    await expect(page.locator("#password")).toBeVisible();
    await expect(page.locator('form button[type="submit"]')).toBeVisible();
  });

  test("パスワードの表示/非表示を切り替えられる", async ({ page }) => {
    await page.goto("/login");
    const password = page.locator("#password");
    await password.fill("secret-value");
    await expect(password).toHaveAttribute("type", "password");

    // パスワード欄に隣接するトグルボタン（目アイコン）をクリック
    await password.locator("xpath=following-sibling::button").click();
    await expect(password).toHaveAttribute("type", "text");
  });

  test("パスワードを忘れた場合のリンクから /forgot-password へ遷移する", async ({ page }) => {
    await page.goto("/login");
    await page.getByRole("link", { name: /forgot|パスワード/i }).click();
    await expect(page).toHaveURL(/\/forgot-password$/);
  });
});

test.describe("メールによるパスワード再設定 (#1438)", () => {
  test("メールのリンクから変更でき、再設定用のセッションでは他の画面に入れない", async ({
    page,
  }) => {
    await installSupabaseMock(page);
    await page.goto("/reset-password#token_hash=e2e-token-hash");
    // トークンは読み取り後に URL・ブラウザ履歴から消える
    await expect(page).toHaveURL(/\/reset-password$/);
    await page.locator('form button[type="submit"]').click();
    await expect(page.locator("#newPassword")).toBeVisible();

    // 検証済みでも、セッションはブラウザに保存されない
    expect(
      await page.evaluate(() => Object.keys(localStorage).filter((k) => /auth|recovery/.test(k))),
    ).toEqual([]);
    const other = await page.context().newPage();
    await installSupabaseMock(other);
    await other.goto("/settings");
    await expect(other).toHaveURL(/\/login$/);

    await page.locator("#newPassword").fill("Abcd1234!");
    await page.locator("#confirmPassword").fill("Abcd1234!");
    await page.locator('form button[type="submit"]').click();
    await page.locator('a[href="/login"]').click();
    await expect(page.locator("#password")).toBeVisible();
  });

  test("既定の文面のリンク（type=recovery）を開いてもサインイン状態にならない", async ({
    page,
  }) => {
    await installSupabaseMock(page);
    await page.goto(
      "/#access_token=a.b.c&refresh_token=r&expires_in=3600&token_type=bearer&type=recovery",
    );
    await expect(page).toHaveURL(/\/login/);
    await expect(page.locator("#password")).toBeVisible();
  });
});

# housekeeper

自宅の備品・食料品を管理するウェブアプリ — A home inventory management app for tracking household goods and groceries.

## Tech Stack

- **Build**: Vite 8
- **Language**: TypeScript (strict mode)
- **UI**: React 19
- **Routing**: TanStack Router (file-based)
- **DB/Auth**: Supabase (Postgres + RLS + Supabase Auth)
- **UI Kit**: Tailwind CSS v4 + shadcn/ui
- **Lint**: bun lint (JavaScript/TypeScript), Stylelint (CSS)
- **Validation**: Zod
- **Server State**: TanStack Query v5
- **Hosting**: Cloudflare Pages

## Features

- 📷 **Barcode scanning** — scan product barcodes via device camera
- 📦 **Product registration** — name, barcode, category, image
- 🗂 **Inventory management** — quantity, location, purchase/expiry dates, notes
- ⚠️ **Expiry alerts** — visual highlights for items expiring within 3 days or already expired
- 🔐 **Authentication** — Supabase Auth (email/password)

## Getting Started

### 1. Set up Supabase

1. Create a new project at [supabase.com](https://supabase.com)
2. Apply **all** migrations in `supabase/migrations/` to the project:

   ```bash
   supabase login
   supabase link --project-ref your-project-ref
   bun run db:push   # supabase db push
   ```

   > ⚠️ Applying only the first migration by hand (or skipping this step on a
   > later deploy) leaves the database behind the app. The frontend writes the
   > columns the migrations add, so the database rejects those writes and
   > saving an item fails. **Run `bun run db:push` whenever new migration files
   > land, before deploying the frontend** — see
   > [Deploying schema changes](#deploying-schema-changes).

### 2. Deploy Supabase Edge Function

The barcode lookup is proxied through a Supabase Edge Function to avoid CORS issues.

```bash
# Install Supabase CLI if not already installed
# https://supabase.com/docs/guides/cli

supabase login
supabase link --project-ref your-project-ref
supabase functions deploy barcode-lookup
```

The optional expiry recipe suggestions use Rakuten's Category List and Category Ranking APIs. Keep both Rakuten credentials in Supabase Edge Function Secrets; `RECIPE_API_KEY` remains the existing App ID and `RECIPE_ACCESS_KEY` is also required:

```bash
supabase secrets set RECIPE_API_KEY=your-rakuten-application-id RECIPE_ACCESS_KEY=your-rakuten-access-key
supabase functions deploy recipe-suggest
```

Run these after `supabase link --project-ref your-project-ref`. Do not commit either secret. Without either value, `recipe-suggest` returns an empty list with a `missing_api_key` or `missing_access_key` reason and does not call Rakuten.

### 3. Configure Environment Variables

```bash
cp .env.example .env.local
```

Edit `.env.local` with your Supabase credentials:

```
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_ANON_KEY=your-anon-key
```

### 4. Install and Run

```bash
bun install
bun run dev
```

### 5. Build

```bash
bun run build
```

### 6. Deploy to Cloudflare Pages

Connect your GitHub repository to Cloudflare Pages with:

- **Build command**: `bun run build`
- **Build output directory**: `dist`
- **Environment variables**: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`

### Deploying schema changes

After CI succeeds on `main`, GitHub Actions applies `supabase/migrations/` and then
deploys the changed Edge Functions. Migrations flagged as destructive stop both until
you run **Deploy Supabase database migrations** manually with `allow_destructive`
(see `docs/specs/database.md`). Cloudflare deploys the frontend independently, so merge
and apply a migration _before_ the frontend change that depends on it. To check or apply
migrations by hand:

```bash
bun run db:status  # migrations in the repo that the project has not applied
bun run db:push    # apply them
```

If the frontend ships first, the app sends columns the database does not have
yet and Supabase rejects the write — item saves fail with "データベースが
アプリの新しい項目に対応していないため保存できません". Running `bun run db:push`
resolves it. `bun run db:status` is the quickest way to check for drift; note
that it compares migration _history_, so a migration recorded under the wrong
version can still hide real drift — `bun run gen:types` and a `git diff` on
`src/types/supabase.ts` compares the actual schema.

## Development

```bash
bun run dev        # Start dev server
bun run build      # Build for production
bun run typecheck  # Type check only
bun run lint       # Lint with bun lint + Stylelint
bun run format     # Format all supported files with bun fmt
bun run format:check # Check formatting without writing (CI)
bun run preview    # Preview production build
```

Use Bun 1.5.0 or later; CI uses the version pinned in `.bun-version`.
Bun 1.5.0 officially introduced `bun lint` and `bun fmt`, so we moved lint and formatting
to Bun to consolidate the toolchain. See the [decision log](PLANS.md#9-決定ログ).
Lint rules, formatting options, and generated-file exclusions live in `bunfig.toml`.
`bun lint` loads `eslint-plugin-simple-import-sort` to preserve the existing import/export
ordering rules. Knip lists this plugin in `ignoreDependencies` because it does not detect
plugins loaded from `bunfig.toml`. CSS lint remains in Stylelint because `bun lint` handles
JavaScript and TypeScript; `bun fmt` also formats CSS. Stylelint and the formatter currently
pass together without disabling any CSS rules.

## Project Structure

```
src/
  routes/
    __root.tsx                      # Root layout
    _auth.tsx                       # Auth layout (redirects to /login if not authenticated)
    _auth.index.tsx                 # Dashboard / item list
    _auth.items.new.tsx             # Add new item
    _auth.items.$itemId.tsx         # Item detail
    _auth.items.$itemId.edit.tsx    # Edit item
    login.tsx                       # Login / signup
  components/
    ui/                             # shadcn/ui components
    BarcodeScanner.tsx              # Camera-based barcode scanner
    ItemCard.tsx                    # Item summary card
    ItemForm.tsx                    # Create/edit item form
    ExpiryBadge.tsx                 # Expiry status badge
  lib/
    supabase.ts                     # Supabase client
    queryClient.ts                  # TanStack Query client
    utils.ts                        # Utility functions
  hooks/
    useItems.ts                     # Item CRUD hooks
    useBarcodeLookup.ts             # Product lookup from barcode
  types/
    item.ts                         # Item types and Zod schemas
  routeTree.gen.ts                  # Auto-generated by TanStack Router
supabase/
  functions/
    barcode-lookup/
      index.ts                       # Edge Function: proxy barcode lookup to Open Food Facts
  migrations/
    20240101000000_create_items.sql  # Database schema
```

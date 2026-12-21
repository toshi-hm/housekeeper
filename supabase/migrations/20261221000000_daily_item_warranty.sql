-- Warranty metadata uses the existing household-scoped items and Storage RLS.
alter table public.items
  add column warranty_until date,
  add column receipt_path text,
  add column warranty_path text,
  add constraint items_receipt_path_check check (
    receipt_path is null or receipt_path ~ (
      '^' || household_id::text || '/' || id::text || '/receipt/[0-9a-f-]{36}\.(jpg|jpeg|png|webp)$'
    )
  ),
  add constraint items_warranty_path_check check (
    warranty_path is null or warranty_path ~ (
      '^' || household_id::text || '/' || id::text || '/warranty/[0-9a-f-]{36}\.(jpg|jpeg|png|webp)$'
    )
  );

alter table public.notification_preferences
  add column warranty_enabled boolean not null default true;

create index items_active_warranty_until_idx on public.items (household_id, warranty_until)
  where deleted_at is null and warranty_until is not null;

-- An item restored after auto-archiving was archived again the next time the dashboard opened,
-- because the RPC only looks at dates. Remember the expiry date the item had when it was restored
-- and leave it alone until that date changes.
alter table public.items add column if not exists auto_archive_dismissed_expiry date;

comment on column public.items.auto_archive_dismissed_expiry is
  'expiry_date at the time the item was last restored; auto-archive skips the item while it is unchanged';

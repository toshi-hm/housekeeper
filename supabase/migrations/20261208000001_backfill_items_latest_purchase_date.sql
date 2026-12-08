-- #1318: トップの「購入順」は items.purchase_date で並べる。再購入しても初回購入日が
-- 残っていたため、各商品の購入履歴（item_lots）で最も新しい購入日へ揃える。
-- 全ロットが購入日なしの商品は変更しない。購入履歴（item_lots）自体は書き換えない。
update public.items i
set purchase_date = l.latest
from (
  select item_id, max(purchase_date) as latest
  from public.item_lots
  where purchase_date is not null
  group by item_id
) l
where i.id = l.item_id
  and i.purchase_date is distinct from l.latest;

-- part_history() names the variant each entry is about (2026-12-15).
--
-- WHY. Revert on the Edit part page's History sends an entry's old values
-- back through update_variant(p_variant_id, …), so the page must know WHICH
-- variant an entry is about. part_history() returned only the label, and a
-- label is neither unique (the Norsso Reptile C carried two "Black" variants)
-- nor stable (a label is itself editable). variant_changes has always stored
-- variant_id; this only returns it, with the row's id and the variant's slug.
--
-- WHAT. CREATE OR REPLACE of part_history() with three more keys per entry:
-- id (the product_changes / variant_changes row id), variant_id and
-- variant_slug (variant entries only). Same signature, same guard, same
-- grants (a replace keeps them), same order. No table changes. The page
-- tolerates the old shape: a variant entry without variant_id shows why it
-- cannot be reverted instead of a button.
create or replace function public.part_history(p_product_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
declare v_slug text;
begin
  if not (public.is_admin() or public.is_trusted_backend()) then
    raise exception 'part_history: admin or service_role only' using errcode = '42501';
  end if;
  select slug into v_slug from public.products where id = p_product_id;
  return coalesce((
    select jsonb_agg(h order by h ->> 'at' desc, (h ->> 'id')::bigint desc) from (
      select jsonb_build_object('id', pc.id, 'at', pc.changed_at, 'kind', 'part', 'action', pc.action, 'subject', pc.product_name,
               'changes', coalesce(pc.detail -> 'changes', '[]'::jsonb),
               'who', coalesce((select pr.username from public.profiles pr where pr.id = pc.changed_by_user), pc.changed_by_role)) h
        from public.product_changes pc where pc.product_id = p_product_id
      union all
      select jsonb_build_object('id', vc.id, 'at', vc.changed_at, 'kind', 'variant', 'action', vc.action,
               'subject', coalesce(vc.variant_label, vc.variant_slug),
               'variant_id', vc.variant_id, 'variant_slug', vc.variant_slug,
               'changes', coalesce(vc.detail -> 'changes', '[]'::jsonb),
               'who', coalesce((select pr.username from public.profiles pr where pr.id = vc.changed_by_user), vc.changed_by_role))
        from public.variant_changes vc where vc.product_slug = v_slug
    ) q(h)), '[]'::jsonb);
end;
$$;

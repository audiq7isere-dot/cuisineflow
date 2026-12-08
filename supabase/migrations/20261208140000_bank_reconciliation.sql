create table public.cf_bank_operations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  account text not null check (length(account) between 1 and 100),
  operation_date date not null,
  label text not null check (length(label) between 1 and 500),
  amount_cents integer not null check (amount_cents between -1000000000 and 1000000000 and amount_cents <> 0),
  fingerprint text not null check (length(fingerprint) between 1 and 700),
  source_name text not null check (length(source_name) between 1 and 255),
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  unique (organization_id, account, fingerprint)
);
create table public.cf_bank_allocations (
  id uuid primary key default gen_random_uuid(),
  operation_id uuid not null references public.cf_bank_operations(id),
  invoice_id uuid references public.invoices(id),
  purchase_id uuid references public.accounting_purchases(id),
  payment_id uuid unique references public.payment_transactions(id),
  amount_cents integer not null check (amount_cents > 0),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  check (num_nonnulls(invoice_id, purchase_id) = 1),
  check ((invoice_id is not null) = (payment_id is not null))
);
create index on public.cf_bank_allocations(operation_id);
create index on public.cf_bank_allocations(purchase_id);
create index on public.cf_bank_allocations(invoice_id);
create index on public.cf_bank_operations(organization_id, operation_date desc, id);
alter table public.cf_bank_operations enable row level security;
alter table public.cf_bank_allocations enable row level security;
revoke all on public.cf_bank_operations, public.cf_bank_allocations from anon, authenticated, public;
grant select on public.cf_bank_operations, public.cf_bank_allocations to authenticated;
grant insert (organization_id,account,operation_date,label,amount_cents,fingerprint,source_name)
  on public.cf_bank_operations to authenticated;
create policy cf_bank_read on public.cf_bank_operations for select to authenticated using (
  private.is_organization_owner(organization_id) or exists (
    select 1 from public.accounting_access a
    where a.organization_id=cf_bank_operations.organization_id and a.user_id=(select auth.uid())
  )
);
create policy cf_bank_import on public.cf_bank_operations for insert to authenticated
  with check (private.is_organization_owner(organization_id) and created_by=(select auth.uid()));
create policy cf_bank_allocations_read on public.cf_bank_allocations for select to authenticated
  using (exists (select 1 from public.cf_bank_operations b where b.id=operation_id));

create function private.cf_bank_sales(p_org uuid)
returns table(id uuid, invoice_number text, client_name text, issue_date date, invoice_type text,
  status text, total_cents integer, tax_cents integer, remaining_cents bigint, deposit_billed_cents bigint, deposit_tax_cents bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not (
    private.is_organization_owner(p_org) or exists (
      select 1 from public.accounting_access a where a.organization_id=p_org and a.user_id=auth.uid()
    )
  ) then raise exception 'Accès comptable non autorisé' using errcode='42501'; end if;
  return query
    select i.id,i.invoice_number,concat_ws(' ',i.client_first_name,i.client_name),i.issue_date,i.invoice_type,
      i.status,i.total_cents,i.tax_cents,
      greatest(0,i.total_cents::bigint-case when i.invoice_type='final' and i.source_quote_id is not null
        then greatest(0,i.amount_paid_cents-i.deposit_deduction_cents)+coalesce(d.paid,i.deposit_deduction_cents)
        else i.amount_paid_cents end),
      case when i.invoice_type='final' then coalesce(d.billed,0) else 0 end,
      case when i.invoice_type='final' then coalesce(d.tax,0) else 0 end
    from public.invoices i left join lateral (
      select sum(a.amount_paid_cents) paid,sum(a.total_cents) billed, sum(a.tax_cents) filter (where a.issue_date<=i.issue_date) tax from public.invoices a
      where a.organization_id=i.organization_id and a.source_quote_id=i.source_quote_id
        and a.invoice_type='deposit' and a.status<>'cancelled'
    ) d on i.invoice_type='final'
    where i.organization_id=p_org and i.status not in ('draft','cancelled');
end;
$$;
revoke all on function private.cf_bank_sales(uuid) from public, anon;
grant execute on function private.cf_bank_sales(uuid) to authenticated;
create function public.cf_bank_sales(p_org uuid)
returns table(id uuid, invoice_number text, client_name text, issue_date date, invoice_type text,
  status text, total_cents integer, tax_cents integer, remaining_cents bigint, deposit_billed_cents bigint, deposit_tax_cents bigint)
language sql stable set search_path = '' as $$ select * from private.cf_bank_sales(p_org) $$;
revoke all on function public.cf_bank_sales(uuid) from public, anon;
grant execute on function public.cf_bank_sales(uuid) to authenticated;

create function private.cf_allocate_bank(p_operation uuid,p_document uuid,p_amount integer,p_payment uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  b public.cf_bank_operations%rowtype;
  i public.invoices%rowtype;
  s public.accounting_purchases%rowtype;
  p public.payment_transactions%rowtype;
  used bigint;
  payment uuid;
  previous_payments uuid[];
  allocation uuid;
begin
  select * into b from public.cf_bank_operations
    where id=p_operation and private.is_organization_owner(organization_id) for update;
  if not found or p_amount is null or p_amount<=0 then raise exception 'Opération ou montant invalide'; end if;

  select coalesce(sum(amount_cents),0) into used from public.cf_bank_allocations where operation_id=b.id;
  if used+p_amount>abs(b.amount_cents) then raise exception 'Montant supérieur au reste de l’opération'; end if;

  if b.amount_cents>0 then
    select * into i from public.invoices where id=p_document and organization_id=b.organization_id for update;
    if not found or i.status in ('draft','cancelled') or i.total_cents<=0 then
      raise exception 'Facture client inaccessible ou non émise';
    end if;
    if p_payment is null then
      if exists (select 1 from public.payment_transactions t where t.invoice_id=i.id
        and t.amount_cents=p_amount and abs(t.paid_at-b.operation_date)<=7
        and not exists (select 1 from public.cf_bank_allocations a where a.payment_id=t.id)) then
        raise exception 'Un règlement similaire existe. Sélectionnez-le avant de créer un encaissement.';
      end if;
      select coalesce(array_agg(id),array[]::uuid[]) into previous_payments
        from public.payment_transactions where invoice_id=i.id;
      perform public.cf_record_invoice_payment(i.id,p_amount,'bank_transfer',b.operation_date);
      select id into strict payment from public.payment_transactions
        where invoice_id=i.id and not (id=any(previous_payments));
    else
      select * into p from public.payment_transactions where id=p_payment and organization_id=b.organization_id
        and invoice_id=i.id and amount_cents=p_amount for update;
      if not found then raise exception 'Règlement existant incompatible avec la facture ou le montant'; end if;
      payment:=p.id;
    end if;
  else
    select * into s from public.accounting_purchases where id=p_document and organization_id=b.organization_id for update;
    if not found or p_payment is not null then raise exception 'Facture fournisseur inaccessible'; end if;
    select coalesce(sum(amount_cents),0) into used from public.cf_bank_allocations where purchase_id=s.id;
    if used+p_amount>s.ht_cents::bigint+s.vat_cents then raise exception 'Montant supérieur au reste de la facture fournisseur'; end if;
  end if;
  insert into public.cf_bank_allocations(operation_id,invoice_id,purchase_id,payment_id,amount_cents,created_by)
    values(b.id,i.id,s.id,payment,p_amount,auth.uid()) returning id into allocation;
  return allocation;
end;
$$;
revoke all on function private.cf_allocate_bank(uuid,uuid,integer,uuid) from public, anon;
grant execute on function private.cf_allocate_bank(uuid,uuid,integer,uuid) to authenticated;
create function public.cf_allocate_bank(p_operation uuid,p_document uuid,p_amount integer,p_payment uuid default null)
returns uuid language sql set search_path = '' as $$
  select private.cf_allocate_bank(p_operation,p_document,p_amount,p_payment)
$$;
revoke all on function public.cf_allocate_bank(uuid,uuid,integer,uuid) from public, anon;
grant execute on function public.cf_allocate_bank(uuid,uuid,integer,uuid) to authenticated;

create function private.cf_accounting_organizations()
returns table(id uuid,name text,owner boolean)
language sql stable security definer set search_path = '' as $$
  select o.id,o.name,o.owner_user_id=auth.uid()
  from public.organizations o
  where auth.uid() is not null and (o.owner_user_id=auth.uid() or exists (
    select 1 from public.accounting_access a where a.organization_id=o.id and a.user_id=auth.uid()
  ))
  order by o.name,o.id
$$;
revoke all on function private.cf_accounting_organizations() from public, anon;
grant execute on function private.cf_accounting_organizations() to authenticated;
create function public.cf_accounting_organizations()
returns table(id uuid,name text,owner boolean)
language sql stable set search_path = '' as $$ select * from private.cf_accounting_organizations() $$;
revoke all on function public.cf_accounting_organizations() from public, anon;
grant execute on function public.cf_accounting_organizations() to authenticated;

create function private.cf_purchase_duplicate()
returns trigger language plpgsql set search_path = '' as $$
declare
  supplier_key text := lower(regexp_replace(trim(new.supplier),'\s+',' ','g'));
  reference_key text := lower(regexp_replace(trim(new.document_number),'\s+','','g'));
begin
  perform pg_advisory_xact_lock(hashtextextended(new.organization_id::text||':'||supplier_key||':'||reference_key,0));
  if exists (
    select 1 from public.accounting_purchases p where p.organization_id=new.organization_id
    and ((lower(regexp_replace(trim(p.supplier),'\s+',' ','g'))=supplier_key
         and lower(regexp_replace(trim(p.document_number),'\s+','','g'))=reference_key)
         or p.receipt_path=new.receipt_path)
  ) then raise exception 'Cette pièce fournisseur est déjà enregistrée. Vérifiez la référence et le justificatif.' using errcode='23505'; end if;
  return new;
end;
$$;
revoke all on function private.cf_purchase_duplicate() from public, anon, authenticated;
create trigger cf_purchase_duplicate before insert on public.accounting_purchases
  for each row execute function private.cf_purchase_duplicate();

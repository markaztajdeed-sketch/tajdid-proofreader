-- طُبّق على مشروع Supabase «tajdid-proofreader» في 2026-11-29 (proofreader_documents + column_grants + cleanup_files_daily)
create table public.documents (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  name text not null,
  status text not null default 'processing' check (status in ('processing', 'ready', 'failed')),
  words int, file_path text, summary jsonb, cost numeric(8, 4), model text, error text,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  expires_at timestamptz not null default now() + interval '30 days'
);
create index documents_owner_idx on public.documents (owner, created_at desc);
alter table public.documents enable row level security;

create or replace function public.can_proofread() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = (select auth.uid()) and not disabled and 'proofreader' = any(tools))
$$;
revoke execute on function public.can_proofread() from public, anon;
grant execute on function public.can_proofread() to authenticated;

create policy documents_select on public.documents for select to authenticated
  using ((owner = (select auth.uid()) and (select public.can_proofread())) or (select public.is_admin()));
create policy documents_insert on public.documents for insert to authenticated
  with check (owner = (select auth.uid()) and (select public.can_proofread()));
create policy documents_update on public.documents for update to authenticated
  using (owner = (select auth.uid()) and (select public.can_proofread())) with check (owner = (select auth.uid()));
revoke insert, update, delete on public.documents from anon, authenticated;
grant insert (name, status, words, model) on public.documents to authenticated;
grant update (status, words, file_path, summary, cost, model, error, finished_at) on public.documents to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('outputs', 'outputs', false, 20971520, array['application/vnd.openxmlformats-officedocument.wordprocessingml.document']);
create policy outputs_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'outputs' and (storage.foldername(name))[1] = (select auth.uid())::text and (select public.can_proofread()));
create policy outputs_select on storage.objects for select to authenticated
  using (bucket_id = 'outputs' and (((storage.foldername(name))[1] = (select auth.uid())::text and (select public.can_proofread())) or (select public.is_admin())));

create extension if not exists pg_net;
create extension if not exists pg_cron;
select cron.schedule('cleanup-files-daily', '0 3 * * *',
  $$ select net.http_post(url := 'https://bvjsujdemossaykpjukp.supabase.co/functions/v1/cleanup-files', body := '{}'::jsonb, headers := '{"Content-Type": "application/json"}'::jsonb) $$);

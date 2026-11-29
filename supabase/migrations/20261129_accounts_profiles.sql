-- طُبّق على مشروع Supabase «tajdid-proofreader» في 2026-11-29 (accounts_profiles)
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  name text not null default '',
  role text not null default 'proofreader' check (role in ('proofreader', 'admin')),
  tools text[] not null default '{proofreader}',
  disabled boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = (select auth.uid()) and role = 'admin' and not disabled)
$$;
revoke execute on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

create policy profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select public.is_admin()));

revoke insert, update, delete on public.profiles from anon, authenticated;
grant update (name) on public.profiles to authenticated;
create policy profiles_update_own_name on public.profiles for update to authenticated
  using (id = (select auth.uid()) and not disabled) with check (id = (select auth.uid()));

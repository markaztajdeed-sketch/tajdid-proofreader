-- إعدادات الأدوات المشتركة بين كل المستخدمين (القاموس المضاف، والقواعد المطفأة...)
-- يقرؤها كل من له الأداة، ويكتبها المسؤول وحده.
create table if not exists public.tool_settings (
  tool text not null,
  key text not null,
  value jsonb not null default 'null'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null default auth.uid(),
  primary key (tool, key)
);
alter table public.tool_settings enable row level security;
revoke all on public.tool_settings from anon, authenticated;
grant select, insert, update on public.tool_settings to authenticated;
create policy tool_settings_read on public.tool_settings for select to authenticated
  using ((tool = 'proofreader' and (select public.can_proofread())) or (select public.is_admin()));
create policy tool_settings_insert on public.tool_settings for insert to authenticated
  with check ((select public.is_admin()));
create policy tool_settings_update on public.tool_settings for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

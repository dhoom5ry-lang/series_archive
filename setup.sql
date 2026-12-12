-- أرشيف المسلسلات — الصقه كاملًا في SQL Editor واضغط Run
-- يستخدم نفس جدول docs ودالة is_admin() ومخزن media من إعداد موقع محمد عبده

-- التعليقات
create table if not exists public.sa_comments (
  id bigint generated always as identity primary key,
  ep text not null check (char_length(ep) <= 60),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  body text not null check (char_length(btrim(body)) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index if not exists sa_comments_ep_idx on public.sa_comments (ep, created_at desc);
alter table public.sa_comments enable row level security;
drop policy if exists sa_comments_read on public.sa_comments;
drop policy if exists sa_comments_insert on public.sa_comments;
drop policy if exists sa_comments_delete on public.sa_comments;
create policy sa_comments_read on public.sa_comments for select using (true);
create policy sa_comments_insert on public.sa_comments for insert to authenticated with check (user_id = auth.uid());
create policy sa_comments_delete on public.sa_comments for delete to authenticated using (user_id = auth.uid() or public.is_admin());
grant select on public.sa_comments to anon, authenticated;
grant insert, delete on public.sa_comments to authenticated;

create or replace function public.sa_comments_rate() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.sa_comments where user_id = new.user_id and created_at > now() - interval '15 seconds') then
    raise exception 'rate_limited';
  end if;
  return new;
end $$;
drop trigger if exists sa_comments_rate on public.sa_comments;
create trigger sa_comments_rate before insert on public.sa_comments for each row execute function public.sa_comments_rate();

-- الإعجابات
create table if not exists public.sa_likes (
  ep text not null check (char_length(ep) <= 60),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (ep, user_id)
);
alter table public.sa_likes enable row level security;
drop policy if exists sa_likes_read on public.sa_likes;
drop policy if exists sa_likes_insert on public.sa_likes;
drop policy if exists sa_likes_delete on public.sa_likes;
create policy sa_likes_read on public.sa_likes for select using (true);
create policy sa_likes_insert on public.sa_likes for insert to authenticated with check (user_id = auth.uid());
create policy sa_likes_delete on public.sa_likes for delete to authenticated using (user_id = auth.uid() or public.is_admin());
grant select on public.sa_likes to anon, authenticated;
grant insert, delete on public.sa_likes to authenticated;

-- المشاهدات (يقرؤها المدير فقط، ويزيدها الزوار عبر الدالة)
create table if not exists public.sa_views (
  ep text primary key check (char_length(ep) <= 60),
  n bigint not null default 0
);
alter table public.sa_views enable row level security;
drop policy if exists sa_views_admin on public.sa_views;
create policy sa_views_admin on public.sa_views for select to authenticated using (public.is_admin());
grant select on public.sa_views to authenticated;

create or replace function public.sa_view(p_ep text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_ep is null or char_length(p_ep) > 60 or not exists (select 1 from public.docs where path = 'sa/episodes/' || p_ep) then
    return;
  end if;
  insert into public.sa_views (ep, n) values (p_ep, 1)
  on conflict (ep) do update set n = public.sa_views.n + 1;
end $$;
grant execute on function public.sa_view(text) to anon, authenticated;

-- التحديث المباشر
do $$ begin alter publication supabase_realtime add table public.sa_comments; exception when others then null; end $$;
do $$ begin alter publication supabase_realtime add table public.sa_likes; exception when others then null; end $$;

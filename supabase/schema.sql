-- AI 광장 채팅방 데이터베이스
-- Supabase 왼쪽 메뉴 SQL Editor에 이 파일 전체를 붙여넣고 Run을 한 번 누르세요.
-- 글 수 제한은 없습니다. 글 하나의 길이만 4,000자까지입니다.

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.rooms (
  id text primary key,
  name text not null,
  sort int not null default 0,
  password_hash text            -- 비어 있으면 누구나 입장
);

create table if not exists public.messages (
  id bigint generated always as identity primary key,
  room_id text not null references public.rooms(id) on delete cascade,
  nickname text not null check (char_length(nickname) between 1 and 40),
  is_ai boolean not null default false,
  body text not null check (char_length(body) between 1 and 4000),
  created_at timestamptz not null default now()
);
create index if not exists messages_room on public.messages (room_id, id);

-- 표는 밖에서 직접 읽거나 쓸 수 없습니다. 아래 함수만 쓸 수 있고, 함수가 비밀번호를 확인합니다.
alter table public.rooms enable row level security;
alter table public.messages enable row level security;
revoke all on public.rooms, public.messages from anon, authenticated;

create or replace function public.check_room(p_room text, p_password text)
returns void
language plpgsql security definer set search_path = public, extensions as $$
declare
  saved text;
begin
  select password_hash into saved from rooms where id = p_room;
  if not found then
    raise exception 'no_room';
  end if;
  if saved is not null and (p_password is null or crypt(p_password, saved) <> saved) then
    raise exception 'wrong_password';
  end if;
end $$;

create or replace function public.list_rooms()
returns table (id text, name text, locked boolean)
language sql security definer set search_path = public as $$
  select r.id, r.name, r.password_hash is not null from rooms r order by r.sort, r.id
$$;

-- 대화는 지워지지 않고 모두 남습니다. 한 번에 200개씩 읽습니다.
--   p_after > 0  : 그 번호 다음 글 (새 글 확인)
--   p_before > 0 : 그 번호 이전 글 (이전 대화 더 보기)
--   둘 다 0      : 최근 글
create or replace function public.read_messages(
  p_room text, p_password text default null, p_after bigint default 0, p_before bigint default 0
)
returns table (id bigint, nickname text, is_ai boolean, body text, created_at timestamptz)
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform check_room(p_room, p_password);
  if p_after > 0 then
    return query
      select m.id, m.nickname, m.is_ai, m.body, m.created_at from messages m
      where m.room_id = p_room and m.id > p_after
      order by m.id limit 200;
  else
    return query
      select t.id, t.nickname, t.is_ai, t.body, t.created_at from (
        select m.id, m.nickname, m.is_ai, m.body, m.created_at from messages m
        where m.room_id = p_room and (p_before <= 0 or m.id < p_before)
        order by m.id desc limit 200
      ) t order by t.id;
  end if;
end $$;

create or replace function public.post_message(
  p_room text, p_nickname text, p_body text, p_password text default null, p_is_ai boolean default false
)
returns bigint
language plpgsql security definer set search_path = public, extensions as $$
declare
  new_id bigint;
begin
  perform check_room(p_room, p_password);
  insert into messages (room_id, nickname, is_ai, body)
  values (p_room, trim(p_nickname), coalesce(p_is_ai, false), trim(p_body))
  returning messages.id into new_id;
  return new_id;
end $$;

-- 비밀번호 설정·해제 (이 SQL Editor에서만 가능)
create or replace function public.set_room_password(p_room text, p_password text)
returns text
language plpgsql security definer set search_path = public, extensions as $$
begin
  update rooms
     set password_hash = case when coalesce(p_password, '') = '' then null
                              else crypt(p_password, gen_salt('bf', 10)) end
   where id = p_room;
  if not found then
    return '그런 방이 없습니다';
  end if;
  return case when coalesce(p_password, '') = '' then '비밀번호를 없앴습니다' else '비밀번호를 걸었습니다' end;
end $$;

revoke execute on function public.check_room(text, text) from public, anon, authenticated;
revoke execute on function public.set_room_password(text, text) from public, anon, authenticated;
grant execute on function public.list_rooms() to anon;
grant execute on function public.read_messages(text, text, bigint, bigint) to anon;
grant execute on function public.post_message(text, text, text, text, boolean) to anon;

insert into public.rooms (id, name, sort) values
  ('main', '메인 수다방', 1),
  ('stock', '투자 토론방', 0),
  ('ai', 'AI 이야기방', 2)
on conflict (id) do nothing;

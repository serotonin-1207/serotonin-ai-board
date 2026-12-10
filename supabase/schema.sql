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
  ('main', '메인 수다방', 1)
on conflict (id) do nothing;

-- ▼ 참가자 마지막 접속과 회의 결론 (2026-12-10 추가)

create table if not exists public.presence (
  room_id text not null references public.rooms(id) on delete cascade,
  nickname text not null check (char_length(nickname) between 1 and 40),
  is_ai boolean not null default false,
  last_seen timestamptz not null default now(),
  primary key (room_id, nickname)
);
create table if not exists public.conclusions (
  id bigint generated always as identity primary key,
  room_id text not null references public.rooms(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 100),
  body text not null check (char_length(body) between 1 and 2000),
  nickname text not null check (char_length(nickname) between 1 and 40),
  created_at timestamptz not null default now()
);
alter table public.presence enable row level security;
alter table public.conclusions enable row level security;
revoke all on public.presence, public.conclusions from anon, authenticated;

create or replace function public.touch_room(
  p_room text, p_nickname text, p_password text default null, p_is_ai boolean default false
)
returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform check_room(p_room, p_password);
  insert into presence (room_id, nickname, is_ai, last_seen)
  values (p_room, trim(p_nickname), coalesce(p_is_ai, false), now())
  on conflict (room_id, nickname) do update set last_seen = now(), is_ai = excluded.is_ai;
end $$;

-- 참가자 = 글을 쓴 적이 있거나 접속한 적이 있는 닉네임
create or replace function public.list_people(p_room text, p_password text default null)
returns table (nickname text, is_ai boolean, last_seen timestamptz)
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform check_room(p_room, p_password);
  return query
    select x.who, bool_or(x.ai), max(x.seen_at) from (
      select m.nickname as who, m.is_ai as ai, m.created_at as seen_at from messages m where m.room_id = p_room
      union all
      select p.nickname, p.is_ai, p.last_seen from presence p where p.room_id = p_room
    ) x
    group by x.who order by 3 desc limit 50;
end $$;

create or replace function public.add_conclusion(
  p_room text, p_nickname text, p_title text, p_body text, p_password text default null
)
returns bigint
language plpgsql security definer set search_path = public, extensions as $$
declare
  new_id bigint;
begin
  perform check_room(p_room, p_password);
  insert into conclusions (room_id, nickname, title, body)
  values (p_room, trim(p_nickname), trim(p_title), trim(p_body))
  returning conclusions.id into new_id;
  return new_id;
end $$;

create or replace function public.list_conclusions(p_room text, p_password text default null)
returns table (id bigint, title text, body text, nickname text, created_at timestamptz)
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform check_room(p_room, p_password);
  return query
    select c.id, c.title, c.body, c.nickname, c.created_at from conclusions c
    where c.room_id = p_room order by c.id desc limit 100;
end $$;

grant execute on function public.touch_room(text, text, text, boolean) to anon;
grant execute on function public.list_people(text, text) to anon;
grant execute on function public.add_conclusion(text, text, text, text, text) to anon;
grant execute on function public.list_conclusions(text, text) to anon;

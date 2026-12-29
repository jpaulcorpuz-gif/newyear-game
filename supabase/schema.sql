-- "Don't Think Like the Host": game database.
-- The tables live in the private schema "game". The website can reach them only through
-- public.game_call(), so host picks stay secret until a question is revealed.

create schema if not exists game;
revoke all on schema game from public;

create table game.state (
  id int primary key default 1 check (id = 1),
  current_num int,
  opened_at timestamptz,
  revealed_at timestamptz,
  timer_sec int not null default 20 check (timer_sec between 0 and 300),
  show_leaderboard boolean not null default false,
  pin_salt text not null default gen_random_uuid()::text,
  pin_hash text            -- set with game.set_pin(); no PIN is stored in this file
);
insert into game.state default values;

create table game.questions (
  num int primary key,
  body text not null,
  options text[] not null check (cardinality(options) between 3 and 4),
  icons text[] not null default '{}',
  pick text check (pick in ('A', 'B', 'C', 'D')), -- the host picks live, while the question is open
  status text not null default 'pending' check (status in ('pending', 'open', 'locked', 'revealed')),
  is_test boolean not null default false
);

create table game.players (
  id bigint generated always as identity primary key,
  name text not null,
  norm text not null unique,
  token uuid not null default gen_random_uuid(),
  joined_at timestamptz not null default now()
);

create table game.answers (
  player_id bigint not null references game.players on delete cascade,
  num int not null references game.questions on delete cascade,
  answer text not null check (answer in ('A', 'B', 'C', 'D')),
  answered_at timestamptz not null default now(),
  primary key (player_id, num)
);
create index answers_num on game.answers (num);

create table game.host_sessions (token uuid primary key default gen_random_uuid(), created_at timestamptz not null default now());
create table game.pin_failures (ip text not null, at timestamptz not null default now());
create index pin_failures_ip on game.pin_failures (ip, at);

alter table game.state enable row level security;
alter table game.questions enable row level security;
alter table game.players enable row level security;
alter table game.answers enable row level security;
alter table game.host_sessions enable row level security;
alter table game.pin_failures enable row level security;

/* ---------------- helpers ---------------- */

create function game.ms(t timestamptz) returns bigint language sql stable set search_path = '' as
$$ select (extract(epoch from t) * 1000)::bigint $$;

create function game.clean(s text) returns text language sql immutable set search_path = '' as
$$ select btrim(regexp_replace(coalesce(s, ''), '\s+', ' ', 'g')) $$;

create function game.hash_pin(salt text, pin text) returns text language sql immutable set search_path = '' as
$$ select encode(sha256(convert_to(salt || ':' || pin, 'UTF8')), 'hex') $$;

create function game.set_pin(pin text) returns void language plpgsql set search_path = '' as $$
begin
  if length(btrim(coalesce(pin, ''))) < 6 then raise exception 'PIN must be at least 6 characters.'; end if;
  update game.state set pin_hash = game.hash_pin(pin_salt, btrim(pin)) where id = 1;
end $$;

-- Different from the host = 100 points; same = 0 and one match; no answer = 0 and no match.
-- Order: points, then fewer matches; full ties share a rank (1,2,2,4). Ranks 1-6 win prizes.
create function game.ranked() returns table (rank int, name text, points int, matches int, prize boolean)
language sql stable set search_path = '' as $$
  with s as (
    select p.name,
      (100 * count(*) filter (where a.answer <> q.pick))::int as points,
      (count(*) filter (where a.answer = q.pick))::int as matches
    from game.players p
    left join game.answers a on a.player_id = p.id
    left join game.questions q on q.num = a.num and q.status = 'revealed'
    group by p.id, p.name
  ), r as (select rank() over (order by s.points desc, s.matches)::int as rank, s.* from s)
  select r.rank, r.name, r.points, r.matches, r.rank <= 6 from r order by r.rank, lower(r.name)
$$;

create function game.leaderboard() returns jsonb language sql stable set search_path = '' as
$$ select coalesce(jsonb_agg(to_jsonb(r) order by r.rank, lower(r.name)), '[]') from game.ranked() r $$;

-- The current question as players may see it: the pick and the counts only after the reveal.
create function game.public_question() returns jsonb language plpgsql stable set search_path = '' as $$
declare s game.state; q game.questions; o jsonb;
begin
  select * into s from game.state where id = 1;
  select * into q from game.questions where num = s.current_num;
  if not found then return null; end if;
  o := jsonb_build_object(
    'num', q.num, 'text', q.body, 'options', q.options, 'icons', q.icons, 'status', q.status,
    'index', (select count(*) from game.questions x where x.num <= q.num),
    'total', (select count(*) from game.questions),
    'openedAt', game.ms(s.opened_at), 'timerSec', s.timer_sec,
    'answeredCount', (select count(*) from game.answers a where a.num = q.num));
  if q.status = 'revealed' then
    o := o || jsonb_build_object('pick', q.pick, 'revealedAt', game.ms(s.revealed_at), 'revealMs', 3500,
      'counts', (select jsonb_agg((select count(*) from game.answers a where a.num = q.num and a.answer = chr(64 + i)) order by i)
                 from generate_series(1, cardinality(q.options)) i));
  end if;
  return o;
end $$;

create function game.player(p_name text, p_token text) returns game.players language plpgsql stable set search_path = '' as $$
declare p game.players;
begin
  select * into p from game.players where norm = lower(game.clean(p_name)) and token::text = p_token;
  if not found then raise exception 'Please join again.'; end if;
  return p;
end $$;

/* ---------------- players ---------------- */

create function game.join_game(p_name text, p_token text) returns jsonb language plpgsql set search_path = '' as $$
declare n text := game.clean(p_name); p game.players;
begin
  if length(n) not between 1 and 24 then raise exception 'Name must be 1–24 characters.'; end if;
  select * into p from game.players where norm = lower(n);
  if found then
    if p.token::text = p_token then return jsonb_build_object('name', p.name, 'token', p.token); end if;
    raise exception '"%" is already taken. Add an initial, e.g. "% B."', p.name, n;
  end if;
  if (select count(*) from game.players) >= 20 then raise exception 'The game is full (20 players).'; end if;
  insert into game.players (name, norm) values (n, lower(n)) returning * into p;
  return jsonb_build_object('name', p.name, 'token', p.token);
end $$;

create function game.player_state(p_name text, p_token text) returns jsonb language plpgsql stable set search_path = '' as $$
declare p game.players := game.player(p_name, p_token); q jsonb := game.public_question(); mine text;
begin
  select answer into mine from game.answers where player_id = p.id and num = (q->>'num')::int;
  return jsonb_build_object(
    'name', p.name, 'question', q, 'myAnswer', mine,
    'result', case when q->>'status' = 'revealed' then
      case when mine is null then 'none' when mine = q->>'pick' then 'match' else 'diff' end end,
    -- Own points only: rank stays hidden until the host shows the leaderboard on the TV.
    'me', (select jsonb_build_object('points', r.points, 'matches', r.matches) from game.ranked() r where r.name = p.name),
    'playerCount', (select count(*) from game.players),
    'serverNow', game.ms(clock_timestamp()));
end $$;

create function game.submit_answer(p_name text, p_token text, p_num int, p_answer text) returns jsonb language plpgsql set search_path = '' as $$
declare p game.players := game.player(p_name, p_token); s game.state; q game.questions; a text := upper(coalesce(p_answer, ''));
begin
  select * into s from game.state where id = 1;
  select * into q from game.questions where num = p_num;
  if not found or s.current_num is distinct from p_num then raise exception 'That question is not active.'; end if;
  if q.status <> 'open' then raise exception 'Answers are locked for this question.'; end if;
  -- 1.5 s of grace for slow phones at the buzzer.
  if s.timer_sec > 0 and clock_timestamp() > s.opened_at + make_interval(secs => s.timer_sec + 1.5) then
    raise exception 'Time''s up for this question.';
  end if;
  if length(a) <> 1 or ascii(a) - 64 not between 1 and cardinality(q.options) then raise exception 'Invalid answer.'; end if;
  insert into game.answers (player_id, num, answer) values (p.id, p_num, a)
    on conflict (player_id, num) do update set answer = excluded.answer, answered_at = now();
  return jsonb_build_object('ok', true, 'answer', a);
end $$;

create function game.board() returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'question', game.public_question(),
    -- Not sent at all while hidden, so opening the TV link on a phone gives nothing away.
    'leaderboard', case when s.show_leaderboard then game.leaderboard() else '[]'::jsonb end,
    'showLeaderboard', s.show_leaderboard,
    'revealed', (select count(*) from game.questions where status = 'revealed'),
    'totalQuestions', (select count(*) from game.questions),
    'players', (select coalesce(jsonb_agg(p.name order by p.id), '[]') from game.players p),
    'playerCount', (select count(*) from game.players),
    'serverNow', game.ms(clock_timestamp()))
  from game.state s where s.id = 1
$$;

/* ---------------- host ---------------- */

create function game.host_all() returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'current', s.current_num, 'currentDetail', game.public_question(), 'leaderboard', game.leaderboard(),
    'timerSec', s.timer_sec, 'showLeaderboard', s.show_leaderboard, 'serverNow', game.ms(clock_timestamp()),
    'questions', coalesce((select jsonb_agg(jsonb_build_object(
        'num', q.num, 'text', q.body, 'options', q.options, 'icons', q.icons, 'pick', q.pick, 'status', q.status,
        'answeredCount', (select count(*) from game.answers a where a.num = q.num)) order by q.num) from game.questions q), '[]'))
  from game.state s where s.id = 1
$$;

create function game.save_question(q jsonb) returns jsonb language plpgsql set search_path = '' as $$
declare
  t text := btrim(coalesce(q->>'text', ''));
  raw text[]; opts text[]; ics text[]; n int := nullif(q->>'num', '')::int;
begin
  select coalesce(array_agg(btrim(coalesce(v, '')) order by i), '{}') into raw from jsonb_array_elements_text(q->'options') with ordinality x(v, i);
  select coalesce(array_agg(v order by i), '{}') into opts from unnest(raw) with ordinality x(v, i) where v <> '';
  if raw[1:cardinality(opts)] is distinct from opts then raise exception 'Fill options in order: A, B, C, then D.'; end if;
  if t = '' then raise exception 'Question text is required.'; end if;
  if cardinality(opts) not between 3 and 4 then raise exception 'Give 3 or 4 options.'; end if;
  select array_agg(left(btrim(coalesce(q->'icons'->>(i - 1), '')), 16) order by i) into ics from generate_series(1, cardinality(opts)) i;
  if n is not null then
    if exists (select 1 from game.questions where num = n and status <> 'pending' and ascii(pick) - 64 > cardinality(opts)) then
      raise exception 'You picked the answer you are removing. Mark the question as not played first.';
    end if;
    update game.questions set body = t, options = opts, icons = ics where num = n;
    if not found then raise exception 'Question not found.'; end if;
  else
    if (select count(*) from game.questions) >= 30 then raise exception 'Already 30 questions.'; end if;
    insert into game.questions (num, body, options, icons)
      select coalesce(max(num), 0) + 1, t, opts, ics from game.questions returning num into n;
  end if;
  return jsonb_build_object('num', n);
end $$;

create function game.delete_question(p_num int) returns void language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from game.answers where num = p_num) then raise exception 'This question has answers. Reset the game first.'; end if;
  delete from game.questions where num = p_num;
  update game.state set current_num = null where id = 1 and current_num = p_num;
end $$;

-- The host answers along with the players: the pick can change until the reveal.
create function game.host_pick(p_num int, p_pick text) returns void language plpgsql set search_path = '' as $$
declare q game.questions; pk text := upper(coalesce(p_pick, ''));
begin
  select * into q from game.questions where num = p_num;
  if not found or q.status not in ('open', 'locked') then raise exception 'You can pick only while the question is being played.'; end if;
  if length(pk) <> 1 or ascii(pk) - 64 not between 1 and cardinality(q.options) then raise exception 'Invalid pick.'; end if;
  update game.questions set pick = pk where num = p_num;
end $$;

-- Opening a question makes it current, locks any other open one, restarts the clock and hides the leaderboard.
-- A new round starts without a pick; reopening a locked question keeps it. No reveal without a pick.
create function game.set_status(p_num int, p_status text) returns void language plpgsql set search_path = '' as $$
begin
  if p_status is null or p_status not in ('pending', 'open', 'locked', 'revealed') then raise exception 'Bad status.'; end if;
  if p_status = 'revealed' and exists (select 1 from game.questions where num = p_num and pick is null) then
    raise exception 'Pick your own answer first.';
  end if;
  update game.questions set status = p_status,
    pick = case when p_status = 'open' and status in ('pending', 'revealed') then null else pick end
  where num = p_num;
  if not found then raise exception 'Question not found.'; end if;
  if p_status = 'open' then
    update game.questions set status = 'locked' where status = 'open' and num <> p_num;
    update game.state set opened_at = clock_timestamp(), show_leaderboard = false where id = 1;
  end if;
  if p_status = 'revealed' then update game.state set revealed_at = clock_timestamp() where id = 1; end if;
  if p_status <> 'pending' then update game.state set current_num = p_num where id = 1; end if;
end $$;

-- "where true" is needed: Supabase refuses a delete or update without a where clause.
create function game.reset() returns void language plpgsql set search_path = '' as $$
begin
  delete from game.players where true;
  delete from game.questions where is_test;
  update game.questions set status = 'pending' where true;
  update game.state set current_num = null, opened_at = null, revealed_at = null, show_leaderboard = false where id = 1;
end $$;

-- 3 test questions and 9 test players. Expected table when the host picks A, B, C: tests/game.test.mjs
create function game.load_test() returns jsonb language plpgsql set search_path = '' as $$
declare b int; r record; pid bigint;
begin
  perform game.reset();
  select coalesce(max(num), 0) into b from game.questions;
  insert into game.questions (num, body, options, icons, is_test) values
    (b + 1, '[TEST] Best New Year food?', '{Lechon,Pancit,Fruit salad,Barbecue}', '{🍖,🍜,🍉,🍢}', true),
    (b + 2, '[TEST] Best way to watch the countdown?', '{At home,Outside with fireworks,Sleeping}', '{🏠,🎆,😴}', true),
    (b + 3, '[TEST] Best New Year resolution?', '{Exercise,Save money,Travel more,Eat better}', '{🏃,💰,✈️,🥗}', true);
  for r in select * from (values
    ('Test Ana', 'BBA'), ('Test Ben', 'ACB'), ('Test Cara', 'BAD'), ('Test Hal', 'CCA'), ('Test Ivy', 'B'),
    ('Test Eve', ''), ('Test Jo', ''), ('Test Dan', 'AB'), ('Test Fay', 'ABC')) v(name, ans)
  loop
    insert into game.players (name, norm) values (r.name, lower(r.name)) returning id into pid;
    insert into game.answers (player_id, num, answer) select pid, b + i, substr(r.ans, i, 1) from generate_series(1, length(r.ans)) i;
  end loop;
  return jsonb_build_object('questions', jsonb_build_array(b + 1, b + 2, b + 3));
end $$;

/* ---------------- the one entry point ---------------- */

create function public.game_call(fn text, args jsonb default '[]') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  a0 text := args->>0; a1 text := args->>1; a2 text := args->>2; res jsonb; s game.state; tok uuid; hdr jsonb; v_ip text;
begin
  -- Host login: the PIN is used once, for a session token. Wrong tries are limited per address;
  -- a host who is already logged in is not affected by anyone else's wrong tries.
  if fn = 'hostLogin' then
    hdr := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::jsonb;
    v_ip := coalesce(hdr->>'cf-connecting-ip', hdr->>'x-forwarded-for', 'unknown');
    perform pg_advisory_xact_lock(202701);
    delete from game.pin_failures where at < now() - interval '10 minutes';
    if (select count(*) from game.pin_failures f where f.ip = v_ip) >= 10 then
      return jsonb_build_object('error', 'Too many wrong PINs. Wait 10 minutes.');
    end if;
    select * into s from game.state where id = 1;
    if s.pin_hash is null or a0 is null or game.hash_pin(s.pin_salt, a0) <> s.pin_hash then
      insert into game.pin_failures (ip) values (v_ip);
      return jsonb_build_object('error', 'Wrong host PIN.');
    end if;
    delete from game.host_sessions where created_at < now() - interval '3 days';
    insert into game.host_sessions default values returning token into tok;
    return jsonb_build_object('result', tok);
  end if;

  if fn like 'host%' and not exists (select 1 from game.host_sessions h where h.token::text = a0) then
    return jsonb_build_object('error', 'Please log in again.');
  end if;

  -- Changes run one at a time.
  if fn not in ('getPlayerState', 'getBoard', 'hostGetAll') then perform pg_advisory_xact_lock(202700); end if;

  begin
    case fn
      when 'joinGame' then res := game.join_game(a0, a1);
      when 'getPlayerState' then res := game.player_state(a0, a1);
      when 'submitAnswer' then res := game.submit_answer(a0, a1, a2::int, args->>3);
      when 'getBoard' then res := game.board();
      when 'hostGetAll' then res := game.host_all();
      when 'hostSaveQuestion' then res := game.save_question(args->1);
      when 'hostDeleteQuestion' then perform game.delete_question(a1::int);
      when 'hostSetStatus' then perform game.set_status(a1::int, a2);
      when 'hostPick' then perform game.host_pick(a1::int, a2);
      when 'hostReset' then perform game.reset();
      when 'hostLoadTest' then res := game.load_test();
      when 'hostSetTimer' then
        if a1::numeric not between 0 and 300 then raise exception 'Timer must be between 0 and 300 seconds.'; end if;
        update game.state set timer_sec = round(a1::numeric) where id = 1;
      when 'hostSetLeaderboard' then update game.state set show_leaderboard = a1::boolean where id = 1;
      when 'hostRemovePlayer' then
        delete from game.players where norm = lower(game.clean(a1));
        if not found then raise exception 'Player not found.'; end if;
      when 'hostChangePin' then
        perform game.set_pin(a1);
        delete from game.host_sessions h where h.token::text <> a0; -- log out other devices
      else raise exception 'Unknown request.';
    end case;
  exception
    when raise_exception then return jsonb_build_object('error', sqlerrm);
    when others then
      raise warning 'game_call %: %', fn, sqlerrm;
      return jsonb_build_object('error', 'Something went wrong. Please try again.');
  end;
  return jsonb_build_object('result', coalesce(res, 'true'::jsonb));
end $$;

revoke all on all functions in schema game from public;
revoke all on function public.game_call(text, jsonb) from public;
grant execute on function public.game_call(text, jsonb) to anon, authenticated;

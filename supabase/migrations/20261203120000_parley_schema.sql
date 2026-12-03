-- =============================================================================
--  Parley — complete database setup
--
--  HOW TO USE (hosted Supabase):
--    1. Open your project at https://supabase.com/dashboard
--    2. Go to  SQL Editor  →  New query
--    3. Paste this ENTIRE file and press  Run
--
--  The script is safe to run more than once. It creates:
--    • tables: profiles, conversations, conversation_members, messages
--    • Row Level Security (RLS) so people can only see their own chats
--    • server-side functions ("RPCs") the app calls for anything sensitive
--    • storage buckets for profile pictures and message attachments
--    • realtime triggers so new messages appear instantly
-- =============================================================================

create extension if not exists pg_trgm with schema extensions;

-- =============================================================================
--  1. TABLES
-- =============================================================================

-- Public profile for every account. Email addresses and passwords are NOT here:
-- they live in Supabase's private auth schema (passwords are bcrypt-hashed).
create table if not exists public.profiles (
  id            uuid primary key references auth.users (id) on delete cascade,
  username      text not null,
  display_name  text not null,
  about         text not null default '',
  avatar_path   text,
  last_seen_at  timestamptz not null default now(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint profiles_username_key unique (username),
  constraint profiles_username_format check (username ~ '^[a-z0-9_]{3,24}$'),
  constraint profiles_display_name_length check (char_length(btrim(display_name)) between 1 and 50),
  constraint profiles_about_length check (char_length(about) <= 160),
  constraint profiles_avatar_path_owner check (
    avatar_path is null or (avatar_path like id::text || '/%' and char_length(avatar_path) <= 200)
  )
);

-- A conversation is either a one-to-one chat (is_group = false) or a group.
create table if not exists public.conversations (
  id               uuid primary key default gen_random_uuid(),
  is_group         boolean not null default false,
  name             text,
  avatar_path      text,
  direct_key       text unique,  -- "<smaller uuid>:<larger uuid>" for one-to-one chats
  created_by       uuid references public.profiles (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  last_message_at  timestamptz not null default now(),
  constraint conversations_kind check (
    (is_group and direct_key is null and name is not null and char_length(btrim(name)) between 1 and 60)
    or (not is_group and direct_key is not null and name is null and avatar_path is null)
  ),
  constraint conversations_avatar_path check (
    avatar_path is null or (avatar_path like 'groups/' || id::text || '/%' and char_length(avatar_path) <= 200)
  )
);
create index if not exists conversations_last_message_idx on public.conversations (last_message_at desc);

-- Who belongs to which conversation, plus per-person state (read position etc).
create table if not exists public.conversation_members (
  conversation_id  uuid not null references public.conversations (id) on delete cascade,
  user_id          uuid not null references public.profiles (id) on delete cascade,
  role             text not null default 'member',
  joined_at        timestamptz not null default now(),
  last_read_at     timestamptz not null default now(),
  cleared_at       timestamptz,               -- "clear/delete chat": hide older messages for me
  hidden           boolean not null default false, -- hidden from my chat list until a new message
  primary key (conversation_id, user_id),
  constraint conversation_members_role check (role in ('admin', 'member'))
);
create index if not exists conversation_members_user_idx on public.conversation_members (user_id);

create table if not exists public.messages (
  id                 uuid primary key default gen_random_uuid(),
  conversation_id    uuid not null references public.conversations (id) on delete cascade,
  sender_id          uuid default auth.uid() references public.profiles (id) on delete set null,
  kind               text not null default 'text',     -- 'text' (written by a person) or 'system'
  body               text not null default '',
  meta               jsonb,                             -- details for system messages
  reply_to_id        uuid references public.messages (id) on delete set null,
  attachment_path    text,
  attachment_name    text,
  attachment_type    text,
  attachment_size    bigint,
  attachment_width   int,
  attachment_height  int,
  created_at         timestamptz not null default now(),
  edited_at          timestamptz,
  deleted_at         timestamptz,
  constraint messages_kind check (kind in ('text', 'system')),
  constraint messages_body_length check (char_length(body) <= 4000),
  constraint messages_has_content check (
    kind = 'system' or deleted_at is not null or char_length(btrim(body)) > 0 or attachment_path is not null
  ),
  constraint messages_attachment check (
    attachment_path is null or (
      attachment_path like conversation_id::text || '/%'
      and char_length(attachment_path) <= 300
      and attachment_name is not null and char_length(attachment_name) between 1 and 200
      and attachment_type is not null and char_length(attachment_type) between 1 and 100
      and attachment_size is not null and attachment_size between 0 and 26214400
      and (attachment_width is null or attachment_width between 1 and 20000)
      and (attachment_height is null or attachment_height between 1 and 20000)
    )
  )
);
create index if not exists messages_conversation_created_idx on public.messages (conversation_id, created_at desc);
create index if not exists messages_reply_to_idx on public.messages (reply_to_id);
create index if not exists messages_sender_idx on public.messages (sender_id);
create index if not exists messages_body_trgm_idx on public.messages using gin (body extensions.gin_trgm_ops);

-- =============================================================================
--  2. HELPER FUNCTIONS (used by security rules)
-- =============================================================================

-- Safely turn text into a uuid (returns null instead of raising an error).
create or replace function public.try_uuid(p_value text)
returns uuid
language sql immutable
set search_path = ''
as $$
  select case
    when p_value ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_value::uuid
  end;
$$;

-- Is the signed-in user a member of this conversation?
create or replace function public.is_member(p_conversation_id uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.conversation_members m
    where m.conversation_id = p_conversation_id and m.user_id = auth.uid()
  );
$$;

-- Is the signed-in user an admin of this group?
create or replace function public.is_admin(p_conversation_id uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.conversation_members m
    where m.conversation_id = p_conversation_id and m.user_id = auth.uid() and m.role = 'admin'
  );
$$;

-- Messages older than this are invisible to the signed-in user
-- (before they joined, or before they cleared the chat). Null = not a member.
create or replace function public.member_visible_since(p_conversation_id uuid)
returns timestamptz
language sql stable security definer
set search_path = ''
as $$
  select greatest(m.joined_at, coalesce(m.cleared_at + interval '1 microsecond', m.joined_at))
  from public.conversation_members m
  where m.conversation_id = p_conversation_id and m.user_id = auth.uid();
$$;

-- Send a realtime event to every member of a conversation (each person listens
-- on their own private "user:<id>" channel). Not callable from the app.
create or replace function public.broadcast_to_members(
  p_conversation_id uuid,
  p_event text,
  p_payload jsonb,
  p_extra_user uuid default null
)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  r record;
begin
  for r in
    select m.user_id from public.conversation_members m where m.conversation_id = p_conversation_id
    union
    select p_extra_user where p_extra_user is not null
  loop
    perform realtime.send(p_payload, p_event, 'user:' || r.user_id::text, true);
  end loop;
end;
$$;

-- Insert a "system" message such as "Alex added Sam". Not callable from the app.
create or replace function public.add_system_message(p_conversation_id uuid, p_actor uuid, p_meta jsonb)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  insert into public.messages (conversation_id, sender_id, kind, body, meta)
  values (p_conversation_id, p_actor, 'system', '', p_meta);
end;
$$;

-- =============================================================================
--  3. TRIGGERS
-- =============================================================================

-- Create a profile automatically whenever someone signs up.
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_username text := lower(btrim(coalesce(new.raw_user_meta_data ->> 'username', '')));
  v_display  text := btrim(coalesce(new.raw_user_meta_data ->> 'display_name', ''));
begin
  if v_username = '' then
    -- Account created without a username (e.g. from the dashboard): generate one.
    v_username := left(regexp_replace(lower(split_part(coalesce(new.email, 'user'), '@', 1)), '[^a-z0-9_]', '', 'g'), 16);
    if char_length(v_username) < 3 then
      v_username := 'user';
    end if;
    v_username := v_username || '_' || substr(replace(new.id::text, '-', ''), 1, 6);
  elsif v_username !~ '^[a-z0-9_]{3,24}$' then
    raise exception 'Usernames must be 3-24 characters using letters, numbers or underscores'
      using errcode = '22023';
  end if;

  if v_display = '' then
    v_display := v_username;
  end if;

  insert into public.profiles (id, username, display_name)
  values (new.id, v_username, left(v_display, 50));
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Tidy up profile values and keep updated_at current.
create or replace function public.profiles_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.username := lower(btrim(new.username));
  new.display_name := btrim(regexp_replace(new.display_name, '\s+', ' ', 'g'));
  new.about := btrim(coalesce(new.about, ''));
  if tg_op = 'UPDATE' and (new.username, new.display_name, new.about, new.avatar_path)
       is distinct from (old.username, old.display_name, old.about, old.avatar_path) then
    new.updated_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_before_write on public.profiles;
create trigger profiles_before_write
  before insert or update on public.profiles
  for each row execute function public.profiles_before_write();

-- Tell everyone who shares a chat with this person that their profile changed.
create or replace function public.profiles_after_update()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  r record;
  v_payload jsonb := jsonb_build_object(
    'id', new.id, 'username', new.username, 'display_name', new.display_name,
    'about', new.about, 'avatar_path', new.avatar_path, 'last_seen_at', new.last_seen_at
  );
begin
  for r in
    select distinct m2.user_id
    from public.conversation_members m1
    join public.conversation_members m2 on m2.conversation_id = m1.conversation_id
    where m1.user_id = new.id
    union
    select new.id
  loop
    perform realtime.send(v_payload, 'profile', 'user:' || r.user_id::text, true);
  end loop;
  return null;
end;
$$;

drop trigger if exists profiles_after_update on public.profiles;
create trigger profiles_after_update
  after update of username, display_name, about, avatar_path on public.profiles
  for each row
  when ((new.username, new.display_name, new.about, new.avatar_path)
        is distinct from (old.username, old.display_name, old.about, old.avatar_path))
  execute function public.profiles_after_update();

-- Validate and normalise new messages.
create or replace function public.messages_before_insert()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  new.created_at := clock_timestamp();
  new.body := regexp_replace(coalesce(new.body, ''), '^\s+|\s+$', '', 'g');
  if new.kind = 'text' then
    new.edited_at := null;
    new.deleted_at := null;
    new.meta := null;
    if new.reply_to_id is not null and not exists (
      select 1 from public.messages r
      where r.id = new.reply_to_id and r.conversation_id = new.conversation_id
    ) then
      raise exception 'The message you are replying to is not in this conversation' using errcode = '22023';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists messages_before_insert on public.messages;
create trigger messages_before_insert
  before insert on public.messages
  for each row execute function public.messages_before_insert();

-- After a message is stored: bump the conversation, un-hide it, push it in realtime.
create or replace function public.messages_after_insert()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  update public.conversations
     set last_message_at = new.created_at
   where id = new.conversation_id and last_message_at < new.created_at;

  update public.conversation_members
     set hidden = false
   where conversation_id = new.conversation_id and hidden;

  perform public.broadcast_to_members(
    new.conversation_id, 'message', jsonb_build_object('op', 'INSERT', 'message', to_jsonb(new))
  );
  return null;
end;
$$;

drop trigger if exists messages_after_insert on public.messages;
create trigger messages_after_insert
  after insert on public.messages
  for each row execute function public.messages_after_insert();

-- Push edits and deletions in realtime.
create or replace function public.messages_after_update()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  perform public.broadcast_to_members(
    new.conversation_id, 'message', jsonb_build_object('op', 'UPDATE', 'message', to_jsonb(new))
  );
  return null;
end;
$$;

drop trigger if exists messages_after_update on public.messages;
create trigger messages_after_update
  after update on public.messages
  for each row
  when (old.body is distinct from new.body
        or old.edited_at is distinct from new.edited_at
        or old.deleted_at is distinct from new.deleted_at)
  execute function public.messages_after_update();

-- Push membership changes (joins, leaves, role changes, read positions) in realtime.
create or replace function public.members_after_change()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform public.broadcast_to_members(
      new.conversation_id, 'member',
      jsonb_build_object('op', 'INSERT', 'conversation_id', new.conversation_id, 'user_id', new.user_id, 'role', new.role)
    );
  elsif tg_op = 'DELETE' then
    perform public.broadcast_to_members(
      old.conversation_id, 'member',
      jsonb_build_object('op', 'DELETE', 'conversation_id', old.conversation_id, 'user_id', old.user_id),
      old.user_id
    );
  else
    if new.role is distinct from old.role then
      perform public.broadcast_to_members(
        new.conversation_id, 'member',
        jsonb_build_object('op', 'UPDATE', 'conversation_id', new.conversation_id, 'user_id', new.user_id, 'role', new.role)
      );
    end if;
    if new.last_read_at is distinct from old.last_read_at then
      perform public.broadcast_to_members(
        new.conversation_id, 'read',
        jsonb_build_object('conversation_id', new.conversation_id, 'user_id', new.user_id, 'last_read_at', new.last_read_at)
      );
    end if;
    if (new.hidden is distinct from old.hidden and new.hidden) or new.cleared_at is distinct from old.cleared_at then
      -- Only the person themselves needs to know (keeps their other devices in sync).
      perform realtime.send(
        jsonb_build_object('conversation_id', new.conversation_id, 'hidden', new.hidden, 'cleared_at', new.cleared_at),
        'membership', 'user:' || new.user_id::text, true
      );
    end if;
  end if;
  return null;
end;
$$;

drop trigger if exists members_after_change on public.conversation_members;
create trigger members_after_change
  after insert or update or delete on public.conversation_members
  for each row execute function public.members_after_change();

-- Push group name / picture changes in realtime.
create or replace function public.conversations_after_update()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  perform public.broadcast_to_members(
    new.id, 'conversation',
    jsonb_build_object('id', new.id, 'name', new.name, 'avatar_path', new.avatar_path, 'updated_at', new.updated_at)
  );
  return null;
end;
$$;

drop trigger if exists conversations_after_update on public.conversations;
create trigger conversations_after_update
  after update on public.conversations
  for each row
  when (old.name is distinct from new.name or old.avatar_path is distinct from new.avatar_path)
  execute function public.conversations_after_update();

-- =============================================================================
--  4. ROW LEVEL SECURITY + PERMISSIONS
--  Everything is locked down first, then only what the app needs is opened up.
-- =============================================================================

alter table public.profiles enable row level security;
alter table public.conversations enable row level security;
alter table public.conversation_members enable row level security;
alter table public.messages enable row level security;

revoke all on public.profiles, public.conversations, public.conversation_members, public.messages from anon, authenticated;

-- profiles: any signed-in user can see public profile info; you can only edit your own.
grant select on public.profiles to authenticated;
grant update (username, display_name, about, avatar_path) on public.profiles to authenticated;

drop policy if exists "Profiles are visible to signed-in users" on public.profiles;
create policy "Profiles are visible to signed-in users"
  on public.profiles for select to authenticated
  using (true);

drop policy if exists "People can update their own profile" on public.profiles;
create policy "People can update their own profile"
  on public.profiles for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- conversations: visible only to members. Created/changed only through functions below.
grant select on public.conversations to authenticated;

drop policy if exists "Members can see their conversations" on public.conversations;
create policy "Members can see their conversations"
  on public.conversations for select to authenticated
  using (public.is_member(id));

-- conversation_members: members can see who else is in the conversation.
-- (Private columns cleared_at / hidden are deliberately NOT readable by others.)
grant select (conversation_id, user_id, role, joined_at, last_read_at) on public.conversation_members to authenticated;

drop policy if exists "Members can see fellow members" on public.conversation_members;
create policy "Members can see fellow members"
  on public.conversation_members for select to authenticated
  using (public.is_member(conversation_id));

-- messages: members can read messages sent after they joined (and after they cleared the chat),
-- and can post new text messages as themselves. Edits/deletes go through functions.
grant select on public.messages to authenticated;
grant insert (id, conversation_id, body, reply_to_id, attachment_path, attachment_name,
              attachment_type, attachment_size, attachment_width, attachment_height)
  on public.messages to authenticated;

drop policy if exists "Members can read messages" on public.messages;
create policy "Members can read messages"
  on public.messages for select to authenticated
  using (created_at >= public.member_visible_since(conversation_id));

drop policy if exists "Members can send messages" on public.messages;
create policy "Members can send messages"
  on public.messages for insert to authenticated
  with check (
    sender_id = (select auth.uid())
    and kind = 'text'
    and public.is_member(conversation_id)
  );

-- =============================================================================
--  5. APP FUNCTIONS (called with supabase.rpc(...))
--  Every function checks who is calling with auth.uid().
-- =============================================================================

-- Used by the sign-up form to check a username before creating the account.
create or replace function public.username_available(p_username text)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select lower(btrim(coalesce(p_username, ''))) ~ '^[a-z0-9_]{3,24}$'
     and not exists (
       select 1 from public.profiles p
       where p.username = lower(btrim(p_username))
         and p.id is distinct from auth.uid()
     );
$$;

-- Find people by username (or display name).
create or replace function public.search_users(p_query text)
returns table (
  id uuid, username text, display_name text, about text, avatar_path text, last_seen_at timestamptz
)
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_q text := lower(btrim(coalesce(p_query, '')));
  v_like text;
begin
  if auth.uid() is null then
    raise exception 'Please sign in first' using errcode = '42501';
  end if;
  v_q := regexp_replace(v_q, '^@', '');
  if v_q = '' then
    return;
  end if;
  v_q := left(v_q, 50);
  v_like := replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_');

  return query
    select p.id, p.username, p.display_name, p.about, p.avatar_path, p.last_seen_at
    from public.profiles p
    where p.id <> auth.uid()
      and (p.username like '%' || v_like || '%' or lower(p.display_name) like '%' || v_like || '%')
    order by (p.username = v_q) desc, (p.username like v_like || '%') desc, p.username
    limit 20;
end;
$$;

-- Your chat list, with unread counts, the latest message and the other person's profile.
create or replace function public.get_my_conversations(p_conversation_id uuid default null)
returns table (
  id uuid,
  is_group boolean,
  name text,
  avatar_path text,
  created_at timestamptz,
  last_message_at timestamptz,
  my_role text,
  my_last_read_at timestamptz,
  my_cleared_at timestamptz,
  hidden boolean,
  visible_since timestamptz,
  unread_count int,
  member_count int,
  others_read_at timestamptz,
  last_message jsonb,
  other_user jsonb
)
language sql stable security definer
set search_path = ''
as $$
  select
    c.id, c.is_group, c.name, c.avatar_path, c.created_at, c.last_message_at,
    me.role, me.last_read_at, me.cleared_at, me.hidden, v.since,
    (
      select count(*)::int from public.messages m
      where m.conversation_id = c.id
        and m.created_at > me.last_read_at
        and m.created_at >= v.since
        and m.kind = 'text'
        and m.deleted_at is null
        and m.sender_id is distinct from me.user_id
    ),
    (select count(*)::int from public.conversation_members x where x.conversation_id = c.id),
    (select min(x.last_read_at) from public.conversation_members x
      where x.conversation_id = c.id and x.user_id <> me.user_id),
    (
      select jsonb_build_object(
        'id', m.id, 'sender_id', m.sender_id, 'sender_name', sp.display_name, 'kind', m.kind,
        'body', left(m.body, 200), 'meta', m.meta, 'created_at', m.created_at,
        'deleted_at', m.deleted_at, 'attachment_type', m.attachment_type, 'attachment_name', m.attachment_name
      )
      from public.messages m
      left join public.profiles sp on sp.id = m.sender_id
      where m.conversation_id = c.id and m.created_at >= v.since
      order by m.created_at desc
      limit 1
    ),
    case when not c.is_group then (
      select jsonb_build_object(
        'id', p.id, 'username', p.username, 'display_name', p.display_name, 'about', p.about,
        'avatar_path', p.avatar_path, 'last_seen_at', p.last_seen_at
      )
      from public.conversation_members o
      join public.profiles p on p.id = o.user_id
      where o.conversation_id = c.id and o.user_id <> me.user_id
      limit 1
    ) end
  from public.conversation_members me
  join public.conversations c on c.id = me.conversation_id
  cross join lateral (
    select greatest(me.joined_at, coalesce(me.cleared_at + interval '1 microsecond', me.joined_at)) as since
  ) v
  where me.user_id = auth.uid()
    and (
      (p_conversation_id is null and not me.hidden)
      or c.id = p_conversation_id
    )
  order by c.last_message_at desc;
$$;

-- Open (or create) a one-to-one chat with someone.
create or replace function public.get_or_create_direct_conversation(p_other_user_id uuid)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_key text;
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Please sign in first' using errcode = '42501';
  end if;
  if p_other_user_id is null or p_other_user_id = v_me then
    raise exception 'Choose someone else to chat with' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles where id = p_other_user_id) then
    raise exception 'That account no longer exists' using errcode = 'P0002';
  end if;

  v_key := least(v_me::text, p_other_user_id::text) || ':' || greatest(v_me::text, p_other_user_id::text);

  select c.id into v_id from public.conversations c where c.direct_key = v_key;
  if v_id is null then
    insert into public.conversations (is_group, direct_key, created_by)
    values (false, v_key, v_me)
    on conflict (direct_key) do nothing
    returning conversations.id into v_id;

    if v_id is null then
      select c.id into v_id from public.conversations c where c.direct_key = v_key;
    else
      -- Hidden for both people until the first message is sent.
      insert into public.conversation_members (conversation_id, user_id, hidden)
      values (v_id, v_me, true), (v_id, p_other_user_id, true);
    end if;
  end if;

  insert into public.conversation_members (conversation_id, user_id, hidden)
  values (v_id, v_me, true), (v_id, p_other_user_id, true)
  on conflict do nothing;

  return v_id;
end;
$$;

-- Create a group. The creator becomes its admin.
create or replace function public.create_group(p_name text, p_member_ids uuid[])
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_id uuid;
  v_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  v_members uuid[];
begin
  if v_me is null then
    raise exception 'Please sign in first' using errcode = '42501';
  end if;
  if char_length(v_name) not between 1 and 60 then
    raise exception 'Group names must be between 1 and 60 characters' using errcode = '22023';
  end if;

  select coalesce(array_agg(distinct p.id), '{}') into v_members
  from public.profiles p
  where p.id = any (coalesce(p_member_ids, '{}')) and p.id <> v_me;

  if cardinality(v_members) < 1 then
    raise exception 'Add at least one other person to the group' using errcode = '22023';
  end if;
  if cardinality(v_members) > 255 then
    raise exception 'Groups can have at most 256 members' using errcode = '22023';
  end if;

  insert into public.conversations (is_group, name, created_by)
  values (true, v_name, v_me)
  returning id into v_id;

  insert into public.conversation_members (conversation_id, user_id, role)
  values (v_id, v_me, 'admin');

  insert into public.conversation_members (conversation_id, user_id, role)
  select v_id, u, 'member' from unnest(v_members) as u;

  perform public.add_system_message(v_id, v_me, jsonb_build_object('action', 'created', 'name', v_name));
  return v_id;
end;
$$;

-- Group admins: add people.
create or replace function public.add_group_members(p_conversation_id uuid, p_user_ids uuid[])
returns int
language plpgsql security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_targets jsonb;
  v_count int;
begin
  if not exists (select 1 from public.conversations where id = p_conversation_id and is_group) then
    raise exception 'Group not found' using errcode = 'P0002';
  end if;
  if not public.is_admin(p_conversation_id) then
    raise exception 'Only group admins can add people' using errcode = '42501';
  end if;
  if (select count(*) from public.conversation_members where conversation_id = p_conversation_id)
     + coalesce(cardinality(p_user_ids), 0) > 256 then
    raise exception 'Groups can have at most 256 members' using errcode = '22023';
  end if;

  with added as (
    insert into public.conversation_members (conversation_id, user_id, role)
    select p_conversation_id, p.id, 'member'
    from public.profiles p
    where p.id = any (coalesce(p_user_ids, '{}'))
    on conflict do nothing
    returning user_id
  )
  select count(*), coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.display_name)), '[]'::jsonb)
    into v_count, v_targets
  from added a join public.profiles p on p.id = a.user_id;

  if v_count > 0 then
    perform public.add_system_message(p_conversation_id, v_me,
      jsonb_build_object('action', 'added', 'targets', v_targets));
  end if;
  return v_count;
end;
$$;

-- Group admins: remove someone.
create or replace function public.remove_group_member(p_conversation_id uuid, p_user_id uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_name text;
begin
  if not exists (select 1 from public.conversations where id = p_conversation_id and is_group) then
    raise exception 'Group not found' using errcode = 'P0002';
  end if;
  if not public.is_admin(p_conversation_id) then
    raise exception 'Only group admins can remove people' using errcode = '42501';
  end if;
  if p_user_id = v_me then
    raise exception 'Use "Leave group" to remove yourself' using errcode = '22023';
  end if;

  delete from public.conversation_members
   where conversation_id = p_conversation_id and user_id = p_user_id;
  if not found then
    raise exception 'That person is not in this group' using errcode = 'P0002';
  end if;

  select display_name into v_name from public.profiles where id = p_user_id;
  perform public.add_system_message(p_conversation_id, v_me, jsonb_build_object(
    'action', 'removed', 'targets', jsonb_build_array(jsonb_build_object('id', p_user_id, 'name', v_name))));
end;
$$;

-- Group admins: make someone an admin (or a regular member again).
create or replace function public.set_member_role(p_conversation_id uuid, p_user_id uuid, p_role text)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_name text;
begin
  if p_role not in ('admin', 'member') then
    raise exception 'Unknown role' using errcode = '22023';
  end if;
  if not exists (select 1 from public.conversations where id = p_conversation_id and is_group) then
    raise exception 'Group not found' using errcode = 'P0002';
  end if;
  if not public.is_admin(p_conversation_id) then
    raise exception 'Only group admins can change roles' using errcode = '42501';
  end if;
  if p_role = 'member' and (
    select count(*) from public.conversation_members
    where conversation_id = p_conversation_id and role = 'admin' and user_id <> p_user_id
  ) = 0 then
    raise exception 'A group needs at least one admin' using errcode = '22023';
  end if;

  update public.conversation_members set role = p_role
   where conversation_id = p_conversation_id and user_id = p_user_id and role <> p_role;
  if found and p_role = 'admin' then
    select display_name into v_name from public.profiles where id = p_user_id;
    perform public.add_system_message(p_conversation_id, v_me, jsonb_build_object(
      'action', 'promoted', 'targets', jsonb_build_array(jsonb_build_object('id', p_user_id, 'name', v_name))));
  end if;
end;
$$;

-- Leave a group. If the last admin leaves, the longest-standing member becomes admin.
-- If nobody is left, the group is deleted.
create or replace function public.leave_group(p_conversation_id uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_role text;
begin
  select m.role into v_role
  from public.conversation_members m
  join public.conversations c on c.id = m.conversation_id and c.is_group
  where m.conversation_id = p_conversation_id and m.user_id = v_me;

  if v_role is null then
    raise exception 'You are not in this group' using errcode = 'P0002';
  end if;

  delete from public.conversation_members where conversation_id = p_conversation_id and user_id = v_me;

  if not exists (select 1 from public.conversation_members where conversation_id = p_conversation_id) then
    delete from public.conversations where id = p_conversation_id;
    return;
  end if;

  if v_role = 'admin' and not exists (
    select 1 from public.conversation_members where conversation_id = p_conversation_id and role = 'admin'
  ) then
    update public.conversation_members set role = 'admin'
     where conversation_id = p_conversation_id
       and user_id = (
         select user_id from public.conversation_members
         where conversation_id = p_conversation_id
         order by joined_at, user_id
         limit 1
       );
  end if;

  perform public.add_system_message(p_conversation_id, v_me, jsonb_build_object('action', 'left'));
end;
$$;

-- Group admins: rename the group.
create or replace function public.rename_group(p_conversation_id uuid, p_name text)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
begin
  if not public.is_admin(p_conversation_id) then
    raise exception 'Only group admins can rename the group' using errcode = '42501';
  end if;
  if char_length(v_name) not between 1 and 60 then
    raise exception 'Group names must be between 1 and 60 characters' using errcode = '22023';
  end if;
  update public.conversations set name = v_name, updated_at = now()
   where id = p_conversation_id and is_group and name is distinct from v_name;
  if found then
    perform public.add_system_message(p_conversation_id, auth.uid(),
      jsonb_build_object('action', 'renamed', 'name', v_name));
  end if;
end;
$$;

-- Group admins: change (or remove, with null) the group picture.
create or replace function public.set_group_avatar(p_conversation_id uuid, p_avatar_path text)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if not public.is_admin(p_conversation_id) then
    raise exception 'Only group admins can change the group picture' using errcode = '42501';
  end if;
  update public.conversations set avatar_path = p_avatar_path, updated_at = now()
   where id = p_conversation_id and is_group and avatar_path is distinct from p_avatar_path;
  if found then
    perform public.add_system_message(p_conversation_id, auth.uid(),
      jsonb_build_object('action', case when p_avatar_path is null then 'photo_removed' else 'photo_changed' end));
  end if;
end;
$$;

-- Mark everything up to p_up_to as read.
create or replace function public.mark_conversation_read(p_conversation_id uuid, p_up_to timestamptz default null)
returns timestamptz
language plpgsql security definer
set search_path = ''
as $$
declare
  v_at timestamptz := least(coalesce(p_up_to, now()), now());
  v_result timestamptz;
begin
  update public.conversation_members
     set last_read_at = v_at
   where conversation_id = p_conversation_id and user_id = auth.uid() and last_read_at < v_at
  returning last_read_at into v_result;

  if v_result is null then
    select last_read_at into v_result from public.conversation_members
     where conversation_id = p_conversation_id and user_id = auth.uid();
  end if;
  return v_result;
end;
$$;

-- "Clear chat": hide all current messages for me only.
create or replace function public.clear_conversation(p_conversation_id uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  update public.conversation_members
     set cleared_at = clock_timestamp(), last_read_at = greatest(last_read_at, now())
   where conversation_id = p_conversation_id and user_id = auth.uid();
  if not found then
    raise exception 'Conversation not found' using errcode = 'P0002';
  end if;
end;
$$;

-- "Delete chat": clear it and remove it from my list (it comes back if a new message arrives).
create or replace function public.hide_conversation(p_conversation_id uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  update public.conversation_members
     set cleared_at = clock_timestamp(), last_read_at = greatest(last_read_at, now()), hidden = true
   where conversation_id = p_conversation_id and user_id = auth.uid();
  if not found then
    raise exception 'Conversation not found' using errcode = 'P0002';
  end if;
end;
$$;

-- Edit one of your own messages.
create or replace function public.edit_message(p_message_id uuid, p_body text)
returns public.messages
language plpgsql security definer
set search_path = ''
as $$
declare
  v_body text := regexp_replace(coalesce(p_body, ''), '^\s+|\s+$', '', 'g');
  v_msg public.messages;
begin
  if char_length(v_body) > 4000 then
    raise exception 'Messages can be at most 4000 characters' using errcode = '22023';
  end if;

  update public.messages m
     set body = v_body, edited_at = clock_timestamp()
   where m.id = p_message_id
     and m.sender_id = auth.uid()
     and m.kind = 'text'
     and m.deleted_at is null
     and public.is_member(m.conversation_id)
     and (char_length(v_body) > 0 or m.attachment_path is not null)
  returning m.* into v_msg;

  if v_msg.id is null then
    raise exception 'This message can''t be edited' using errcode = '42501';
  end if;
  return v_msg;
end;
$$;

-- Delete one of your own messages for everyone. Returns the attachment path (if any)
-- so the app can also delete the file from storage.
create or replace function public.delete_message(p_message_id uuid)
returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  v_path text;
  v_id uuid;
begin
  select m.id, m.attachment_path into v_id, v_path
  from public.messages m
  where m.id = p_message_id
    and m.sender_id = auth.uid()
    and m.kind = 'text'
    and m.deleted_at is null
    and public.is_member(m.conversation_id)
  for update;

  if v_id is null then
    raise exception 'This message can''t be deleted' using errcode = '42501';
  end if;

  update public.messages
     set deleted_at = clock_timestamp(), body = '', reply_to_id = null,
         attachment_path = null, attachment_name = null, attachment_type = null,
         attachment_size = null, attachment_width = null, attachment_height = null
   where id = v_id;
  return v_path;
end;
$$;

-- Keep "last seen" up to date while the app is open.
create or replace function public.touch_last_seen()
returns timestamptz
language sql volatile security definer
set search_path = ''
as $$
  update public.profiles set last_seen_at = now() where id = auth.uid() returning last_seen_at;
$$;

-- Permanently delete your own account. You leave all groups first so they keep an admin.
create or replace function public.delete_my_account()
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  r record;
begin
  if v_me is null then
    raise exception 'Please sign in first' using errcode = '42501';
  end if;
  for r in
    select m.conversation_id from public.conversation_members m
    join public.conversations c on c.id = m.conversation_id
    where m.user_id = v_me and c.is_group
  loop
    perform public.leave_group(r.conversation_id);
  end loop;
  delete from auth.users where id = v_me;
end;
$$;

-- Function permissions: nothing for anonymous visitors except the username check.
revoke execute on all functions in schema public from public, anon;

grant execute on function
  public.try_uuid(text),
  public.is_member(uuid),
  public.is_admin(uuid),
  public.member_visible_since(uuid),
  public.username_available(text),
  public.search_users(text),
  public.get_my_conversations(uuid),
  public.get_or_create_direct_conversation(uuid),
  public.create_group(text, uuid[]),
  public.add_group_members(uuid, uuid[]),
  public.remove_group_member(uuid, uuid),
  public.set_member_role(uuid, uuid, text),
  public.leave_group(uuid),
  public.rename_group(uuid, text),
  public.set_group_avatar(uuid, text),
  public.mark_conversation_read(uuid, timestamptz),
  public.clear_conversation(uuid),
  public.hide_conversation(uuid),
  public.edit_message(uuid, text),
  public.delete_message(uuid),
  public.touch_last_seen(),
  public.delete_my_account()
to authenticated;

grant execute on function public.username_available(text) to anon;

revoke execute on function
  public.broadcast_to_members(uuid, text, jsonb, uuid),
  public.add_system_message(uuid, uuid, jsonb),
  public.handle_new_user(),
  public.profiles_before_write(),
  public.profiles_after_update(),
  public.messages_before_insert(),
  public.messages_after_insert(),
  public.messages_after_update(),
  public.members_after_change(),
  public.conversations_after_update()
from public, anon, authenticated;

-- =============================================================================
--  6. FILE STORAGE
--  avatars     — public pictures (profile + group), max 2 MB, images only
--  attachments — private, only members of the conversation can read, max 25 MB
-- =============================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('avatars', 'avatars', true, 2097152,
    array['image/jpeg', 'image/png', 'image/webp', 'image/gif']),
  ('attachments', 'attachments', false, 26214400,
    array[
      'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif', 'image/avif', 'image/bmp',
      'video/mp4', 'video/webm', 'video/quicktime', 'video/ogg',
      'audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/wav', 'audio/webm', 'audio/aac', 'audio/x-m4a',
      'application/pdf', 'text/plain', 'text/csv', 'application/json', 'application/rtf',
      'application/zip', 'application/x-zip-compressed', 'application/x-7z-compressed', 'application/gzip',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-powerpoint',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'application/vnd.oasis.opendocument.text',
      'application/vnd.oasis.opendocument.spreadsheet',
      'application/vnd.oasis.opendocument.presentation',
      'application/octet-stream'
    ])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Parley: read avatars" on storage.objects;
create policy "Parley: read avatars"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'avatars' and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or ((storage.foldername(name))[1] = 'groups'
          and public.is_member(public.try_uuid((storage.foldername(name))[2])))
    )
  );

drop policy if exists "Parley: upload avatars" on storage.objects;
create policy "Parley: upload avatars"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'avatars' and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or ((storage.foldername(name))[1] = 'groups'
          and public.is_admin(public.try_uuid((storage.foldername(name))[2])))
    )
  );

drop policy if exists "Parley: delete avatars" on storage.objects;
create policy "Parley: delete avatars"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'avatars' and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or ((storage.foldername(name))[1] = 'groups'
          and public.is_admin(public.try_uuid((storage.foldername(name))[2])))
    )
  );

drop policy if exists "Parley: read attachments" on storage.objects;
create policy "Parley: read attachments"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'attachments'
    and public.is_member(public.try_uuid((storage.foldername(name))[1]))
  );

drop policy if exists "Parley: upload attachments" on storage.objects;
create policy "Parley: upload attachments"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'attachments'
    and public.is_member(public.try_uuid((storage.foldername(name))[1]))
  );

drop policy if exists "Parley: delete own attachments" on storage.objects;
create policy "Parley: delete own attachments"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'attachments'
    and owner_id = (select auth.uid())::text
  );

-- =============================================================================
--  7. REALTIME (private channels)
--    user:<your id>        — your personal feed of new messages / changes
--    presence:online       — who is online right now
--    typing:<chat id>      — typing indicators, only for members of that chat
-- =============================================================================

drop policy if exists "Parley: receive realtime" on realtime.messages;
create policy "Parley: receive realtime"
  on realtime.messages for select to authenticated
  using (
    (select realtime.topic()) = 'user:' || (select auth.uid())::text
    or (select realtime.topic()) = 'presence:online'
    or (
      (select realtime.topic()) like 'typing:%'
      and public.is_member(public.try_uuid(substr((select realtime.topic()), 8)))
    )
  );

drop policy if exists "Parley: send realtime" on realtime.messages;
create policy "Parley: send realtime"
  on realtime.messages for insert to authenticated
  with check (
    ((select realtime.topic()) = 'presence:online' and extension = 'presence')
    or (
      (select realtime.topic()) like 'typing:%'
      and extension = 'broadcast'
      and public.is_member(public.try_uuid(substr((select realtime.topic()), 8)))
    )
  );

-- =============================================================================
--  8. BACKFILL — give a profile to any account created before this script ran
-- =============================================================================

insert into public.profiles (id, username, display_name)
select
  u.id,
  left(coalesce(nullif(regexp_replace(lower(split_part(coalesce(u.email, 'user'), '@', 1)), '[^a-z0-9_]', '', 'g'), ''), 'user'), 16)
    || '_' || substr(replace(u.id::text, '-', ''), 1, 6),
  left(coalesce(nullif(btrim(u.raw_user_meta_data ->> 'display_name'), ''), split_part(coalesce(u.email, 'User'), '@', 1)), 50)
from auth.users u
where not exists (select 1 from public.profiles p where p.id = u.id)
on conflict do nothing;

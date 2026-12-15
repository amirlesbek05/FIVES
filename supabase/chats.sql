-- Adds saved chats to an existing FIVES database.
-- Supabase dashboard -> SQL Editor -> New query -> paste this -> Run. Safe to run more than once.
-- (New installs don't need this: it's already part of schema.sql.)

create table if not exists chats (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default '00000000-0000-0000-0000-000000000001',
  title       text not null default 'New chat',
  messages    jsonb not null default '[]',
  created_at  timestamptz default now(),
  updated_at  timestamptz default now()
);
create index if not exists chats_user_recent on chats (user_id, updated_at desc);
alter table chats enable row level security;
grant all on chats to service_role;

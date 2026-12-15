-- Rima database schema
-- How to use: Supabase dashboard -> SQL Editor -> New query -> paste this whole file -> Run.
-- Safe to run again: it only creates or adds things that don't exist yet. Your data stays.
-- (Updated for Phase 2: study preferences, connections, sync links.)
--
-- Every table has user_id so each person only ever sees their own data once sign-in is added.
-- Row Level Security (RLS) is ON for every table with no public policies yet,
-- so only Rima's server (using the secret key) can read or write. Browsers can't.

-- The single local user until Google sign-in is added.
-- (Change nothing here; lib/db.js uses the same ID.)

-- ============ SETTINGS ============
create table if not exists user_settings (
  user_id          uuid primary key default '00000000-0000-0000-0000-000000000001',
  full_name        text,
  school           text,
  grad_date        date,
  timezone         text default 'America/New_York',
  target_roles     text[] default '{}',   -- e.g. {"Business Analyst","Product Analyst"}
  target_locations text[] default '{}',   -- e.g. {"Washington, DC","New York","Remote"}
  ai_provider      text default 'gemini',
  last_checked_at  timestamptz,           -- when the "catch-up on open" check last ran
  created_at       timestamptz default now()
);

-- ============ ACADEMICS ============
create table if not exists courses (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default '00000000-0000-0000-0000-000000000001',
  code           text,                     -- e.g. ISTM 4209
  name           text not null,
  professor      text,
  term           text,                     -- e.g. Spring 2027
  syllabus_text  text,                     -- text pulled out of the syllabus PDF
  grading        jsonb,                    -- e.g. [{"item":"Exams","weight":40}]
  color          text,
  created_at     timestamptz default now()
);

create table if not exists assignments (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default '00000000-0000-0000-0000-000000000001',
  course_id      uuid references courses(id) on delete cascade,
  title          text not null,
  type           text default 'assignment', -- assignment | exam | quiz | project | reading | presentation
  due_at         timestamptz,
  weight         numeric,                   -- % of final grade, if the syllabus says
  instructions   text,
  est_hours      numeric,                   -- Rima's estimate of how long it takes
  status         text default 'todo',       -- todo | in_progress | done
  confirmed      boolean default false,     -- true once YOU reviewed what the AI extracted
  calendar_event_id text,                   -- Google Calendar event, once synced
  created_at     timestamptz default now()
);

create table if not exists work_sessions (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default '00000000-0000-0000-0000-000000000001',
  assignment_id  uuid references assignments(id) on delete cascade,
  starts_at      timestamptz not null,
  ends_at        timestamptz not null,
  goal           text,                      -- what to get done in this block
  done           boolean default false,
  calendar_event_id text,
  created_at     timestamptz default now()
);

create table if not exists study_guides (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default '00000000-0000-0000-0000-000000000001',
  assignment_id  uuid references assignments(id) on delete cascade,
  kind           text default 'study_guide', -- study_guide | assignment_brief
  content        jsonb not null,             -- outline, key topics, practice questions, questions to ask
  created_at     timestamptz default now()
);

-- ============ PROFESSIONAL ============
create table if not exists jobs (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default '00000000-0000-0000-0000-000000000001',
  source         text,                      -- greenhouse | lever | ashby | adzuna | manual
  external_id    text,                      -- the job's ID at the source (prevents duplicates)
  title          text not null,
  company        text,
  location       text,
  url            text,
  deadline       date,
  description    text,
  requirements   text[],
  summary        text,                      -- Rima's 2-line summary
  match_score    int,                       -- 0-100
  match_reason   text,
  status         text default 'new',        -- new | saved | pursuing | dismissed
  found_at       timestamptz default now(),
  unique (user_id, source, external_id)
);

create table if not exists resumes (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default '00000000-0000-0000-0000-000000000001',
  label          text not null,             -- "Master" or "Tailored - Company X"
  is_master      boolean default false,
  content        jsonb not null,            -- sections and bullets
  job_id         uuid references jobs(id) on delete set null,
  created_at     timestamptz default now()
);

create table if not exists applications (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default '00000000-0000-0000-0000-000000000001',
  job_id         uuid references jobs(id) on delete set null,
  company        text not null,
  role           text not null,
  status         text default 'planning',   -- planning | applied | interviewing | offer | rejected | withdrawn
  applied_at     date,
  resume_id      uuid references resumes(id) on delete set null,
  plan           jsonb,                     -- Rima's step-by-step plan for this application
  contacts       jsonb default '[]',        -- [{"name":"","role":"","link":"","contacted":false}]
  notes          text,
  follow_up_on   date,
  created_at     timestamptz default now()
);

-- ============ PHASE 2: STUDY PREFERENCES ============
alter table user_settings add column if not exists study_start       time    default '10:00';
alter table user_settings add column if not exists study_end         time    default '22:00';
alter table user_settings add column if not exists max_hours_per_day numeric default 4;
alter table user_settings add column if not exists block_minutes     int     default 90;
alter table user_settings add column if not exists days_off          int[]   default '{}';  -- 0 = Sunday ... 6 = Saturday
alter table user_settings add column if not exists buffer_days       int     default 1;     -- finish this many days before the deadline

-- ============ PHASE 2: CONNECTIONS (Google Calendar, Notion, ...) ============
create table if not exists connections (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default '00000000-0000-0000-0000-000000000001',
  provider       text not null,             -- google | notion
  account        text,                      -- e.g. the Google email or Notion workspace name (shown in Settings)
  access_token   text,
  refresh_token  text,
  expires_at     timestamptz,
  data           jsonb default '{}',        -- e.g. {"calendar_id": "..."} or {"database_id": "...", "include_work_blocks": false}
  created_at     timestamptz default now(),
  unique (user_id, provider)
);

-- Remembers which Rima item matches which Google event / Notion page,
-- so edits update the same event instead of creating duplicates.
create table if not exists sync_links (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default '00000000-0000-0000-0000-000000000001',
  provider       text not null,
  item_type      text not null,             -- assignment | work_session
  item_id        uuid not null,
  external_id    text not null,
  synced_hash    text,                      -- fingerprint of what was last sent; unchanged items are skipped
  updated_at     timestamptz default now(),
  unique (user_id, provider, item_type, item_id)
);

-- ============ PHASE 2b: IMPORTED FROM CALENDAR ============
-- Remembers which calendar event an item came from, so importing twice doesn't duplicate it.
alter table assignments add column if not exists source_ref text;
-- Calendar events you removed from Rima, so they're never auto-added again.
alter table user_settings add column if not exists ignored_events text[] default '{}';

-- ============ PHASE 4–6: CAREER ============
alter table user_settings add column if not exists watch_companies jsonb default '[]';  -- [{"name","slug","platform"}]
alter table user_settings add column if not exists resume_text     text;                 -- your master resume (text)
alter table user_settings add column if not exists jobs_checked_at timestamptz;          -- last daily job search
alter table jobs          add column if not exists posted_at       timestamptz;
alter table jobs          add column if not exists grad_fit        text;                 -- ok | mismatch | unknown
alter table jobs          add column if not exists scored          boolean default false;
alter table applications  add column if not exists url             text;
alter table applications  add column if not exists cover_letter    text;
alter table applications  add column if not exists tailored        jsonb;                -- tailored resume suggestions

-- ============ CHATS (Ask FIVES history) ============
-- Each conversation with FIVES, so you can reopen past chats (like ChatGPT / Claude).
create table if not exists chats (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default '00000000-0000-0000-0000-000000000001',
  title       text not null default 'New chat',
  messages    jsonb not null default '[]',   -- [{role, text, actions?, attachments?}]
  created_at  timestamptz default now(),
  updated_at  timestamptz default now()
);
create index if not exists chats_user_recent on chats (user_id, updated_at desc);

-- ============ SECURITY ============
alter table user_settings enable row level security;
alter table courses       enable row level security;
alter table assignments   enable row level security;
alter table work_sessions enable row level security;
alter table study_guides  enable row level security;
alter table jobs          enable row level security;
alter table resumes       enable row level security;
alter table applications  enable row level security;
alter table connections   enable row level security;
alter table sync_links    enable row level security;
alter table chats         enable row level security;

-- Rima's server uses the secret key (the service_role). Make sure it can reach every table.
grant all on all tables in schema public to service_role;

-- ============ STARTER ROW ============
insert into user_settings (user_id) values ('00000000-0000-0000-0000-000000000001')
on conflict (user_id) do nothing;

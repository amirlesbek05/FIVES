# FIVES

**An AI study agent that turns your syllabi into a plan and keeps it up to date.**

Upload a syllabus and FIVES pulls out every exam, project and deadline, sends them to Notion as checkable tasks, and plans study time around your real calendar. When an exam shows up on your calendar, it adds it and re-plans on its own. **Ask FIVES** is a chat (text or voice) that can act on your data: move deadlines, re-plan your week, quiz you from your syllabus.

![Ask FIVES](docs/ask.png)

**Want to run it yourself?** Follow the step-by-step guide in [SETUP.md](SETUP.md).

| Today | Ask FIVES |
|---|---|
| ![Today](docs/today.png) | ![Chat](docs/chat.png) |

## Features
- **Syllabus → plan:** PDF or text in; deadlines, weights and dates out (AI extraction).
- **Notion + Google Calendar:** two-way done status with Notion; reads classes and busy times from Google Calendar; new calendar exams are imported automatically.
- **Planner:** study to-dos fitted around classes, study hours and days off.
- **Ask FIVES:** an agent with ~15 tools (function calling) to read and change schedules, courses, and Notion pages; file upload; voice in and out; saved chat history.
- **Test lab (self-improving):** 22 test questions run in a safe test mode, an AI grader scores each answer, and FIVES rewrites its own instructions, keeping a new version only if the score goes up. Every version is saved and can be restored.

## Built with
Next.js 16 · React · Tailwind CSS · Supabase (Postgres) · Gemini API (function calling) with a Groq backup · Notion API · Google Calendar API (OAuth) · Web Speech API · Gemini / ElevenLabs voice

---

## What you need (all free)

| Thing | Where | Why |
|---|---|---|
| Node.js 20+ | nodejs.org (LTS) | Runs FIVES on your computer |
| Gemini API key | aistudio.google.com → **Get API key** | FIVES's AI brain |
| Supabase project | supabase.com → **New project** | FIVES's database |
| Groq API key (optional) | console.groq.com | Backup AI if Gemini hits its free limit |

---

## Setup (first time, ~20 minutes)

### 1. Install the code's building blocks
Open Terminal in this folder and run:
```bash
npm install
```

### 2. Create your secrets file
```bash
cp .env.example .env.local
```
Open `.env.local` in VS Code. You'll fill it in over the next two steps.

### 3. Add your AI key
1. Go to **aistudio.google.com**, sign in, click **Get API key**, then **Create API key**.
2. Paste it after `GEMINI_API_KEY=` in `.env.local`.
3. (Optional) Do the same with a Groq key after `GROQ_API_KEY=`.

### 4. Set up the database
1. Go to **supabase.com**, create a free account, and click **New project** (name it `rima`; save the database password somewhere safe).
2. When it's ready, open **SQL Editor → New query**, paste everything from `supabase/schema.sql`, and click **Run**.
   *(Already set up from an older version? Run `supabase/chats.sql` the same way to turn on saved chats.)*
3. Go to **Project Settings → API** (or **API Keys**):
   - Copy the **Project URL** into `SUPABASE_URL=`
   - Copy the **secret** key (starts with `sb_secret_`) into `SUPABASE_SECRET_KEY=`

### 5. Start FIVES
```bash
npm run dev
```
Open **http://localhost:3000/setup**. Both lights should be green. Click **Run test** to make sure the AI answers.

To stop FIVES, go back to Terminal and press `Ctrl + C`. Next time, just run `npm run dev` again.

---

## If something's red

| Message | Fix |
|---|---|
| "No key for gemini" | `GEMINI_API_KEY` is empty, or you edited `.env.example` instead of `.env.local`. Restart `npm run dev` after editing. |
| "Model not found" | Change `GEMINI_MODEL` in `.env.local` to a Flash model your key can use (check the model list in AI Studio). |
| "Rate limit hit" | The free tier ran out for now. Wait, or add a Groq key as a backup. |
| "Supabase is not set up yet" | `SUPABASE_URL` or `SUPABASE_SECRET_KEY` is missing in `.env.local`. |
| "relation ... does not exist" | The SQL in step 4 didn't run. Run `supabase/schema.sql` again. |

---

## Connecting Google Calendar (optional)
1. **console.cloud.google.com** → new project `FIVES` → enable **Google Calendar API**.
2. **Google Auth Platform** → Get started → app name `FIVES`, audience **External** → add yourself under **Audience → Test users**.
3. **Clients → Create client → Web application**, redirect URI: `http://localhost:3000/api/connections/google/callback`.
4. Put the Client ID / secret in `.env.local` as `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`, restart, then **Settings → Connect Google Calendar**.

FIVES only asks to manage calendars it creates (a separate "FIVES" calendar) and to see when you're busy, not your event details.

## Connecting Notion (optional)
1. **notion.so/profile/integrations** → New integration (Internal) → copy the secret.
2. In Notion, make a page for FIVES → ••• → Connections → add the integration → Share → Copy link.
3. **Settings → Notion**: paste the secret and the link. FIVES creates a "FIVES — Assignments" database there.

## How the code is organized

```
app/
  page.js                ← Today: what's due + study schedule
  ask/page.js            ← Ask FIVES chat (voice, files, live hologram)
  courses/, syllabus/    ← classes and syllabus upload
  lab/page.js            ← Test lab (run tests, self-improve, restore versions)
  settings/, setup/      ← connections, study preferences, system check
  components/            ← sidebar, hologram, saved chats, voice, icons
  api/                   ← server routes (chat, courses, plan, sync, evals, ...)
lib/
  ai.js                  ← every AI call (retries, Gemini → Groq fallback)
  agent/                 ← Ask FIVES: agent loop, tools, instructions.md
  evals/                 ← Test lab: run.js (tests + grader), improve.js (self-improvement)
  planner.js, replan.js  ← fits study to-dos around your calendar
  sync.js, destinations/ ← Notion + Google Calendar sync
  autoImport.js          ← picks up new exams from your calendar
evals/cases.json         ← the test questions (edit freely)
supabase/schema.sql      ← all tables
supabase/chats.sql       ← adds saved chats to an existing database
.env.example             ← template for your keys (never commit .env.local)
```

## Rules this project follows
- Keys live only in `.env.local` and server code. Never in `page.js` or anything marked `"use client"`.
- Every table has a `user_id`, so other people can use FIVES later without a rewrite.
- Nothing personal is hard-coded. Your name and courses go in the database.
- The AI never saves dates on its own. You confirm what it extracted first.

## Roadmap
- [x] Syllabus → deadlines, planner, Notion + Google Calendar sync
- [x] Ask FIVES agent with tools, file upload and voice
- [x] Test lab: evals + self-improving instructions
- [ ] Stronger model option (paid API)
- [ ] Deep research, phone app, voice commands
- [ ] Computer control: create documents, submit assignments (with review)
- [ ] Release: sign-in, hosting, Notion OAuth

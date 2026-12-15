# How to set up FIVES

FIVES runs on your own computer. It takes about 20–30 minutes the first time. Everything it needs has a free plan.

You'll need:
- A Mac or Windows laptop
- A free **Supabase** account (the database)
- A free **Google AI Studio** key (the AI)
- Optional: **Notion** (to see your deadlines and to-dos there), **Google Calendar** (so FIVES plans around your classes)

---

## 1. Install Node.js

Go to **nodejs.org**, download the **LTS** version and install it.

To check it worked, open Terminal (Mac) or Command Prompt (Windows) and type:

```
node -v
```

You should see a version number like `v22.x`.

## 2. Get the code

Either download it from GitHub (**Code → Download ZIP**, then unzip), or run:

```
git clone https://github.com/YOUR-USERNAME/fives.git
```

Then go into the folder and install everything:

```
cd fives
npm install
```

## 3. Make your settings file

```
cp .env.example .env.local
```

(On Windows: `copy .env.example .env.local`)

Open `.env.local` in any text editor. You'll paste your keys here in the next steps. This file stays on your computer and is never uploaded.

## 4. Get your AI key

1. Go to **aistudio.google.com** and sign in with Google.
2. Click **Get API key → Create API key**.
3. Paste it into `.env.local` after `GEMINI_API_KEY=`

## 5. Set up the database

1. Go to **supabase.com**, make an account and click **New project**. Any name works.
2. When it's ready, open **SQL Editor → New query**.
3. Open the file `supabase/schema.sql` from the code, copy everything, paste it in and click **Run**. You should see "Success".
4. Go to **Project Settings → API Keys** and copy two things into `.env.local`:
   - the Project URL → `SUPABASE_URL=`
   - the **secret** key (starts with `sb_secret_`) → `SUPABASE_SECRET_KEY=`

## 6. Start it

```
npm run dev
```

Open **http://localhost:3000** in your browser.

Go to **localhost:3000/setup** first. Both lights should be green. If one is red, see "If something doesn't work" below.

Then go to **Settings**, add your name and your study hours, and save.

To stop FIVES, go back to Terminal and press `Ctrl + C`. Next time you only need `npm run dev`.

## 7. Add your classes

Open **Courses → Add a syllabus** and upload a syllabus PDF. FIVES pulls out the assignments and exams, shows them to you to check, and plans study to-dos before each one.

You can also just talk to it in **Ask FIVES**, for example: "I have a quiz in Java next Friday at 2pm".

---

## Optional: Notion

This puts your deadlines and FIVES's to-dos into Notion, so they show up in Notion Calendar too.

1. Go to **notion.so/profile/integrations → New integration**, then copy the token (starts with `ntn_`).
2. In the integration's **Content access** tab, add the Notion page where your databases are.
3. In FIVES, go to **Settings → Notion**, paste the token and a link to the database you want deadlines in (open the database → ••• → Copy link). Click **Connect Notion**.

## Optional: Google Calendar

This lets FIVES see when you're busy, so study to-dos don't land on top of your classes. It's the longest step, so skip it at first if you want.

1. Go to **console.cloud.google.com**, make a new project and turn on **Google Calendar API**.
2. Open **Google Auth Platform → Get started**. Pick **External**, then add your own email under **Audience → Test users**.
3. Go to **Clients → Create client → Web application** and add this redirect link:
   `http://localhost:3000/api/connections/google/callback`
4. Copy the Client ID and secret into `.env.local` (`GOOGLE_CLIENT_ID=` and `GOOGLE_CLIENT_SECRET=`).
5. Restart FIVES (`Ctrl + C`, then `npm run dev`), go to **Settings → Connections** and click **Connect (busy times only)**.

Tip: Google signs you out every 7 days while the app is in "Testing". To stop that, go to **Audience → Publish app**. When you reconnect, Google will warn that the app isn't verified. That's normal for your own app: click **Advanced → Go to FIVES**.

## Optional: voice

FIVES can read your daily briefing out loud. It works without any setup using your computer's voice. For a better voice, add this to `.env.local` (it uses the same Gemini key):

```
VOICE_PROVIDER=gemini
GEMINI_TTS_VOICE=Charon
```

---

## If something doesn't work

| What you see | What to do |
|---|---|
| `command not found: node` | Node isn't installed, or Terminal was open before you installed it. Close Terminal, open it again. |
| "No key for gemini" | `GEMINI_API_KEY` is empty in `.env.local`. Save the file and restart with `npm run dev`. |
| "Model not found" | Change `GEMINI_MODEL` in `.env.local` to a Flash model listed in AI Studio. |
| "Rate limit hit" | The free AI quota ran out for now. Wait a bit and try again. |
| "Supabase is not set up yet" | `SUPABASE_URL` or `SUPABASE_SECRET_KEY` is missing in `.env.local`. |
| "relation ... does not exist" | The database step didn't finish. Run `supabase/schema.sql` again (it's safe to run twice). |
| Changes in `.env.local` don't do anything | Restart: `Ctrl + C`, then `npm run dev`. |

Still stuck? Open an issue on GitHub with a screenshot of the error.

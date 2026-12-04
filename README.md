# Parley

**Parley** is a modern, real-time messaging website: private one-to-one chats, group chats, photos and files,
read receipts, typing indicators and online status. It works on computers, tablets and phones, has light and dark themes,
and keeps everything in a secure cloud database so your messages are there on every device.

It is built with **React** (the website) and **Supabase** (accounts, database, file storage and real-time updates).
You don't need to run a server yourself.

| Desktop | Group info | Dark mode |
| --- | --- | --- |
| ![Private chat on desktop](docs/screenshots/private-chat.jpg) | ![Group info panel](docs/screenshots/group-info.jpg) | ![Dark mode](docs/screenshots/dark-mode.jpg) |

| Sign up | iPad | Phone: chats | Phone: conversation |
| --- | --- | --- | --- |
| ![Sign-up page](docs/screenshots/sign-up.jpg) | ![iPad layout](docs/screenshots/ipad.jpg) | ![Chat list on a phone](docs/screenshots/phone-list.jpg) | ![Conversation on a phone](docs/screenshots/phone-chat.jpg) |

## Use it now with nothing to set up (works on an iPad)

There is a ready-to-use copy of Parley that runs **inside Claude**, so there is nothing to install, host or configure.
It works in Safari or the Claude app on an iPad, as well as on phones and computers.

**Open it:** <https://claude.ai/artifact/MRxQ2TKGmJ5P6AXopBRaW2>

1. Open the link while signed in to Claude. The first time, pick the name and username friends will see you by.
   There is no password: your Claude sign-in is your Parley account.
2. To chat with friends, invite each of them: open the link, tap **Share**, enter their email address and give them
   **Editor** access. They need a Claude account. Someone with only view access sees a message explaining this.
3. Friends open the same link, pick their own name, and find each other by username (tap the pencil icon for a new chat).

**Making the link public.** You can turn on a public link in the **Share** menu so anyone can open the page, but
Claude only lets people you've invited by email as **Editor** send messages. Anyone else who opens the public link
sees a screen asking them to request an invite, and can't see anyone's name, profile or chats. So a public link works
as a front door: share it widely, then invite the people who ask to join.

| iPad, upright | iPad, sideways |
| --- | --- |
| ![Parley inside Claude on an iPad held upright](docs/screenshots/claude-ipad.jpg) | ![Parley inside Claude on an iPad held sideways](docs/screenshots/claude-ipad-landscape.jpg) |

**How it differs from the Supabase version**

- **Sign-in comes from Claude**, so there is no sign-up form, password or "Sign out". To stop using it, close the page;
  to remove yourself, use **Settings → Delete my Parley profile**.
- **Messages are encrypted on each person's device.** Messages, photos, files, and group names and pictures are locked
  with keys that only the members of that chat hold, so nobody else using this Parley can read them, and people added to
  a group later can't read what was said before they joined. Your private key is kept in your own private storage in
  Claude, so your chats open on any device where you're signed in. Display names, usernames, profile pictures and
  "About" text are visible to everyone who uses this copy, so people can find each other.
- **Who can change it:** everyone you invite as Editor can also publish changes to the page itself, so only invite
  people you trust (an Editor could publish a different version of the app).
- **Files:** photos are shrunk before sending; other files can be up to 5 MB. Tapping a file asks Claude to save it.
- **Notifications** (a sound and a pop-up) appear while Parley is open. It can't alert you when it's closed.
- **Storage** is generous for a circle of friends; photos and files use the most space.

The code for this version is in `src/hosted/` (it reuses all the screens from `src/components/`). To rebuild it after
changing the code, run `npm run build:hosted`; the result is `hosted-dist/parley.js` and `hosted-dist/parley.css`,
which are published together with `src/hosted/page.html`.

---

## Contents

0. [Use it now with nothing to set up (works on an iPad)](#use-it-now-with-nothing-to-set-up-works-on-an-ipad)
1. [Features](#features)
2. [Set it up (about 15 minutes)](#set-it-up-about-15-minutes)
3. [Put it on the internet](#put-it-on-the-internet)
4. [Where the settings live](#where-the-settings-live)
5. [Security](#security)
6. [Running the tests](#running-the-tests)
7. [Developing with a local database (optional)](#developing-with-a-local-database-optional)
8. [Changing the name, colours and logo](#changing-the-name-colours-and-logo)
9. [Project structure](#project-structure)
10. [Troubleshooting](#troubleshooting)

---

## Features

**Accounts**
- Sign up with a username, display name, email and password; log in and out; reset a forgotten password.
- Usernames are unique (checked live while you type).
- Stay signed in after closing or refreshing the page.
- Edit your profile: picture, display name, username and a short "about" line. Change your password or delete your account.

**Private chats**
- Find people by username and start a conversation.
- Messages appear instantly for both people — no refreshing.
- Your messages and theirs look different; every message shows its time.
- Unread counters, a "new messages" divider, and read receipts (✓ sent, ✓✓ read).
- Delete a chat from your list, or clear its messages just for you.

**Groups**
- Create a group with a name and optional picture, and add several people.
- In groups, each message shows who sent it.
- Admins can add and remove people, make others admins, rename the group and change its picture.
- Anyone can leave. If the last admin leaves, another member is made admin automatically.
- People added later only see messages from after they joined.

**In every chat**
- Emoji picker, reply to a message, edit and delete your own messages.
- Send photos and files (up to 25 MB) — paste, drag and drop, or use the paperclip.
- "Typing…" indicator, online status and "last seen".
- Search inside a conversation, with matches highlighted.
- Notifications for new messages (in-app pop-ups, optional desktop notifications and sounds).

**Design**
- Original look with its own colours, logo and icons. Light and dark themes (or follow your device).
- Desktop: chat list on the left, conversation on the right, details panel on wide screens.
- Phones and tablets: one screen at a time with a back button, big touch targets, long-press for message options.
- Loading, empty and error states everywhere, plus smooth animations.

---

## Set it up (about 15 minutes)

You need:

- A free **Supabase** account → <https://supabase.com>
- **Node.js** version 20 or newer → <https://nodejs.org> (choose the "LTS" download)
- This project's files on your computer (download the ZIP from GitHub, or `git clone` it)

> Supabase changes its dashboard from time to time, so a menu might be named slightly differently from what's written
> here. The steps stay the same.

### Step 1 — Create a Supabase project

1. Sign in at <https://supabase.com/dashboard> and click **New project**.
2. Give it a name (for example `parley`), choose a strong database password (save it somewhere safe) and pick the
   region closest to your users.
3. Wait a minute or two while the project starts.

### Step 2 — Create the database

This one step creates every table, security rule, storage bucket and real-time setting the app needs.

1. In your project, open **SQL Editor** (in the left sidebar) and click **New query**.
2. Open the file [`supabase/migrations/20261203120000_parley_schema.sql`](supabase/migrations/20261203120000_parley_schema.sql)
   from this project in a text editor, select everything and copy it.
3. Paste it into the SQL Editor and click **Run**. You should see "Success. No rows returned".

It's safe to run the file again later (for example after updating the app) — it won't delete anything.

### Step 3 — Choose how sign-up works

Open **Authentication → Sign In / Providers → Email**.

- **Easiest (good for trying it out):** turn **Confirm email** *off*. People can use the app straight after signing up.
- **Recommended for a public site:** keep **Confirm email** *on*, and set up an email service (next point). New users get
  an email with a link they must click before they can sign in.

**About emails:** Supabase's built-in email sender is only for testing. It sends very few emails per hour and may only
deliver to addresses of your own Supabase team members. Before inviting real users, connect your own email provider in
**Authentication → Emails → SMTP Settings** (services such as Resend, Postmark, Brevo or Amazon SES work). This is also
needed for the "Forgot password" email.

### Step 4 — Tell Supabase where the app lives

Open **Authentication → URL Configuration**:

- **Site URL:** `http://localhost:5173` for now. (Change it to your real address once the site is online.)
- **Redirect URLs:** add `http://localhost:5173/**`. Later also add your real address, e.g. `https://your-app.vercel.app/**`.

These are used by the links in confirmation and password-reset emails.

### Step 5 — Copy your two keys into the app

1. In Supabase, open **Project Settings → API Keys** (or click the **Connect** button at the top of the dashboard).
2. Find:
   - your **Project URL** — looks like `https://abcdefghijklmnop.supabase.co`
   - your **Publishable key** — starts with `sb_publishable_…`
     (older projects show an **anon / public** key instead; that works too).
3. In the project folder, make a copy of the file **`.env.example`** and name the copy **`.env.local`**.
4. Open `.env.local` and fill in the two values:

   ```
   VITE_SUPABASE_URL=https://abcdefghijklmnop.supabase.co
   VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_xxxxxxxxxxxxxxxxxxxx
   ```

> ⚠️ Only ever use the **publishable** (or **anon**) key here. It is designed to be visible in a website.
> **Never** put the **secret** key or the **service_role** key in this file or anywhere in the website — those keys
> bypass all security rules.

`.env.local` is listed in `.gitignore`, so it won't be uploaded to GitHub by accident.

### Step 6 — Start the app

Open a terminal in the project folder and run:

```bash
npm install
```

```bash
npm run dev
```

Then open <http://localhost:5173> in your browser, create an account, and you're in.
To try chatting, open a second browser (or a private/incognito window), create a second account, and search for the
first account's username.

If you see a **"Connect Parley to Supabase"** page instead, the app can't find your keys (step 5 — and restart
`npm run dev` after creating `.env.local`). A **"Finish setting up the database"** page means step 2 hasn't been run yet.

---

## Put it on the internet

The app is a "static site": `npm run build` produces a `dist` folder that any static host can serve.
Ready-made settings for **Vercel** and **Netlify** are included.

### Vercel

1. Put the project on GitHub (or GitLab/Bitbucket).
2. At <https://vercel.com>, click **Add New → Project** and import the repository. Vercel detects **Vite** automatically.
3. Before deploying, open **Environment Variables** and add both:
   - `VITE_SUPABASE_URL` = your Project URL
   - `VITE_SUPABASE_PUBLISHABLE_KEY` = your publishable key
4. Click **Deploy**. When it's done you get an address like `https://parley-yourname.vercel.app`.
5. Back in Supabase → **Authentication → URL Configuration**: set **Site URL** to that address and add
   `https://parley-yourname.vercel.app/**` to **Redirect URLs**.

### Netlify

1. At <https://app.netlify.com>, choose **Add new site → Import an existing project** and pick the repository.
   The build settings are read from `netlify.toml` (build command `npm run build`, publish folder `dist`).
2. Under **Site configuration → Environment variables**, add the same two variables as above.
3. Deploy, then add the site address to Supabase's **Site URL** and **Redirect URLs** (step 5 of Vercel).

### Anywhere else

Run `npm run build` (with the two variables set) and upload the `dist` folder. Configure the host to send every unknown
path to `index.html` (a "single-page app" fallback) so links like `/chat/…` work after a refresh.
`public/_redirects` already does this for hosts that support that file.

> The two `VITE_…` values are baked into the website when it's built. If you change them, build/deploy again.

---

## Where the settings live

| What | Where | Notes |
| --- | --- | --- |
| Supabase project address | `VITE_SUPABASE_URL` in `.env.local` (and in your host's environment variables) | Public — safe in the browser |
| Supabase publishable / anon key | `VITE_SUPABASE_PUBLISHABLE_KEY` in `.env.local` (and in your host's environment variables) | Public — safe in the browser |
| Example of the above | `.env.example` | Copy it to `.env.local` |
| Database tables, security rules, storage, real-time | `supabase/migrations/20261203120000_parley_schema.sql` | Run in the Supabase SQL Editor |
| Email confirmation, SMTP, password rules | Supabase dashboard → **Authentication** | |
| Allowed redirect addresses | Supabase dashboard → **Authentication → URL Configuration** | Must include your site's address |
| Local-development Supabase settings | `supabase/config.jsonc` | Only used by the Supabase CLI |
| Hosting settings | `vercel.json`, `netlify.toml`, `public/_redirects` | |

There are **no secret keys anywhere in this project**, and none are needed.

---

## Security

How your data is protected:

- **Passwords** are handled entirely by Supabase Auth and stored only as salted bcrypt hashes. The app never sees or
  stores them.
- **Every table has Row Level Security.** The database itself checks every request, so even someone who edits the
  website's code in their browser can only reach what they're allowed to:
  - You can only read conversations you're a member of, and only messages sent since you joined (or since you cleared the chat).
  - You can only send messages as yourself, only into your own conversations.
  - Only the sender can edit or delete a message.
  - Only group admins can add/remove members, change roles, rename the group or change its picture.
  - You can only change your own profile. Other people can see your public profile (username, display name, picture,
    "about", last seen) but never your email address.
- Sensitive actions (creating chats and groups, managing members, editing and deleting messages, read receipts) go
  through database functions that validate every input and permission.
- **Files:** photos and files sent in chats are stored in a *private* bucket. Only members of that conversation can
  download them, using short-lived links. Profile and group pictures are in a public bucket, but only their owner (or a
  group admin) can change them. Size and type limits are enforced by the server.
- **Real-time:** live updates use private channels. The server only lets you listen to your own updates and to typing
  indicators of conversations you belong to.
- **Input checks** happen in both the app (helpful messages) and the database (the real enforcement): username format,
  name and message lengths, file sizes and types.
- Message text is always shown as plain text (links are made clickable safely), so nobody can inject code into your page.

The backend test suite (below) checks these rules from the outside, as an attacker would.

---

## Running the tests

Two test suites are included. Both need a Supabase backend to talk to; the simplest is the local one described in the
next section. **Don't run them against a live site with real users** — they create test accounts.

**Backend security tests** — check accounts, permissions, real-time delivery and storage rules directly against the
database (13 tests):

```bash
SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_KEY=<your publishable key> npm run test:backend
```

**End-to-end browser tests** — three people (Alice, Bob and Cara) sign up in separate browsers and use the real app:
create accounts, log in, search by username, private chat (with read receipts, typing, reply, edit, delete and search),
create a group, add members, group messages, admin actions, leaving, profile and group pictures, photos, emoji,
refresh, log out and back in, and the layout on desktop, iPad (portrait and landscape) and phone, plus dark mode
(15 tests). Screenshots are saved to `test-results/screenshots/`.

```bash
npx playwright install chromium
```

```bash
npm run test:e2e
```

The app must be configured with `.env.local` (it starts the dev server automatically). To test a deployed copy, set
`E2E_BASE_URL`, e.g. `E2E_BASE_URL=https://staging.example.com npm run test:e2e`.

**Tests for the version that runs inside Claude** — the same flows against the hosted build, with Claude's database,
sign-in and presence replaced by a small local stand-in (`tests/hosted/mock-server.mjs`), so no Supabase is needed.
They also check that messages are stored encrypted, that people can't read each other's private keys or change each
other's profiles, that someone who leaves a group can't read later messages, and the layout on desktop, iPad (upright,
sideways and iPad mini) and phone (16 tests). Screenshots are saved to `test-results/hosted-screenshots/`.

```bash
npm run test:hosted
```

---

## Developing with a local database (optional)

If you have **Docker** installed you can run a complete Supabase on your own computer — handy for development and for
the tests above. The database setup file is applied automatically.

```bash
npx supabase start
```

When it finishes it prints the local **API URL** (`http://127.0.0.1:54321`) and a **Publishable key**. Put them in
`.env.local`, then run `npm run dev` as usual. `npx supabase status` shows them again; `npx supabase stop` shuts it down.

To push the database setup to a hosted project from the command line instead of the SQL Editor:

```bash
npx supabase link --project-ref <your-project-ref>
```

```bash
npx supabase db push
```

---

## Changing the name, colours and logo

- **Name and tagline:** `src/lib/brand.ts` (also update `<title>` in `index.html` and `public/manifest.webmanifest`).
- **Colours, corner roundness, shadows** for both themes: `src/styles/tokens.css`.
- **Logo:** `src/components/ui/Logo.tsx` (in the app) and `public/favicon.svg`, `public/icon-*.png`,
  `public/apple-touch-icon.png` (browser tab and home-screen icons).

---

## Project structure

```
├── index.html                  Page shell (title, icons, theme)
├── .env.example                Template for your two Supabase settings
├── supabase/
│   ├── migrations/…_parley_schema.sql   The whole database: tables, security rules, functions, storage, real-time
│   └── config.jsonc            Settings for the optional local Supabase
├── src/
│   ├── main.tsx, App.tsx       Start-up, routing, sign-in guard, "finish setup" screen
│   ├── components/
│   │   ├── auth/               Sign in, sign up, forgot / reset password
│   │   ├── sidebar/            Chat list, search, filters
│   │   ├── chat/               Conversation header, messages, bubbles, composer, emoji picker
│   │   ├── panels/             New chat, new group, settings, contact & group info
│   │   └── ui/                 Buttons, avatars, menus, dialogs, toasts…
│   ├── hosted/                 The version that runs inside Claude: encryption, Claude database adapter, start-up
│   ├── services/
│   │   ├── chatActions.ts      Everything that reads or changes chats and messages
│   │   └── realtime.ts         Live updates, typing, online status, notifications
│   ├── store/                  App state (signed-in user, chats, UI)
│   ├── lib/                    Helpers: Supabase client, formatting, validation, images, emoji…
│   └── styles/                 Design tokens (colours/themes), components, layout
├── tests/
│   ├── backend/                Security and permission tests against the database
│   ├── e2e/                    Browser tests of all main user flows
│   └── hosted/                 Browser tests of the Claude version, with a local stand-in for Claude
├── public/                     Icons, web-app manifest, hosting redirect rules
├── vercel.json, netlify.toml   Hosting settings
└── docs/screenshots/           Images used in this README
```

**Handy commands**

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the app at <http://localhost:5173> with live reloading |
| `npm run build` | Check the code and create the production website in `dist/` |
| `npm run preview` | Serve the built `dist/` folder at <http://localhost:4173> |
| `npm run typecheck` | Check the code for mistakes without building |
| `npm run test:backend` | Run the database security tests |
| `npm run test:e2e` | Run the browser tests |
| `npm run build:hosted` | Build the version that runs inside Claude into `hosted-dist/` |
| `npm run test:hosted` | Build it and run its browser tests (needs nothing else) |

---

## Troubleshooting

**"Connect Parley to Supabase" page** — `.env.local` is missing, misnamed or empty (step 5). Restart `npm run dev`
after creating it. On a deployed site, add the two variables in your host's settings and redeploy.

**"Finish setting up the database" page** — The database file hasn't been run in the SQL Editor yet (step 2).

**"Email not confirmed"** — Email confirmation is on. Click the link in the email, or turn **Confirm email** off
(step 3).

**No confirmation or password-reset email arrives** — Supabase's built-in sender is heavily limited. Set up your own SMTP
provider (step 3). Also check the spam folder.

**"Email rate limit exceeded" / "Too many requests"** — Supabase limits how often emails can be sent and how many
sign-ups can happen per hour from one address. Wait a while, or raise the limits in **Authentication → Rate Limits**
(custom SMTP allows higher limits).

**The email link opens a "localhost" page that doesn't load** — Update **Site URL** and **Redirect URLs** in
**Authentication → URL Configuration** to your real site address (step 4).

**Messages only appear after refreshing** — Make sure the full database file ran without errors (it also sets up the
real-time permissions). The app reconnects automatically when the connection drops; a "Reconnecting…" badge appears next
to "Chats" while it's offline.

**A page shows "404" after refreshing on the deployed site** — The host needs the single-page-app fallback (see
"Anywhere else" above). Vercel and Netlify are already configured.

**Changed `.env.local` but nothing happened** — Stop `npm run dev` (Ctrl + C) and start it again. For deployed sites,
change the variables in your host's settings and redeploy.

# Year-end awards

A three-phase voting site for a Discord group: nominations, head-to-head voting and a live awards reveal. Anonymous ballots, Discord login, and admin moderation. It runs on free tiers of Supabase and Cloudflare Pages.

## How it works
- **Closed:** a holding page.
- **Invite codes:** voters don't log in. Generate a code per friend on the admin page and DM them their link (`?invite=CODE`). A code works for nominating and for one ballot, and is never linked to the ballot. Only the admin logs in with Discord.
- **Nominations:** people with a code add titles per category. Existing entries are suggested as you type, and exact duplicates are ignored.
- **Voting:** each voter plays a single-elimination bracket per category, so N entries take N−1 taps. They can pick "Can't decide" or skip a category. They can undo picks or redo a category before submitting. One submit at the end stores the ballot with **no code and no timestamp**, and marks the code used.
- **Results:** a public ranking page. Rankings use a Bradley-Terry model over every matchup from every ballot.
- **Admin (`#admin`):** switch phases, rename, hide or unhide, merge or unmerge duplicates, and add entries.
- **Presenter (`#present`):** full-screen awards-show slides. Click or press → to advance, ← to go back, Esc to exit.

## Setup (about 15 minutes)

### 1. Supabase
1. Create a free project at supabase.com.
2. Open **SQL Editor**, paste all of `supabase/schema.sql` and run it.
3. Go to **Project Settings → API** and copy the **Project URL** and the **anon public** key.

### 2. Discord login
1. At discord.com/developers/applications, click **New Application** and name it something like "Year-end awards".
2. Go to **OAuth2** and add the redirect `https://YOUR-PROJECT.supabase.co/auth/v1/callback`. Then copy the **Client ID** and reset and copy the **Client Secret**.
3. In Supabase, go to **Authentication → Sign In / Providers → Discord**, enable it, and paste the ID and secret.

### 3. Hosting (Cloudflare Pages)
1. Push this folder to a GitHub repo.
2. In the Cloudflare dashboard, go to **Workers & Pages → Create → Pages → Connect to Git** and pick the repo.
3. Set the build command to `npm run build` and the output directory to `dist`.
4. Add the environment variables `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
5. Deploy and note the URL (`https://something.pages.dev`).
6. Back in Supabase, go to **Authentication → URL Configuration**. Set **Site URL** to that URL and add it under **Redirect URLs**.

### 4. Make yourself admin
1. Open the site and log in with Discord once.
2. In Discord, turn on **Settings → Advanced → Developer Mode**, then right-click your name and choose **Copy User ID**.
3. Run this in the SQL Editor:
   ```sql
   insert into admins select id from auth.users where raw_user_meta_data->>'provider_id' = 'YOUR_DISCORD_USER_ID';
   ```
4. Reload the site. An **Admin** link appears in the header.

## Customising
- **Look:** edit the variables at the top of `src/style.css`.
- **Images:** put `logo.png` (header) and `bg.jpg` (page background) in `public/assets/`. For per-category slide backgrounds, put an image in `public/assets/` and run:
  `update categories set image_url = 'assets/game.jpg' where id = 'game';`
- **Categories:** add, rename or reorder rows in the `categories` table, for example `insert into categories (id, name, sort) values ('song','Song of the Year',7);`.
- **Year:** `update settings set year = 2027;`

## Local development
Copy `.env.example` to `.env`, fill in the values, then run `npm install && npm run dev`. Add `http://localhost:5173` to the Supabase redirect URLs.

## Privacy notes
- Ballots have no user id and no timestamp, and only `get_matchups()` can read them: admins any time, everyone once results are out.
- Nominations aren't linked to who submitted them.
- Supabase's Discord login requests the `identify` and `email` scopes. Emails are kept in Supabase's auth table, which only the project owner can see, and the site never displays them.

## GIF page links (optional)
Klipy and Tenor page links, such as `https://klipy.com/gifs/...`, are converted into direct media links by a small Supabase Edge Function. To deploy it, go to Supabase → **Edge Functions → Deploy a new function → Via Editor**, name it `resolve-gif`, paste in `supabase/functions/resolve-gif/index.ts`, and deploy. If you skip this, page links show a hint to use Discord's "Copy Media Link" instead. Those media links, and Discord's proxied versions of them, work without the function.

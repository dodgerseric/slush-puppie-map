# Turning on "Send us a spot" and "Still here?"

The map works without this. These steps add the free database (Supabase) that stores
spots visitors send in and the "Still here?" votes. It takes about 15 minutes.

## How it works

- A visitor fills in **Send us a spot**: name, city, a pin on the map, and optionally address,
  notes, a link (like their TikTok) and a photo.
- The spot shows up right away as an orange **Online lead**, marked "Sent in by a visitor".
- Anyone can tap **Still here?** on an Online lead: "Yes, I saw it" or "No, it's gone".
- When **3 different people** say yes (and more say yes than no), the pin turns blue:
  **Crowd verified**. When 3 say it's gone, it shows **Reported gone**.
- Your own **Confirmed** (green) and **Gone** spots never change from votes, and they don't
  show the buttons. Green always means *you* saw it.
- Photos are private. Only you can see them, in the Supabase dashboard.

Spam and duplicate protection:
- A hidden "trap" box that only bots fill in, and a check that the form wasn't sent instantly.
- At most 5 submissions and 40 votes per day from one internet connection.
- One vote per spot per person (by internet connection and by browser). Voting again changes
  your answer instead of adding another vote.
- Spots must be in Southern California.
- If a pin is within about 150 m of a spot already on the map, the form asks "Same place?" first.
  Two visitor spots closer than 75 m are refused as duplicates.
- Visitors' internet addresses are scrambled (hashed) before they're saved.

## Step 1: Make a Supabase account and project

1. Go to <https://supabase.com> and click **Start your project**.
2. Click **Continue with GitHub** and sign in with your GitHub account.
3. Click **New project**.
   - Name: `slush-puppie-map`
   - Database password: click **Generate a password** and save it somewhere safe
     (you won't need it for this, but don't lose it). Never put it in the website files.
   - Region: **West US (North California)** (closest to SoCal).
   - Plan: **Free**.
4. Click **Create new project** and wait a minute or two while it sets up.

## Step 2: Create the tables (copy and paste one file)

1. In your project, click **SQL Editor** in the left sidebar.
2. Click **New query**.
3. Open `supabase/setup.sql` from this repo (on GitHub, open the file and click the
   **Copy raw file** button), and paste the whole thing into the editor.
4. Click **Run**. You should see **Success. No rows returned**.
   If Supabase warns that the query has "destructive operations", that's the line that
   refreshes the photo upload rule. Click **Run this query**.
5. Click **Table Editor** in the sidebar. You should see 3 tables: `settings`,
   `submissions` and `votes`.

## Step 3: Connect the website

1. Click the **Connect** button at the top of your project (or **Project Settings > API Keys**).
2. Copy two things:
   - **Project URL**, like `https://abcdefghijklm.supabase.co`
   - **Publishable key**, starting with `sb_publishable_`. If you don't see one, click
     **Create new API keys** on the API Keys page.
   - Do **not** use the secret key (`sb_secret_...`) or the `service_role` key.
3. On GitHub, open `config.js`, click the pencil icon, and paste them in between the quotes:
   ```js
   window.SLUSH_CONFIG = {
     supabaseUrl: "https://abcdefghijklm.supabase.co",
     supabaseKey: "sb_publishable_xxxxxxxx"
   };
   ```
4. Click **Commit changes**. The live site updates in a minute or two.

The publishable key is meant to be public. The tables are locked so the website can only use
three functions: send a spot, vote, and read the map data.

## Step 4: Test it

1. Open the live site. You should see **Know a spot? Add it to the map** at the top.
2. Send a test spot (wait a few seconds before clicking Send, the spam check blocks instant sends).
3. In Supabase, open **Table Editor > submissions**. Your test spot is there.
4. To remove it: untick **show_on_map** on that row (or select the row and delete it).

## Everyday jobs

**Hide a spam or wrong spot:** Table Editor > `submissions` > untick `show_on_map`.

**Look at photos:** Storage > `spot-photos` > `uploads`. The `photo_path` column in
`submissions` tells you which photo belongs to which spot.

**Change how many confirmations it takes:** Table Editor > `settings` > change
`verify_threshold` (and `gone_threshold`). The website updates on the next page load.

**Check new spots before they go on the map:** set `auto_publish` to false in `settings`.
New submissions then arrive with `show_on_map` unticked, and you tick it after checking.

**You went and saw a visitor's spot yourself:** add it to `spots.csv` as `Confirmed` like any
other spot, then untick `show_on_map` on the visitor's row so it isn't on the map twice.

**Project paused:** free projects can pause after a long quiet stretch. If Supabase emails you
about it, open the project and click **Restore**. The map keeps working while paused; only
the form and buttons stop.

## SQL to try (SQL Editor)

```sql
-- Newest visitor spots
select created_at, name, city, notes, show_on_map from submissions order by created_at desc;

-- Spots closest to being crowd verified
select spot_key,
       count(*) filter (where still_there)     as yes,
       count(*) filter (where not still_there) as no
from votes group by spot_key order by yes desc;

-- Which cities send the most spots
select city, count(*) from submissions group by city order by count(*) desc;
```

## Updates to run later

If you set up Supabase before these were added, run each one once in the SQL Editor
(new query, paste, Run):

- `supabase/02-undo-vote.sql`: lets people tap their "Still here?" answer again to undo it.
- `supabase/03-toggle-vote.sql`: tapping the same button twice (either "Yes, I saw it" or "No, it's gone") removes the vote, even if the browser forgot what it voted.

<p align="center">
  <a href="https://pneuma.twelvesixeight.com"><img src="docs/logo.png" alt="Pneuma" width="120"></a>
</p>

<h1 align="center">Pneuma</h1>

<p align="center">
  <b>Scripture on the screen before the pastor finishes saying it.</b><br>
  Pneuma listens to the sermon and puts up the verse, the next verse, and the Hebrew or Greek word behind it, on its own.
</p>

<p align="center">
  <a href="https://pneuma.twelvesixeight.com"><b>Website</b></a> ·
  <a href="https://pneuma.twelvesixeight.com/app/"><b>Open the app</b></a> ·
  <a href="https://pneuma.twelvesixeight.com/blog/"><b>Blog</b></a> ·
  <a href="#run-it-yourself"><b>Run it yourself</b></a>
</p>

<p align="center">
  <img src="docs/console.png" alt="The Pneuma console: the live transcript, detected verses and Greek words, and the projector showing Romans 8:28 with the Greek word agapaō" width="100%">
</p>

## What it does

- **Hears the reference.** “Romans chapter eight, verse twenty-eight”, “verse 18”, “the next verse”: plain rules catch spoken references the moment they’re said, with no AI involved.
- **Catches quotes and paraphrases.** “I can do all things through Christ” puts up Philippians 4:13 even though nobody named it.
- **Shows Hebrew and Greek in the verse.** “That word *love*, in the Greek it’s *agapaō*” highlights the word on screen with the original underneath.
- **Leaves the media team in charge.** Anything it isn’t sure of waits in the **Detected** list with the reason it waited. Turn off **Auto** to approve every slide.
- **Runs the rest of the service.** Welcome, worship, prayer and offering slides, songs, your logo and colours, and a **Media** tab for pictures and videos: announcements, sermon illustrations and moving song backgrounds, with play, pause, loop and sound controls that every TV follows.
- **Has an online library.** Media → **Online library**: moving backgrounds made for Pneuma, shelves by topic, and a search of free videos and pictures. Click one and it’s on the TVs; a copy is saved to your Media so it plays without internet. The same library opens from **Background** in the slide, song and verse editors.
- **Lets you design the verse slide.** **Verse design** (above the projector, or Customize → Look): twelve templates, then where the reference, the version and the verse numbers go, the font, the colours, the background and what’s behind the words. Changes to the template in use show on the TVs as you make them.
- **Brings your old program's library across.** Songs from EasyWorship (6/7), ProPresenter (5, 6 and 7, bundles included), OpenLP, OpenSong, FreeShow, CCLI SongSelect, ChordPro and plain text, and the pictures and videos that came with them. Drop in the files or folders; everything is read in the browser and you pick what to bring in.
- **Needs nothing but a browser.** The projector is a browser window: drag it onto the screen, or open the projector link on any TV or laptop.

Read more on the blog: [How Pneuma hears a verse](https://pneuma.twelvesixeight.com/blog/how-pneuma-hears-a-verse/) · [Isaiah 61 or Isaiah 51?](https://pneuma.twelvesixeight.com/blog/isaiah-61-or-51/) · [Hebrew and Greek, right in the verse](https://pneuma.twelvesixeight.com/blog/hebrew-and-greek-in-the-verse/)

## How it decides

1. **Spoken references** (“John 3:16”, “chapter 5 verse 3”) are matched by rules, instantly.
2. **Everything else:** a local KJV search finds about ten verses close to what was just said, and the Strong’s lexicon finds candidate words. An AI model reads the last couple of sentences with those hints, works out misheard words (“brain drill” → “brethren”) and names the verse or word with how sure it is.
3. **The confidence decides:** 60% or more goes on screen by itself (45% inside the chapter being preached), 40% or more waits in **Detected**, anything less is ignored. A card that waited says why: *needs 60%*, *he’s reading the verse on screen*, *said before the verse now up*.
4. **Sound-alike chapters** are corrected: “Isaiah fifty-one” in a sermon on Isaiah 61 stays in 61, unless he says it twice or says “turn to”.

Every change to the screen is marked in the transcript: *ON SCREEN Romans 8:28 · he said “romans chapter 8 verse 28”*.

## Run it yourself

1. Install Python 3 (it’s already on most Linux and Mac machines).
2. Copy `.dev.vars.example` to `.env` and add at least one listener key (see [Listening](#listening)). Add `OPENROUTER_API_KEY` for quotes, paraphrases and word studies.
3. Double-click `start.bat` on Windows, or run `./start.sh` on Linux/Mac.
4. Open **http://localhost:8765** in a recent Chrome, Edge or Safari.
5. Click **Show on TVs** (or open `/app/display.html`), drag that window onto the projector screen and double-click it for full screen.
6. Click **Start listening** and allow the microphone. For the best results, feed the computer the pastor’s mic from the sound desk.

### On an iPad (same Wi-Fi)

The laptop runs the server and keeps the keys; the iPad does the listening, the console and the projector output.

1. On the laptop run `./start-wifi.sh`. The terminal shows the address (for example `https://192.168.0.18:8765`) and a **PIN**.
2. **Once per iPad:** open `http://<laptop IP>:8766` in Safari and follow the steps to install and trust the laptop’s certificate (Settings → Profile Downloaded → Install, then Settings → General → About → Certificate Trust Settings). The iPad only allows the microphone over a secure connection.
3. Open `https://<laptop IP>:8765` in Safari, type the PIN, then tap **Start listening**.
4. **Projector:** any browser on the Wi-Fi can be the screen at `https://<laptop IP>:8765/display.html` (PIN once). With an HDMI adapter or AirPlay the iPad mirrors its screen; with Stage Manager on an external display (M1 iPads and newer) you can drag the projector tab onto the TV.

Keep Safari in front and set Auto-Lock to **Never** during the service: iPadOS stops the microphone when Safari goes to the background. Every device except the laptop needs the PIN (`PNEUMA_PIN` in `.env`).

### Hosted version (Cloudflare)

The public copy is at **https://pneuma.twelvesixeight.com**: a Cloudflare Worker (`src/worker.js`) serving `public/`, with the projector relay on a Durable Object. The landing page is at `/`, the console at `/app/` and the blog at `/blog/`.

```bash
npm run deploy
```

- Local dev: `npm run dev` (reads `.dev.vars`; leave `PNEUMA_PIN` empty to skip the PIN).
- Secrets, set once with `npx wrangler secret put NAME`: `OPENROUTER_API_KEY`, `DEEPGRAM_API_KEY`, `ASSEMBLYAI_API_KEY`, `YOUVERSION_API_KEY`, optional `NLT_API_KEY` and `PEXELS_API_KEY`, and `PNEUMA_PIN`.
- **Accounts:** with `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` set, churches sign in, every API call that spends credit needs a signed-in person, and each church’s slides go only to its own projector link. Without them, the shared `PNEUMA_PIN` protects the console and API (the landing page and blog stay public).
- **Media:** pictures go to the Supabase `media` bucket; videos go to the R2 bucket `pneuma-media` (create it once with `npx wrangler r2 bucket create pneuma-media`), through `/api/media/*`, and play from `/m/<church>/<file>`. Each church can keep up to 20 GB of video. On the laptop server everything is in `library/media/`.
- **Online library:** with `PEXELS_API_KEY` set, searches go to Pexels through `/api/stock/search` (`src/stock.js`); without it, each console searches Wikimedia Commons itself (CC0 and public domain only). The topic shelves are `public/data/stock.json`; the moving backgrounds are `public/loops/`, made by `python3 tools/build_loops.py`.
- **Plans and live hours:** with accounts on, live listening is metered by the server (`src/billing.js`, `supabase/migrations/20261203000000_billing.sql`): the console holds a lease while it listens, speech tokens and AI calls need a live lease, and a church out of hours falls back to the free browser listener. Rooms are how many consoles can listen at once (Ministry: 4); screens are unlimited. Payments use Polar (cards in US dollars, from any country; Polar is the merchant of record, so it handles tax, receipts and renewals): set `SUPABASE_SECRET_KEY`, `POLAR_ACCESS_TOKEN` (an organization access token) and `POLAR_WEBHOOK_SECRET` as secrets, and point a Polar webhook (order and subscription events) at `/api/polar/webhook`. Reminder emails go through Resend: verify the domain there and set `RESEND_API_KEY`.

## Listening

Pick the listener in the console’s quick settings. Keys stay on the server; the browser only gets a short-lived token.

| Listener | Key | Notes |
| --- | --- | --- |
| **Pneuma** (default) | none | Runs in the browser on this computer (`js/listenworker.js`): free, a word shows about 0.7 s after it’s said, no audio leaves, and it keeps going without internet. 36 MB, downloaded once and then kept by the browser. The verse’s Greek and Hebrew words are recognised by their sound (`js/originals.js`), a word misheard in a verse he is reading is put right from the verse (`js/reading.js`), the number of a reference is listened to twice, the second time as a verse of that book and nothing else (`js/numbers.js`: “Ephesians 42” → 4:32, “Acts verse 43” → 10:43; one that could be two verses waits for his next words), references are written as chapter and verse and put right when a number or book was misheard (`js/refs.js`: “Acts 743” → 7:43; “2 Thessalonians 23” → 2:13 once he reads it), and the engine itself listens for that verse’s words (known from its opening words, `js/opening.js`). Hears fewer words right than AssemblyAI (see `js/listener.js`). Engine and licences: `public/vendor/listener`, built by `tools/listener/build.sh`. |
| **AssemblyAI 3.7 Realtime** | `ASSEMBLYAI_API_KEY` | Streams live, a word shows about a second after it’s said. |
| **Deepgram live** | `DEEPGRAM_API_KEY` | Streams live, about 26¢ an hour. |

## AI (quotes, paraphrases, word studies)

Verses are decided **on this computer** by default: free, no key. Every few words, what he said is turned into a meaning vector and compared with every idea in the Bible (`js/meaningworker.js`): each verse's own words, its plain meaning and each way preachers say it have a vector of their own, and the verse whose idea is nearest goes up, waits in **Detected**, or nothing does (`js/ai.js` `nearestVerse`). Detection never matches words; only the search box does. The vectors are built by `tools/meaning/build_ideas.py`. Greek and Hebrew word meanings still ask Gemini, only while he is explaining a word.

For those, and for the other engines, put `OPENROUTER_API_KEY` in `.env`. The others in quick settings: **Jev 1.14** (fast and cheap; it picks from the verses nearest in meaning), **Gemini 3.5 Flash Lite** (better with badly misheard words), **Jev + Gemini** (both, fastest), or **Off** to use the rules only.

## Word studies in the verse

When the pastor explains a word from the verse on screen (“that *and* is the Greek *kai*”), the verse stays up with the word highlighted and the original word underneath. When he gives its meaning (“here it means *even*”), the new word slides into its place and the KJV word stays above it, small and crossed out. Press **W** to switch to the full word card.

It understands “the Greek word here is *agape*”, “in the Hebrew, *chesed*”, “that word *mercy* in the Hebrew” and “Strong’s 1411”.

## Bible versions

Pick the version in the top bar. Detection always works from the KJV underneath; the version only changes what the projector shows.

- **Built in, offline (public domain):** KJV, BSB (Berean Standard Bible), WEB (World English Bible). Rebuild with `python3 tools/build_versions.py bsb.txt engwebp_vpl.txt`.
- **YouVersion Platform:** add `YOUVERSION_API_KEY`. The list shows every Bible your app key may use (NIV, ESV, NLT… once their publishers approve your app). Verses are fetched as they’re shown and kept in memory only.
- **NLT:** from Tyndale’s NLT API. Works without a key (500 requests a day per computer); add `NLT_API_KEY` for more. Non-commercial use.
- Before charging for a hosted copy, confirm the terms with YouVersion and each publisher. Word studies use the KJV, the text tagged with Strong’s numbers.

## Service slides, songs and themes

- **Service** buttons put up Welcome, Praise, Worship, Prayer, Testimony and Offering (with your mobile-money number) slides; **Logo** shows the church logo. Edit them under **Customize** or **Edit slides**.
- **Songs:** click one, then use ← → or the part buttons. Import from FreeShow with `python3 tools/import_freeshow.py ~/Downloads/FreeShow/Shows`.
- While a song, the offering slide or the logo is up, detected verses wait in **Detected** instead of replacing it.
- **Classic, Church dark or Church light** (or **T**) switches the look on the TVs. The slide font is under **Customize → Look**.
- **View** (top bar) changes what the console shows: **Everything**, **Sermon**, **Worship** or **Zen** (only the verse and his words). Text sizes, the light theme and the rest are under **Settings → View**.

## Keys and search

← / → step through verses · **B** blank the screen · **T** theme · **W** word view · **Z** Zen, **Esc** to leave it · **/** or **Ctrl+K** search

One search box finds everything; ↑ ↓ pick a result, Enter puts it on screen, Tab switches between All / Verses / Hebrew & Greek / Songs.

- **References:** `jn 3 16`, `1cor 13:4-7`, `first john 4`, `revalation 22` (typos are fine); `ps 23` lists the chapter
- **Bible text:** `love one another`, `"faith without works"` (exact phrase), `-word` leaves a word out
- **Inside a book:** `grace in:romans`, `romans faith`, `in:nt`, `in:ot`, `in:gospels`, `in:paul`
- **This chapter:** `:18` or `v18`
- **Hebrew & Greek:** `G26`, `H2617`, `agape`, `chesed`, `shalom`, or an English word like `mercy`
- **Songs & slides:** titles, lyrics and the service slides

## The website and blog

- `public/landing.html` is the landing page. Its live demo is `public/demo.html`: the real console stylesheet and markup with the real projector page (`display.html?demo`) inside, played by a short script. It never talks to a real console, projector or the API.
- **Blog posts** are HTML fragments in `blog/posts/<slug>.html`, each starting with a small header:

  ```html
  <!--
  title: How Pneuma hears a verse
  date: 2026-12-03
  dek: One line under the title.
  description: For search results and link previews.
  kicker: How it works
  -->
  <p>The post…</p>
  ```

  Then build the pages, RSS feed, sitemap and link-preview images (needs Chrome or Chromium for the images):

  ```bash
  python3 tools/build_blog.py
  ```

  Preview images come from `tools/og/card.html` and land in `public/og/`.
- **Legal pages** (Privacy Policy, Terms of Service, Credits) are written in `legal/privacy.html`, `legal/terms.html` and `legal/credits.html`, with a `title / updated / description` header. The same build turns them into `/privacy/`, `/terms/` and `/credits/`, with a contents list made from each `<h2 id="…">`. Change the `updated:` date when you change what a page says.

## Sermon summary and QR code

- At the end of the sermon press **Summarise** (above the transcript). The AI reads everything Pneuma heard and writes a title, a short summary and 3–5 key points, each with the scriptures behind it. It may only use verses that went on screen or that the preacher clearly named; any other reference is dropped by the server.
- Edit anything, then **Show summary on screen** (the key points slide) or **Show QR code**. The QR code opens a page for the congregation (`/s/<id>`) to read the summary, key points and verses (KJV), with the transcript if you tick it, and download it all as a PDF or a text file.
- Past services can be summarised from **Sessions**. The summary is kept with its session, along with the key that lets the church change its published page later (nobody else can).
- Hosted version only (the AI spends live hours like listening does; pages are kept by the Worker in the `SermonStore` Durable Object, `src/sermon.js`).

## Project layout

```
public/            the app, served as-is
  index.html       the console (/app/)            landing.html  the website (/)
  display.html     the projector                  demo.html     the landing page's live demo
  js/  css/  data/ console code, styles, Bible, Strong's and lexicon data
  blog/  og/       built blog pages and link-preview images
src/worker.js      Cloudflare Worker: API, PIN/accounts, projector relay
src/sermon.js      sermon summaries (AI) and the congregation's sermon pages (/s/<id>, PDF, text)
server.py          the same API for running on a laptop
blog/posts/        blog post sources
tools/             data builders, FreeShow import, blog builder
supabase/          accounts schema and email templates
```

## Credits

- Bible text: KJV, BSB and WEB, all public domain.
- Hebrew and Greek: Strong’s (1890, public domain); the KJV with Strong’s numbers per word from eBible.org / CrossWire (`public/data/tags.json`, rebuilt with `python3 tools/build_tags.py`).
- Short numbered meanings from STEPBible.org’s brief lexicons (abridged Brown-Driver-Briggs for Hebrew, Abbott-Smith for Greek), CC BY 4.0, credited on the projector. Rebuild with `python3 tools/build_lexicon.py TBESH.txt TBESG.txt`.
- Icons from the Hugeicons free set (MIT). Noise suppression by RNNoise.
- NIV, ESV and NKJV are copyrighted and need a licence before you can project them.

## Licence

Pneuma's code is under the [MIT License](LICENSE). Bible texts, lexicons and fonts keep their own licences: see [Credits](https://pneuma.twelvesixeight.com/credits/).

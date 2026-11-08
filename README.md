# Pneuma

Free scripture projection that listens to the sermon and puts up verses and Hebrew/Greek word studies on its own.

## Run it
1. Install Python 3 (it's already on most Linux and Mac machines).
2. Double-click `start.bat` on Windows, or run `./start.sh` on Linux/Mac.
3. Open **http://localhost:8765** in **Google Chrome or Microsoft Edge**. These two browsers have free speech recognition built in.
4. Click **Open projector window**. Drag that window onto the projector screen, then double-click it to go full screen.
5. Click **Start listening** and allow the microphone. Pick your accent from the dropdown (for example English (Nigeria) or English (Ghana)).

## Run it on an iPad (same Wi-Fi)
The laptop runs the server (it keeps the keys); the iPad does the listening, the console and the projector output.
1. On the laptop run `./start-wifi.sh`. The terminal shows the address (for example `https://192.168.0.18:8765`) and a **PIN**.
2. **Once per iPad:** open `http://<laptop IP>:8766` in Safari and follow the steps there: download the certificate,
   install it (Settings → Profile Downloaded → Install), then turn it on in Settings → General → About →
   Certificate Trust Settings. The iPad only allows the microphone over a secure connection; this certificate
   belongs only to your laptop.
3. Open `https://<laptop IP>:8765` in Safari, type the PIN, then tap **Start listening** and allow the microphone.
4. **Projector:** any browser on the Wi-Fi can be the projector screen: open `https://<laptop IP>:8765/display.html`
   there (enter the PIN once). On the iPad itself: with an HDMI adapter or AirPlay the iPad mirrors its whole screen,
   unless it supports Stage Manager on an external display (M1 iPads and newer), where you can drag the projector
   tab onto the TV and keep the console on the iPad.
- Keep Safari open in front and set Settings → Display & Brightness → Auto-Lock to **Never** during the service;
  iPadOS stops the microphone when Safari goes to the background or the screen locks.
- Nobody else on the church Wi-Fi can use your keys: every device except the laptop needs the PIN
  (`PNEUMA_PIN` in `.env`; change it there and restart to lock out old devices).

## Hosted version (Cloudflare)
The public copy lives at **https://pneuma.twelvesixeight.com**. It is a Cloudflare Worker (`src/worker.js`) serving the
static app in `public/`; the API mirrors `server.py`, and the projector relay runs on a Durable Object.
- Deploy: `npm run deploy` (or `npx wrangler deploy`).
- Local dev: `npm run dev` — reads `.dev.vars`. Leave `PNEUMA_PIN` empty there to skip the PIN gate.
- Secrets (set once with `npx wrangler secret put NAME`): `OPENROUTER_API_KEY`, `DEEPGRAM_API_KEY`,
  `ASSEMBLYAI_API_KEY`, `YOUVERSION_API_KEY`, optional `NLT_API_KEY`, and `PNEUMA_PIN`.
- When `PNEUMA_PIN` is set, the whole site asks for the PIN once per device (30-day cookie) so a public URL
  can never spend your API credit.

## What it picks up
- **References:** "John 3:16", "John three sixteen", "Romans chapter eight verse twenty-eight", "First Corinthians 13 4 through 7", "Psalm one hundred and nineteen verse one hundred and five"
- **Context:** "verse 18", "chapter 5 verse 3", "the next verse"
- **Word studies:** "the Greek word here is *agape*", "in the Hebrew, *chesed*", "the Greek word for *love*", "that word *mercy* in the Hebrew", "Strong's 1411"

Confident matches go to the screen right away. Everything else appears in the **Detected** list for the operator to click. Turn off **Auto-project** if you want an operator to approve every slide.

## Listening (speech to text)
Choose the listener from the dropdown:
- **Deepgram live** (needs `DEEPGRAM_API_KEY` in `.env`). It streams live, so words appear as they're spoken. The key stays on this computer: the browser only gets a 30-second token.
- **AssemblyAI live** (needs `ASSEMBLYAI_API_KEY` in `.env`, about 30¢ per hour). Also streams live (Universal-Streaming), using Universal-3.6-Pro. The key stays on this computer: the browser only gets a 60-second token.
- **Whisper turbo on Groq** (default when no live key is set). The audio is cut at natural pauses every 1–3 seconds and sent through OpenRouter. It copes with keyboard or instrumental music behind the preacher far better than Chrome.
- **Chrome only** (free). Works well in a quiet room, but struggles with background music.

With Whisper, Chrome still runs alongside and catches references said out loud ("John 3:16") instantly.
For the best results, feed the app the pastor's mic from the sound desk rather than a laptop mic in the room.

## AI mode (quotes, paraphrases, word studies)
Put your OpenRouter key in `.env` (`OPENROUTER_API_KEY=sk-or-...`) and start the app with `start.sh` / `start.bat`.
The local server (`server.py`) keeps the key on this computer and only accepts connections from this machine.

How it works:
1. The rules catch references the pastor says out loud ("John 3:16") instantly, without any AI.
2. For everything else, a local KJV search finds about 10 verses that match what was just said, and the Strong's lexicon finds candidate words.
3. **Gemini 3.5 Flash Lite** reads what was said, works out misheard words ("brain drill" → "brethren") and names the verse or Hebrew/Greek word, with how sure it is. It takes about 1–2 s per check, roughly $0.30–0.50 per hour of preaching. The search results are passed to it as hints.
4. At 90% or more it goes on screen. Between 55% and 90% it is added to the Detected list for the operator. Below that it is ignored. Every AI find also appears in the transcript with what it thought was said.

You can switch to **Jev 1.14** (faster and cheaper, but it can only choose from the search results, so it struggles with misheard words) or Claude Haiku in the dropdown, or set it to "Off" to use the rules only.

## Word studies in the verse
When the pastor explains a Hebrew/Greek word from the verse on screen ("that *and* is the Greek *kai*"), the verse stays up with
that word highlighted and the original word shown underneath. When he gives its meaning here ("here it means *even*",
"better translated *also*"), the new word slides into its place and the KJV word stays above it, small and crossed out.
Press **W** (or the button under the preview) to switch between this view and the full word card.

## Bible versions
Pick the version from the dropdown in the top bar. Verse detection, follow-along and the AI always work from the KJV
underneath; the version only changes what the projector shows.
- **Stored on this computer (public domain, offline):** KJV, BSB (Berean Standard Bible), WEB (World English Bible).
  Rebuild with `python3 tools/build_versions.py bsb.txt engwebp_vpl.txt`.
- **YouVersion Platform:** put `YOUVERSION_API_KEY=...` in `.env`. The dropdown lists every Bible your app key may use
  (NIV, ESV, NLT… appear once their publishers approve your app in the YouVersion dashboard). Verses are fetched as
  they're shown and kept in memory only. Needs internet; if YouVersion can't be reached the KJV is shown.
- **NLT:** from Tyndale's NLT API (api.nlt.to). Works without a key (500 requests a day per computer, about one per verse
  shown). For more, register for a free key and add `NLT_API_KEY=...` to `.env`. Non-commercial use; for commercial use
  Tyndale asks you to describe it when you register.
- YouVersion's platform is free for non-commercial use. Before charging for a hosted version of Pneuma, confirm
  the terms with YouVersion and each publisher.
- Word studies (word highlighted in the verse) use the KJV, since that is the text tagged with Strong's numbers.

## Service slides, songs and themes
The **Service** buttons put up Welcome, Praise, Worship, Prayer, Testimony and Offering (with the MoMo number) slides,
and **Logo** shows the church logo. They come from `public/media/church.json`, so edit the wording there.
**Songs** lists the songs imported from FreeShow: click one, then use ← → (or the part buttons) to move through it.
While a song, the offering slide or the logo is up, detected verses wait in the Detected list instead of replacing it.
**🌙 Dark / ☀️ Light** (or T) switches the look of everything on the TVs.
The font on the TVs (Newsreader, Thasadith or Instrument Serif) is under **Settings → Slide font** in the console.
Re-import songs after editing them in FreeShow: `python3 tools/import_freeshow.py ~/Downloads/FreeShow/Shows`.
The `public/media/` folder (logo, backgrounds, songs, church details) stays on this computer and is not part of the code.

## Keys
← / → step through verses · **B** blank the screen · **/** or **Ctrl+K** jump to the search bar

## Search bar
One box at the top finds everything; ↑ ↓ pick a result, Enter puts it on screen, Tab switches between All / Verses / Hebrew & Greek / Songs.
- **References:** `jn 3 16`, `1cor 13:4-7`, `first john 4`, `revalation 22` (typos are fine), `ps 23` lists the whole chapter
- **Bible text:** `love one another`, `"faith without works"` (exact phrase), `-word` leaves a word out, misspellings are corrected
- **Inside a book:** `grace in:romans`, `romans faith`, or `in:nt`, `in:ot`, `in:gospels`, `in:paul`
- **This chapter:** `:18` or `v18` jumps to a verse in the chapter on screen
- **Hebrew & Greek:** `G26`, `H2617`, `agape`, `chesed`, `shalom`, or an English word like `mercy`
- **Songs & slides:** song titles and lyrics, and the service slides (Welcome, Offering…)

## Notes
- Chrome's speech recognition is free but needs an internet connection.
- The Bible text is the KJV and the lexicon is Strong's (1890). Both are public domain.
- Which Greek/Hebrew word stands behind each English word comes from the KJV with Strong's numbers (eBible.org / CrossWire, public domain): `public/data/tags.json`, rebuilt with `python3 tools/build_tags.py <eng-kjv2006_usfm folder>`.
- The numbered word meanings come from STEPBible.org's brief lexicons (abridged Brown-Driver-Briggs for Hebrew, Abbott-Smith for Greek), CC BY 4.0. The projector card credits them. To rebuild `public/data/lexicon.json`, download TBESH and TBESG from github.com/STEPBible/STEPBible-Data and run `python3 tools/build_lexicon.py TBESH.txt TBESG.txt`. NIV, ESV and NKJV are copyrighted and need a license before you can project them.

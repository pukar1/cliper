# ClipStudio with YouTube link

How it works (fast, even for multi-GB podcasts):
1. Paste a YouTube link -> the server fetches only the captions (a few seconds, no video).
2. Press "Find viral moments" -> the AI picks clips from the transcript.
3. Press "Download only the chosen clips" -> the server downloads just those short sections (each clip +2 s on both sides), joins them, and the editor loads that small file. Times and captions are remapped automatically.
Editing, preview and export then work exactly as before.

## Run on your computer
Install Node 18+, ffmpeg and yt-dlp, then:  node server.js   and open http://localhost:3000

## Host online (needs a server, not a static host)
Use Docker: Render, Railway, Fly.io, Google Cloud Run, or any VPS.  Build the Dockerfile in this folder.
Vercel, Netlify and GitHub Pages will NOT work (they cannot run yt-dlp).

## Settings (environment variables)
MAX_CLIPS    clips per download (default 20)
MAX_TOTAL_MIN total minutes of clips per download (default 40)
MAX_MINUTES  longest video for the old whole-video endpoint (default 120)
PER_HOUR     downloads per visitor per hour (default 10)
YT_COOKIES   path to a cookies.txt file, if YouTube shows "confirm you're not a bot" on your host

## Notes
- Keep yt-dlp updated (rebuild the image now and then); YouTube changes often.
- Many cloud IPs are blocked by YouTube. If downloads fail, use YT_COOKIES or a VPS.
- Use only videos you own or have permission to edit. Downloading others' videos can break YouTube's terms.

- Needs captions on the video (manual or YouTube auto-captions). Without captions, upload a file and paste a transcript.
- ffmpeg and ffprobe must be installed (the Dockerfile does this).

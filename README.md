# BODYSHOT

Run on this computer:

    python3 -m http.server 8000

Open http://localhost:8000. "Practice solo" lets you shoot yourself to check tracking.

Phones and friends need an **https** address (browsers block the camera otherwise).
These are static files, so any static host works (Netlify, Cloudflare Pages, GitHub Pages).

Pairing uses the free public PeerJS server. Some mobile or office networks block direct
video; a TURN server would be needed for those.

`e2e.mjs` is a two-browser test (needs Playwright and a fake camera file).

## Android app

Download `bodyshot.apk` from the repo's Releases page. It shows the live site full screen,
so game updates arrive without reinstalling. Rebuild with `android/build.sh`.

## Laser Tag with friends (server version)

    npm install
    npm test
    npm start          # http://localhost:8000

Up to 8 players in two teams, joined by a 6-digit code. No markers or selfies: before the match
each phone scans its opponents, and remembers the colours of their clothes (kept on that phone).
Players in similar colours can be confused; "Not playing" teaches it to ignore bystanders.
The server owns health, ammo, teams and match status. It cannot see the cameras, so a modified
phone could still cheat.

To host: deploy this repo as a Node web service (see `render.yaml`). If the pages stay on
GitHub Pages, put the server's `wss://` address in `config.js`.

`e2e-tag.mjs <person.jpg>` plays a two-browser match against a running server.

# BODYSHOT

Run on this computer:

    python3 -m http.server 8000

Open http://localhost:8000. "Practice solo" lets you shoot yourself to check tracking.

Phones and friends need an **https** address (browsers block the camera otherwise).
These are static files, so any static host works (Netlify, Cloudflare Pages, GitHub Pages).

In **Laser Tag**, both players take a selfie first so each phone matches your rival's face on-device and ignores bystanders nearby. Only a small face descriptor and thumbnail are exchanged peer-to-peer between the two browsers.

Pairing uses the free public PeerJS server. Some mobile or office networks block direct
video; a TURN server would be needed for those.

`e2e.mjs` is a two-browser test (needs Playwright and a fake camera file).

## Android app

Download `bodyshot.apk` from the repo's Releases page. It shows the live site full screen,
so game updates arrive without reinstalling. Rebuild with `android/build.sh`.

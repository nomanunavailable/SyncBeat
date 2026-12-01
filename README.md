# SyncBeat

Synced YouTube / YouTube Music listening rooms. Static files only, so it runs on GitHub Pages.

## 1. Firebase
1. Create a project at https://console.firebase.google.com.
2. Build > Realtime Database > Create database (any region, locked mode).
3. Project settings > Your apps > add a Web app, then copy its config into `config.js`. Make sure `databaseURL` is set.
4. Realtime Database > Rules, paste this and publish:

```json
{
  "rules": {
    ".read": false,
    ".write": false,
    "rooms": {
      "$room": { ".read": true, ".write": true }
    }
  }
}
```
Rooms can only be read by their exact code, so nobody can list or scrape all rooms. Anyone who knows a code can read and write that room.

## 2. YouTube API key (optional)
Pasted YouTube / YT Music links work with no key. For search, create a YouTube Data API v3 key in Google Cloud Console, then under Application restrictions choose HTTP referrers and add `https://YOURUSERNAME.github.io/*`. Visitors can also enter their own key under API setup (stored in their browser). Set `defaultYouTubeKey` in `config.js` only if you accept the shared quota.

## 3. Deploy
1. Create a public repo (for example `syncbeat`).
2. Upload `index.html`, `style.css`, `config.js`, `app.js`, `README.md`.
3. Settings > Pages > Deploy from a branch > `main` / root > Save.
4. Open `https://YOURUSERNAME.github.io/syncbeat/` in about a minute.

# SyncBeat

Synced YouTube / YouTube Music listening rooms with host-only playback control. Static files only, so it runs on GitHub Pages.

## 1. Firebase
1. Create a project and a Realtime Database (locked mode). Copy the web app config into `config.js`.
2. **Authentication > Get started > Sign-in method > Anonymous > Enable.** The app signs everyone in anonymously so the host can be verified.
3. Realtime Database > Rules, paste this and publish:

```json
{
  "rules": {
    ".read": false,
    ".write": false,
    "rooms": {
      "$room": {
        ".read": true,
        "host": { ".write": "auth != null && (!data.exists() || root.child('rooms/'+$room+'/hostId').val() === auth.uid)" },
        "hostId": { ".write": "auth != null && (!data.exists() || data.val() === auth.uid)" },
        "createdAt": { ".write": "auth != null && !data.exists()" },
        "playback": { ".write": "auth != null && root.child('rooms/'+$room+'/hostId').val() === auth.uid" },
        "queue": { "$k": { ".write": "auth != null && (!data.exists() || root.child('rooms/'+$room+'/hostId').val() === auth.uid)" } },
        "members": { "$u": { ".write": "auth != null && $u === auth.uid" } },
        "messages": { "$k": { ".write": "auth != null && !data.exists()" } }
      }
    }
  }
}
```
Only the host can change playback, remove queue items or hand over the host role. Anyone in the room can add songs and chat. Rooms are readable only by exact code.

## 2. YouTube API key (optional)
Pasted links work without a key. For search, create a YouTube Data API v3 key, restrict it to `https://YOURUSERNAME.github.io/*` and to YouTube Data API v3, and set `defaultYouTubeKey` in `config.js`.

## 3. Deploy
Upload the files to a public repo, then Settings > Pages > Deploy from a branch > `main` / root.

## Notes
- Ads come from YouTube and cannot be removed. While an ad plays on a device, sync pauses there and resumes after it; the Resync button forces a re-sync.
- The player stays visible at 220x220 because YouTube requires it.

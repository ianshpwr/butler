# Voice Journal — Chrome extension

A launcher, nothing more. Clicking the toolbar icon opens the dashboard's
`/talk` page in a small popup window. All voice logic — mic capture, the
WebSocket to `agent-server`, Gemini — lives in the web app; this extension
contains none of it, and never will.

## Install (unpacked)

1. `chrome://extensions` → enable **Developer mode**
2. **Load unpacked** → select this directory
3. Click the toolbar icon, or press <kbd>⌘⇧Y</kbd> / <kbd>Ctrl+Shift+Y</kbd>

## Point it at your dashboard

Defaults to `http://localhost:3000/talk`. Change it in the extension's
**Options** page (right-click the icon → Options). Rebind the shortcut at
`chrome://extensions/shortcuts`.

## Design notes

**Popup window, not the side panel.** `chrome.windows.create({type:"popup"})`
is used deliberately: `getUserMedia`'s permission flow is unreliable inside
Chrome side panels. In a popup window it behaves exactly as in a normal tab —
verified: the prompt appears, permission state moves `prompt → granted`, and
audio flows.

**The keyboard shortcut only fires while Chrome is focused.** `chrome.commands`
cannot register an OS-wide hotkey; if you're in another app, it won't fire.
That's a real limitation versus a native app, accepted for this build.

**Nothing persists.** The service worker only listens for the icon click and
the command, then opens a window. The one piece of state — the id of an
already-open session window, so a second click focuses it instead of stacking
duplicates — lives in `chrome.storage.session` and dies with the browser.

**You must be signed in.** `/talk` is behind the dashboard's auth. If you
aren't signed in, the popup shows the login page and returns you to `/talk`
afterwards via `callbackUrl`.

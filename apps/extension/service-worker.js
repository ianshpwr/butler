/**
 * Thin launcher. Its only job is opening the dashboard's /talk page in a
 * popup window, fast.
 *
 * Deliberately contains no voice logic, no WebSocket, and no Gemini calls —
 * all of that lives in the web app and agent-server. Nothing here needs to
 * survive the service worker being torn down.
 *
 * A popup window (rather than the side panel) is used on purpose: getUserMedia's
 * permission flow does not work reliably inside Chrome side panels.
 */

const DEFAULT_TALK_URL = "http://localhost:3000/talk";
const POPUP_WIDTH = 460;
const POPUP_HEIGHT = 720;

async function getTalkUrl() {
  const { talkUrl } = await chrome.storage.sync.get("talkUrl");
  return talkUrl || DEFAULT_TALK_URL;
}

/** Reuse an already-open session window instead of stacking duplicates. */
async function focusExistingWindow() {
  let stored;
  try {
    ({ talkWindowId: stored } = await chrome.storage.session.get("talkWindowId"));
  } catch {
    return false;
  }
  if (typeof stored !== "number") return false;
  try {
    await chrome.windows.get(stored);
    await chrome.windows.update(stored, { focused: true, drawAttention: true });
    return true;
  } catch {
    // Window was closed since we recorded it.
    await chrome.storage.session.remove("talkWindowId");
    return false;
  }
}

/** Center the popup over whichever window the user is currently using. */
async function popupPosition() {
  try {
    const current = await chrome.windows.getLastFocused();
    if (current && typeof current.left === "number" && current.width) {
      return {
        left: Math.max(0, Math.round(current.left + (current.width - POPUP_WIDTH) / 2)),
        top: Math.max(0, Math.round((current.top ?? 0) + Math.max(0, (current.height ?? POPUP_HEIGHT) - POPUP_HEIGHT) / 2)),
      };
    }
  } catch {
    /* fall through to Chrome's default placement */
  }
  return {};
}

async function openTalk() {
  if (await focusExistingWindow()) return;

  const url = await getTalkUrl();
  const win = await chrome.windows.create({
    url,
    type: "popup",
    width: POPUP_WIDTH,
    height: POPUP_HEIGHT,
    focused: true,
    ...(await popupPosition()),
  });

  if (win?.id != null) {
    try {
      await chrome.storage.session.set({ talkWindowId: win.id });
    } catch {
      /* reuse is a nicety, not a requirement */
    }
  }
}

chrome.action.onClicked.addListener(() => {
  void openTalk();
});

chrome.commands.onCommand.addListener((command) => {
  if (command === "open-talk") void openTalk();
});

chrome.windows.onRemoved.addListener((windowId) => {
  chrome.storage.session.get("talkWindowId").then(({ talkWindowId }) => {
    if (talkWindowId === windowId) void chrome.storage.session.remove("talkWindowId");
  }).catch(() => {});
});

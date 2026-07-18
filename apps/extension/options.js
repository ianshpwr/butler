const DEFAULT_TALK_URL = "http://localhost:3000/talk";

const input = document.getElementById("url");
const saved = document.getElementById("saved");

chrome.storage.sync.get("talkUrl").then(({ talkUrl }) => {
  input.value = talkUrl || DEFAULT_TALK_URL;
});

document.getElementById("save").addEventListener("click", async () => {
  const value = input.value.trim() || DEFAULT_TALK_URL;
  await chrome.storage.sync.set({ talkUrl: value });
  saved.textContent = "Saved.";
  setTimeout(() => (saved.textContent = ""), 2000);
});

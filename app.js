"use strict";

const fileInput = document.querySelector("#audio-file");
const urlInput = document.querySelector("#audio-url");
const timeInput = document.querySelector("#play-at");
const scheduleButton = document.querySelector("#schedule-button");
const playNowButton = document.querySelector("#play-now-button");
const cancelButton = document.querySelector("#cancel-button");
const statusMessage = document.querySelector("#status");
const audioPlayer = document.querySelector("#audio-player");

let timerId = null;
let localAudioUrl = null;

function setStatus(message, isError = false) {
  statusMessage.textContent = message;
  statusMessage.classList.toggle("error", isError);
}

function setMinimumTime() {
  const now = new Date();
  now.setSeconds(now.getSeconds() + 1, 0);
  const localValue = new Date(now.getTime() - now.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 19);
  timeInput.min = localValue;
}

function getAudioSource() {
  const file = fileInput.files[0];
  const url = urlInput.value.trim();

  if (file && url) {
    throw new Error("Choose either a local MP3 or a direct audio URL, not both.");
  }
  if (!file && !url) {
    throw new Error("Choose an MP3 file or enter a direct audio URL.");
  }

  if (file) {
    if (!/\.mp3$/i.test(file.name)
      || (file.type && file.type !== "audio/mpeg" && file.type !== "audio/mp3")) {
      throw new Error("The selected file is not an MP3 audio file.");
    }
    return URL.createObjectURL(file);
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(url);
  } catch {
    throw new Error("Enter a valid direct audio URL.");
  }

  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
    throw new Error("The audio URL must use HTTP or HTTPS.");
  }
  return parsedUrl.href;
}

function stopTimer() {
  if (timerId !== null) {
    window.clearInterval(timerId);
    timerId = null;
  }
}

async function playAudio() {
  playNowButton.hidden = true;
  try {
    await audioPlayer.play();
    setStatus("Audio is playing.");
  } catch (error) {
    playNowButton.hidden = false;
    if (error.name === "NotAllowedError") {
      setStatus("The browser blocked playback. Press Play now to allow it.", true);
    } else {
      setStatus(`Could not play audio: ${error.message}`, true);
    }
  }
}

function schedulePlayback() {
  setStatus("");
  stopTimer();
  playNowButton.hidden = true;

  const playAt = new Date(timeInput.value);
  if (!timeInput.value || Number.isNaN(playAt.getTime())) {
    setStatus("Choose a valid playback date and time.", true);
    return;
  }
  if (playAt.getTime() <= Date.now()) {
    setStatus("Choose a future time.", true);
    return;
  }

  let audioSource;
  try {
    audioSource = getAudioSource();
  } catch (error) {
    setStatus(error.message, true);
    return;
  }

  if (localAudioUrl) {
    URL.revokeObjectURL(localAudioUrl);
    localAudioUrl = null;
  }
  if (fileInput.files[0]) {
    localAudioUrl = audioSource;
  }

  audioPlayer.pause();
  audioPlayer.src = audioSource;
  audioPlayer.load();
  cancelButton.hidden = false;

  const checkTime = () => {
    const remaining = playAt.getTime() - Date.now();
    if (remaining <= 0) {
      stopTimer();
      setStatus("Scheduled time reached. Starting audio...");
      void playAudio();
      return;
    }

    const seconds = Math.ceil(remaining / 1000);
    const roundedSeconds = Math.ceil(seconds / 10) * 10;
    const minutes = Math.floor(roundedSeconds / 60);
    const hours = Math.floor(minutes / 60);
    const days = Math.floor(hours / 24);
    const summary = days > 0
      ? `${days}d ${hours % 24}h`
      : hours > 0
        ? `${hours}h ${minutes % 60}m`
        : minutes > 0
          ? `${minutes}m ${roundedSeconds % 60}s`
          : `${roundedSeconds}s`;
    setStatus(`Scheduled for ${playAt.toLocaleString()} — ${summary} remaining.`);
  };

  timerId = window.setInterval(checkTime, 1000);
  checkTime();
  cancelButton.hidden = false;
}

function cancelPlayback() {
  stopTimer();
  audioPlayer.pause();
  audioPlayer.currentTime = 0;
  playNowButton.hidden = true;
  cancelButton.hidden = true;
  setStatus("Schedule canceled and playback stopped.");
}

fileInput.addEventListener("change", () => {
  if (fileInput.files.length) {
    urlInput.value = "";
  }
});

urlInput.addEventListener("input", () => {
  if (urlInput.value.trim()) {
    fileInput.value = "";
  }
});

scheduleButton.addEventListener("click", schedulePlayback);
playNowButton.addEventListener("click", () => void playAudio());
cancelButton.addEventListener("click", cancelPlayback);

audioPlayer.addEventListener("error", () => {
  playNowButton.hidden = true;
  setStatus("The audio could not be loaded. Check the file or direct audio URL.", true);
});

setMinimumTime();

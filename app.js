"use strict";

const queueList = document.querySelector("#queue-list");
const queueTemplate = document.querySelector("#queue-template");
const trackTemplate = document.querySelector("#track-template");
const addQueueButton = document.querySelector("#add-queue-button");
const scheduleButton = document.querySelector("#schedule-button");
const playNowButton = document.querySelector("#play-now-button");
const cancelButton = document.querySelector("#cancel-button");
const statusMessage = document.querySelector("#status");
const audioPlayer = document.querySelector("#audio-player");

const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
let nextQueueNumber = 1;
let nextTrackNumber = 1;
let timerId = null;
let schedules = [];
let activePlayback = null;

function setStatus(message, isError = false) {
  statusMessage.textContent = message;
  statusMessage.classList.toggle("error", isError);
}

function stopTimer() {
  if (timerId !== null) {
    window.clearInterval(timerId);
    timerId = null;
  }
}

function updateCancelButton() {
  cancelButton.hidden = schedules.length === 0 && !activePlayback;
}

function invalidateSchedules() {
  if (schedules.length === 0) {
    return;
  }

  stopTimer();
  schedules = [];
  for (const card of queueList.querySelectorAll(".queue-card")) {
    card.querySelector(".queue-status").textContent = "Not scheduled.";
  }
  updateCancelButton();
  setStatus("Queue settings changed. Schedule all queues again to apply them.");
}

function syncTrackLabels(card) {
  const rows = card.querySelectorAll(".track-row");
  rows.forEach((row, index) => {
    row.querySelector(".track-order").textContent = `Song ${index + 1}`;
    row.querySelector(".file-label").textContent = `MP3 file for song ${index + 1}`;
    row.querySelector(".url-label").textContent = `Direct audio URL for song ${index + 1}`;
    row.querySelector(".title-label").textContent = `Song ${index + 1} name (optional)`;
    row.querySelector(".move-track-up").disabled = index === 0;
    row.querySelector(".move-track-down").disabled = index === rows.length - 1;
  });
}

function addTrack(card) {
  card.querySelector(".tracks").insertAdjacentHTML("beforeend", trackTemplate.innerHTML);
  const row = card.querySelector(".tracks").lastElementChild;
  const trackNumber = nextTrackNumber++;
  for (const [selector, labelSelector, suffix] of [
    [".track-file", ".file-label", "file"],
    [".track-url", ".url-label", "url"],
    [".track-name", ".title-label", "name"],
  ]) {
    const id = `track-${trackNumber}-${suffix}`;
    row.querySelector(selector).id = id;
    row.querySelector(labelSelector).htmlFor = id;
  }
  syncTrackLabels(card);
}

function addQueue() {
  queueList.insertAdjacentHTML("beforeend", queueTemplate.innerHTML);
  const card = queueList.lastElementChild;
  const queueNumber = nextQueueNumber++;
  card.querySelector(".queue-name").id = `queue-name-${queueNumber}`;
  card.querySelector(".queue-name-label").htmlFor = `queue-name-${queueNumber}`;
  card.querySelector(".queue-name").value = `Queue ${queueNumber}`;
  card.querySelector(".queue-time").id = `queue-time-${queueNumber}`;
  card.querySelector(".queue-time-label").htmlFor = `queue-time-${queueNumber}`;
  addTrack(card);
  return card;
}

function getTrackSource(row, queueNumber, songNumber) {
  const file = row.querySelector(".track-file").files[0];
  const url = row.querySelector(".track-url").value.trim();
  const customName = row.querySelector(".track-name").value.trim();

  if (file && url) {
    throw new Error(`Queue ${queueNumber}, song ${songNumber}: choose a file or URL, not both.`);
  }
  if (!file && !url) {
    throw new Error(`Queue ${queueNumber}, song ${songNumber}: choose an MP3 file or enter a direct audio URL.`);
  }

  if (file) {
    if (!/\.mp3$/i.test(file.name)
      || (file.type && file.type !== "audio/mpeg" && file.type !== "audio/mp3")) {
      throw new Error(`Queue ${queueNumber}, song ${songNumber}: the selected file is not an MP3.`);
    }
    return { file, name: customName || file.name };
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(url);
  } catch {
    throw new Error(`Queue ${queueNumber}, song ${songNumber}: enter a valid direct audio URL.`);
  }
  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
    throw new Error(`Queue ${queueNumber}, song ${songNumber}: audio URLs must use HTTP or HTTPS.`);
  }

  const pathName = parsedUrl.pathname.split("/").pop();
  return { url: parsedUrl.href, name: customName || pathName || "Audio link" };
}

function readQueue(card, queueNumber) {
  const name = card.querySelector(".queue-name").value.trim();
  const time = card.querySelector(".queue-time").value;
  const selectedDays = Array.from(card.querySelectorAll(".day-picker input:checked"))
    .map((checkbox) => Number(checkbox.value));
  const rows = Array.from(card.querySelectorAll(".track-row"));

  if (!name) {
    throw new Error(`Queue ${queueNumber}: enter a queue name.`);
  }
  if (!/^\d{2}:\d{2}$/.test(time)) {
    throw new Error(`Queue ${queueNumber}: choose a playback time.`);
  }
  if (selectedDays.length === 0) {
    throw new Error(`Queue ${queueNumber}: select at least one weekday.`);
  }
  if (rows.length === 0) {
    throw new Error(`Queue ${queueNumber}: add at least one song.`);
  }

  const tracks = rows.map((row, index) => getTrackSource(row, queueNumber, index + 1));
  return { name, time, days: selectedDays, tracks, card };
}

function nextOccurrence(time, days, after = new Date()) {
  const [hours, minutes] = time.split(":").map(Number);
  for (let offset = 0; offset <= 7; offset += 1) {
    const candidate = new Date(after);
    candidate.setDate(candidate.getDate() + offset);
    candidate.setHours(hours, minutes, 0, 0);
    if (days.includes(candidate.getDay()) && candidate.getTime() > after.getTime()) {
      return candidate;
    }
  }
  throw new Error("Could not calculate the next scheduled day.");
}

function formatDayAndTime(date) {
  return `${dayNames[date.getDay()]} ${date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
}

function releaseActivePlayback() {
  if (!activePlayback) {
    return;
  }
  audioPlayer.pause();
  audioPlayer.removeAttribute("src");
  audioPlayer.load();
  for (const objectUrl of activePlayback.objectUrls) {
    URL.revokeObjectURL(objectUrl);
  }
  activePlayback = null;
  playNowButton.hidden = true;
}

function finishActivePlayback(message, isError = false) {
  releaseActivePlayback();
  updateCancelButton();
  setStatus(message, isError);
}

async function attemptPlay() {
  const playback = activePlayback;
  if (!playback) {
    return;
  }
  try {
    await audioPlayer.play();
    if (activePlayback !== playback) {
      return;
    }
    playNowButton.hidden = true;
    const track = playback.schedule.tracks[playback.trackIndex];
    setStatus(`Playing ${playback.schedule.name}: ${track.name}`);
  } catch (error) {
    if (activePlayback !== playback) {
      return;
    }
    if (error.name === "NotAllowedError") {
      playNowButton.hidden = false;
      setStatus("The browser blocked playback. Press Play now to allow it.", true);
    } else {
      const track = playback.schedule.tracks[playback.trackIndex];
      finishActivePlayback(`Could not play ${track.name}: ${error.message}`, true);
    }
  }
}

function playCurrentTrack() {
  if (!activePlayback) {
    return;
  }

  const track = activePlayback.schedule.tracks[activePlayback.trackIndex];
  let source = track.url;
  if (track.file) {
    source = URL.createObjectURL(track.file);
    activePlayback.objectUrls.push(source);
  }
  audioPlayer.src = source;
  audioPlayer.load();
  void attemptPlay();
}

function startQueue(schedule) {
  releaseActivePlayback();
  activePlayback = {
    schedule,
    trackIndex: 0,
    objectUrls: [],
  };
  updateCancelButton();
  playCurrentTrack();
}

function runDueSchedules() {
  const now = new Date();
  for (const schedule of schedules) {
    if (schedule.nextAt.getTime() <= now.getTime()) {
      schedule.nextAt = nextOccurrence(schedule.time, schedule.days, now);
      schedule.card.querySelector(".queue-status").textContent =
        `Next play: ${formatDayAndTime(schedule.nextAt)}.`;
      setStatus(`${schedule.name} is due. Starting its queue...`);
      startQueue(schedule);
    }
  }
}

function scheduleAllQueues() {
  const cards = Array.from(queueList.querySelectorAll(".queue-card"));
  if (cards.length === 0) {
    setStatus("Add at least one queue before scheduling.", true);
    return;
  }

  const newSchedules = [];
  let firstError = null;
  for (const [index, card] of cards.entries()) {
    const queueNumber = index + 1;
    const queueStatus = card.querySelector(".queue-status");
    queueStatus.classList.remove("error");
    try {
      const schedule = readQueue(card, queueNumber);
      schedule.nextAt = nextOccurrence(schedule.time, schedule.days);
      newSchedules.push(schedule);
      queueStatus.textContent = `Next play: ${formatDayAndTime(schedule.nextAt)}.`;
    } catch (error) {
      queueStatus.textContent = error.message;
      queueStatus.classList.add("error");
      firstError ??= error;
    }
  }

  if (firstError) {
    stopTimer();
    schedules = [];
    for (const card of cards) {
      const queueStatus = card.querySelector(".queue-status");
      if (!queueStatus.classList.contains("error")) {
        queueStatus.textContent = "Not scheduled because another queue has an error.";
      }
    }
    updateCancelButton();
    setStatus(firstError.message, true);
    return;
  }

  stopTimer();
  schedules = newSchedules;
  runDueSchedules();
  if (schedules.length > 0) {
    timerId = window.setInterval(runDueSchedules, 1000);
    const next = schedules.reduce((earliest, schedule) =>
      schedule.nextAt < earliest ? schedule.nextAt : earliest, schedules[0].nextAt);
    setStatus(`${schedules.length} queue${schedules.length === 1 ? "" : "s"} scheduled. Next play: ${formatDayAndTime(next)}.`);
  }
  updateCancelButton();
}

function cancelAll() {
  stopTimer();
  schedules = [];
  releaseActivePlayback();
  for (const card of queueList.querySelectorAll(".queue-card")) {
    card.querySelector(".queue-status").textContent = "Not scheduled.";
    card.querySelector(".queue-status").classList.remove("error");
  }
  updateCancelButton();
  setStatus("All schedules canceled and playback stopped.");
}

queueList.addEventListener("input", invalidateSchedules);
queueList.addEventListener("change", invalidateSchedules);

queueList.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) {
    return;
  }

  const card = button.closest(".queue-card");
  if (button.classList.contains("add-track")) {
    addTrack(card);
    invalidateSchedules();
  } else if (button.classList.contains("remove-track")) {
    button.closest(".track-row").remove();
    syncTrackLabels(card);
    invalidateSchedules();
  } else if (button.classList.contains("move-track-up")) {
    const row = button.closest(".track-row");
    const previous = row.previousElementSibling;
    if (previous) {
      row.parentElement.insertBefore(row, previous);
      syncTrackLabels(card);
      invalidateSchedules();
    }
  } else if (button.classList.contains("move-track-down")) {
    const row = button.closest(".track-row");
    const next = row.nextElementSibling;
    if (next) {
      row.parentElement.insertBefore(next, row);
      syncTrackLabels(card);
      invalidateSchedules();
    }
  } else if (button.classList.contains("remove-queue")) {
    card.remove();
    invalidateSchedules();
  }
});

queueList.addEventListener("change", (event) => {
  const row = event.target.closest(".track-row");
  if (!row) {
    return;
  }
  if (event.target.classList.contains("track-file") && event.target.files.length) {
    row.querySelector(".track-url").value = "";
  } else if (event.target.classList.contains("track-url") && event.target.value.trim()) {
    row.querySelector(".track-file").value = "";
  }
});

addQueueButton.addEventListener("click", () => {
  addQueue();
  invalidateSchedules();
});
scheduleButton.addEventListener("click", scheduleAllQueues);
cancelButton.addEventListener("click", cancelAll);
playNowButton.addEventListener("click", () => void attemptPlay());

audioPlayer.addEventListener("ended", () => {
  if (!activePlayback) {
    return;
  }
  activePlayback.trackIndex += 1;
  if (activePlayback.trackIndex >= activePlayback.schedule.tracks.length) {
    finishActivePlayback(`${activePlayback.schedule.name} finished. It will play again on its next selected day.`);
    return;
  }
  playCurrentTrack();
});

audioPlayer.addEventListener("error", () => {
  if (!activePlayback) {
    return;
  }
  const track = activePlayback.schedule.tracks[activePlayback.trackIndex];
  finishActivePlayback(`Could not load ${track.name}. Check the MP3 file or direct audio URL.`, true);
});

addQueue();

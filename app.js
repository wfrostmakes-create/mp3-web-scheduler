"use strict";

const queueList = document.querySelector("#queue-list");
const queueTemplate = document.querySelector("#queue-template");
const trackTemplate = document.querySelector("#track-template");
const addQueueButton = document.querySelector("#add-queue-button");
const scheduleButton = document.querySelector("#schedule-button");
const playNowButton = document.querySelector("#play-now-button");
const cancelButton = document.querySelector("#cancel-button");
const statusMessage = document.querySelector("#status");
const persistenceNote = document.querySelector("#persistence-note");
const audioPlayer = document.querySelector("#audio-player");

const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
let nextQueueNumber = 1;
let nextTrackNumber = 1;
let timerId = null;
let schedules = [];
let activePlayback = null;
let database = null;
let storageAvailable = false;
let restoredState = null;
let saveTimerId = null;
let saveChain = Promise.resolve();

function createId() {
  return globalThis.crypto?.randomUUID?.()
    ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function setStatus(message, isError = false) {
  statusMessage.textContent = message;
  statusMessage.classList.toggle("error", isError);
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("mp3-web-scheduler", 1);
    request.addEventListener("upgradeneeded", () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("state")) {
        db.createObjectStore("state", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("audioFiles")) {
        db.createObjectStore("audioFiles", { keyPath: "id" });
      }
    });
    request.addEventListener("success", () => resolve(request.result), { once: true });
    request.addEventListener("error", () => reject(request.error), { once: true });
    request.addEventListener("blocked", () => reject(new Error("Browser storage upgrade is blocked by another open scheduler tab.")), { once: true });
  });
}

function transactionComplete(transaction) {
  return new Promise((resolve, reject) => {
    transaction.addEventListener("complete", resolve, { once: true });
    transaction.addEventListener("abort", () => reject(transaction.error ?? new Error("Browser storage transaction was aborted.")), { once: true });
    transaction.addEventListener("error", () => reject(transaction.error ?? new Error("Browser storage transaction failed.")), { once: true });
  });
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.addEventListener("success", () => resolve(request.result), { once: true });
    request.addEventListener("error", () => reject(request.error), { once: true });
  });
}

async function getSavedState() {
  const transaction = database.transaction("state", "readonly");
  const complete = transactionComplete(transaction);
  const state = await requestResult(transaction.objectStore("state").get("saved-queues"));
  await complete;
  return state ?? null;
}

async function getSavedFile(fileId) {
  const transaction = database.transaction("audioFiles", "readonly");
  const complete = transactionComplete(transaction);
  const record = await requestResult(transaction.objectStore("audioFiles").get(fileId));
  await complete;
  return record ?? null;
}

async function persistSelectedFile(row, file) {
  if (!storageAvailable) {
    throw new Error("Browser storage is unavailable, so this MP3 cannot be saved for reload.");
  }

  const fileId = row.dataset.fileId || createId();
  const transaction = database.transaction("audioFiles", "readwrite");
  const complete = transactionComplete(transaction);
  transaction.objectStore("audioFiles").put({
    id: fileId,
    name: file.name,
    type: file.type,
    file,
  });
  await complete;
  row.dataset.fileId = fileId;
  row.dataset.saveError = "";
  const savedFile = row.querySelector(".saved-file");
  savedFile.textContent = `Saved in this browser on this PC: ${file.name}`;
  savedFile.hidden = false;
}

function getQueueState() {
  return {
    id: "saved-queues",
    scheduled: schedules.length > 0,
    queues: Array.from(queueList.querySelectorAll(".queue-card")).map((card) => ({
      id: card.dataset.queueId,
      name: card.querySelector(".queue-name").value,
      time: card.querySelector(".queue-time").value,
      days: Array.from(card.querySelectorAll(".day-picker input:checked"))
        .map((checkbox) => Number(checkbox.value)),
      tracks: Array.from(card.querySelectorAll(".track-row")).map((row) => ({
        id: row.dataset.trackId,
        name: row.querySelector(".track-name").value,
        url: row.querySelector(".track-url").value,
        fileId: row.dataset.fileId || null,
      })),
    })),
  };
}

function persistQueueConfiguration() {
  if (!storageAvailable) {
    return Promise.resolve();
  }
  const state = getQueueState();
  saveChain = saveChain
    .catch(() => {})
    .then(async () => {
      const transaction = database.transaction("state", "readwrite");
      const complete = transactionComplete(transaction);
      transaction.objectStore("state").put(state);
      await complete;
    })
    .catch((error) => {
      setStatus(`Could not save queues in this browser: ${error.message}`, true);
    });
  return saveChain;
}

function queueSaveSoon() {
  if (saveTimerId !== null) {
    window.clearTimeout(saveTimerId);
  }
  saveTimerId = window.setTimeout(() => {
    saveTimerId = null;
    void persistQueueConfiguration();
  }, 350);
}

function flushPendingSave() {
  if (saveTimerId !== null) {
    window.clearTimeout(saveTimerId);
    saveTimerId = null;
    void persistQueueConfiguration();
  }
}

async function removeUnusedSavedFiles() {
  if (!storageAvailable) {
    return;
  }
  const usedIds = new Set(
    getQueueState().queues.flatMap((queue) => queue.tracks.map((track) => track.fileId).filter(Boolean)),
  );
  const transaction = database.transaction("audioFiles", "readwrite");
  const complete = transactionComplete(transaction);
  const store = transaction.objectStore("audioFiles");
  const records = await requestResult(store.getAll());
  for (const record of records) {
    if (!usedIds.has(record.id)) {
      store.delete(record.id);
    }
  }
  await complete;
}

function cleanupUnusedSavedFiles() {
  return removeUnusedSavedFiles().catch((error) => {
    setStatus(`Could not clean up unused saved MP3 files: ${error.message}`, true);
  });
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

function addTrack(card, savedTrack = {}) {
  card.querySelector(".tracks").insertAdjacentHTML("beforeend", trackTemplate.innerHTML);
  const row = card.querySelector(".tracks").lastElementChild;
  const trackNumber = nextTrackNumber++;
  row.dataset.trackId = savedTrack.id || createId();
  row.dataset.fileId = savedTrack.fileId || "";
  row.querySelector(".track-name").value = savedTrack.name || "";
  row.querySelector(".track-url").value = savedTrack.url || "";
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
  return row;
}

function addQueue(savedQueue = {}) {
  queueList.insertAdjacentHTML("beforeend", queueTemplate.innerHTML);
  const card = queueList.lastElementChild;
  const queueNumber = nextQueueNumber++;
  card.dataset.queueId = savedQueue.id || createId();
  card.querySelector(".queue-name").id = `queue-name-${queueNumber}`;
  card.querySelector(".queue-name-label").htmlFor = `queue-name-${queueNumber}`;
  card.querySelector(".queue-name").value = savedQueue.name || `Queue ${queueNumber}`;
  card.querySelector(".queue-time").id = `queue-time-${queueNumber}`;
  card.querySelector(".queue-time-label").htmlFor = `queue-time-${queueNumber}`;
  card.querySelector(".queue-time").value = savedQueue.time || "";
  for (const day of savedQueue.days || []) {
    const checkbox = card.querySelector(`.day-picker input[value="${day}"]`);
    if (checkbox) {
      checkbox.checked = true;
    }
  }
  for (const track of savedQueue.tracks || [{}]) {
    addTrack(card, track);
  }
  return card;
}

async function getTrackSource(row, queueNumber, songNumber) {
  const selectedFile = row.querySelector(".track-file").files[0];
  const fileId = row.dataset.fileId;
  const url = row.querySelector(".track-url").value.trim();
  const customName = row.querySelector(".track-name").value.trim();

  if ((selectedFile || fileId) && url) {
    throw new Error(`Queue ${queueNumber}, song ${songNumber}: choose a file or URL, not both.`);
  }
  if (!selectedFile && !fileId && !url) {
    throw new Error(`Queue ${queueNumber}, song ${songNumber}: choose an MP3 file or enter a direct audio URL.`);
  }

  if (selectedFile || fileId) {
    if (selectedFile && storageAvailable && row.dataset.saveError) {
      throw new Error(`Queue ${queueNumber}, song ${songNumber}: the MP3 could not be saved for reload. Try a smaller file or free browser storage.`);
    }
    let file = selectedFile;
    if (!file) {
      const record = await getSavedFile(fileId);
      if (!record?.file) {
        throw new Error(`Queue ${queueNumber}, song ${songNumber}: saved MP3 is missing. Select the file again.`);
      }
      file = record.file;
    }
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

async function readQueue(card, queueNumber) {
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

  const tracks = await Promise.all(rows.map((row, index) =>
    getTrackSource(row, queueNumber, index + 1)));
  return { id: card.dataset.queueId, name, time, days: selectedDays, tracks, card };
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

async function scheduleAllQueues() {
  const cards = Array.from(queueList.querySelectorAll(".queue-card"));
  if (cards.length === 0) {
    setStatus("Add at least one queue before scheduling.", true);
    return;
  }

  setStatus("Checking queue settings and saved MP3 files...");
  const newSchedules = [];
  let firstError = null;
  for (const [index, card] of cards.entries()) {
    const queueNumber = index + 1;
    const queueStatus = card.querySelector(".queue-status");
    queueStatus.classList.remove("error");
    try {
      const schedule = await readQueue(card, queueNumber);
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
    await persistQueueConfiguration();
    return;
  }

  stopTimer();
  releaseActivePlayback();
  schedules = newSchedules;
  runDueSchedules();
  if (schedules.length > 0) {
    timerId = window.setInterval(runDueSchedules, 1000);
    const next = schedules.reduce((earliest, schedule) =>
      schedule.nextAt < earliest ? schedule.nextAt : earliest, schedules[0].nextAt);
    setStatus(`${schedules.length} queue${schedules.length === 1 ? "" : "s"} scheduled. Next play: ${formatDayAndTime(next)}.`);
  }
  updateCancelButton();
  await persistQueueConfiguration();
}

async function cancelAll() {
  stopTimer();
  schedules = [];
  releaseActivePlayback();
  for (const card of queueList.querySelectorAll(".queue-card")) {
    card.querySelector(".queue-status").textContent = "Not scheduled.";
    card.querySelector(".queue-status").classList.remove("error");
  }
  updateCancelButton();
  setStatus("All schedules canceled and playback stopped.");
  await persistQueueConfiguration();
}

async function restoreQueues() {
  try {
    database = await openDatabase();
    storageAvailable = true;
    restoredState = await getSavedState();
  } catch (error) {
    persistenceNote.textContent = `Browser storage is unavailable: ${error.message}. Queues and MP3s cannot be saved for reload.`;
    persistenceNote.classList.add("error");
    setStatus("The scheduler can still be used in this tab, but it cannot restore queues after a reload.", true);
    addQueue();
    return;
  }

  if (Array.isArray(restoredState?.queues) && restoredState.queues.length > 0) {
    for (const queue of restoredState.queues) {
      const card = addQueue(queue);
      for (const row of card.querySelectorAll(".track-row")) {
        if (row.dataset.fileId) {
          try {
            const record = await getSavedFile(row.dataset.fileId);
            if (record?.file) {
              const savedFile = row.querySelector(".saved-file");
              savedFile.textContent = `Saved in this browser on this PC: ${record.name}`;
              savedFile.hidden = false;
            } else {
              row.querySelector(".saved-file").textContent = "Saved MP3 is missing. Select the file again.";
              row.querySelector(".saved-file").hidden = false;
              row.querySelector(".saved-file").classList.add("error");
            }
          } catch (error) {
            setStatus(`Could not restore a saved MP3: ${error.message}`, true);
          }
        }
      }
    }
    await cleanupUnusedSavedFiles();
    if (restoredState.scheduled) {
      setStatus("Saved queues restored. Resuming weekly schedules...");
      await scheduleAllQueues();
      return;
    }
    setStatus("Saved queues restored. Select Schedule all queues to start their weekly schedules.");
    return;
  }

  addQueue();
  await persistQueueConfiguration();
  setStatus("Add songs, choose days and a time for each queue, then schedule them.");
}

queueList.addEventListener("input", (event) => {
  invalidateSchedules();
  queueSaveSoon();
  if (event.target.classList.contains("track-url") && event.target.value.trim()) {
    const row = event.target.closest(".track-row");
    row.dataset.fileId = "";
    row.dataset.saveError = "";
    row.querySelector(".saved-file").hidden = true;
    row.querySelector(".track-file").value = "";
  }
});

queueList.addEventListener("change", async (event) => {
  const row = event.target.closest(".track-row");
  if (row && event.target.classList.contains("track-file") && event.target.files.length) {
    const file = event.target.files[0];
    row.querySelector(".track-url").value = "";
    row.dataset.fileId = "";
    row.dataset.saveError = "";
    row.querySelector(".saved-file").hidden = true;
    invalidateSchedules();
    try {
      await persistSelectedFile(row, file);
      setStatus(`${file.name} saved in this browser on this PC.`);
      await persistQueueConfiguration();
      await cleanupUnusedSavedFiles();
    } catch (error) {
      row.dataset.fileId = "";
      row.dataset.saveError = storageAvailable ? "true" : "";
      row.querySelector(".saved-file").hidden = true;
      if (storageAvailable) {
        persistenceNote.textContent = `A selected MP3 could not be saved in this browser: ${error.message}. Try a smaller file or free browser storage.`;
        persistenceNote.classList.add("error");
      }
      setStatus(`Could not save ${file.name} for reload: ${error.message}`, true);
    }
    queueSaveSoon();
    return;
  }

  if (row && event.target.classList.contains("track-url") && event.target.value.trim()) {
    row.dataset.fileId = "";
    row.dataset.saveError = "";
    row.querySelector(".saved-file").hidden = true;
    row.querySelector(".track-file").value = "";
  }
  invalidateSchedules();
  queueSaveSoon();
});

queueList.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) {
    return;
  }

  const card = button.closest(".queue-card");
  if (button.classList.contains("add-track")) {
    addTrack(card);
    invalidateSchedules();
    queueSaveSoon();
  } else if (button.classList.contains("remove-track")) {
    button.closest(".track-row").remove();
    syncTrackLabels(card);
    invalidateSchedules();
    queueSaveSoon();
    void cleanupUnusedSavedFiles();
  } else if (button.classList.contains("move-track-up")) {
    const row = button.closest(".track-row");
    const previous = row.previousElementSibling;
    if (previous) {
      row.parentElement.insertBefore(row, previous);
      syncTrackLabels(card);
      invalidateSchedules();
      queueSaveSoon();
    }
  } else if (button.classList.contains("move-track-down")) {
    const row = button.closest(".track-row");
    const next = row.nextElementSibling;
    if (next) {
      row.parentElement.insertBefore(next, row);
      syncTrackLabels(card);
      invalidateSchedules();
      queueSaveSoon();
    }
  } else if (button.classList.contains("remove-queue")) {
    card.remove();
    invalidateSchedules();
    queueSaveSoon();
    void cleanupUnusedSavedFiles();
  }
});

addQueueButton.addEventListener("click", () => {
  addQueue();
  invalidateSchedules();
  queueSaveSoon();
});
scheduleButton.addEventListener("click", () => void scheduleAllQueues());
cancelButton.addEventListener("click", () => void cancelAll());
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

window.addEventListener("pagehide", flushPendingSave);
window.addEventListener("beforeunload", flushPendingSave);

void restoreQueues();

# MP3 Web Scheduler

A dependency-free web page for scheduling multiple weekly MP3 queues in a browser on your PC.

## Run on Windows

1. Download or clone this repository.
2. Double-click `Start-Scheduler.bat`.
3. Use **Add queue** to make one or more independent queues.
4. For each queue, give it a name, choose a local playback time and weekdays, and add songs in the order you want.
5. For each song, choose an MP3 from this PC or enter a direct HTTP(S) audio-file URL. You can move songs up or down.
6. Select **Schedule all queues**. Each queue plays through once at its chosen time on its selected weekdays, then runs again on those days the following week.
7. Keep the page open and leave the PC awake while queues are scheduled. After a reload, the app restores the queues and resumes their weekly schedules.

You can also open `index.html` directly in a modern browser.

## Notes

- Queue settings, schedules, and selected local MP3 files are saved in this browser on this PC using IndexedDB. They are not uploaded. The browser may limit storage space; if saving a large file fails, the page will report the error.
- Saved queues and active weekly schedules are restored automatically after a reload. If a browser blocks automatic playback, select **Play now** when prompted.
- Browser data is specific to this browser profile and local page origin. Clearing browser site data, switching browsers/devices, or moving the page to a different origin may remove or hide saved queues and files.
- A URL must point directly to audio; a normal webpage link will not work. The remote host may have its own access restrictions.
- When a queue becomes due while another queue is playing, the new queue replaces it. If multiple queues are due at the same time, the last queue in the list starts.
- Editing queue settings cancels the existing schedules. Select **Schedule all queues** again to apply the updated settings.
- The browser and PC must remain available. Sleep, closing the page, or browser background throttling can delay or prevent playback.
- Browsers may block playback until user interaction. If prompted, select **Play now**.
- Schedules use the PC's local time zone and exist only while this page remains open; this is not a background Windows alarm.

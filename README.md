# MP3 Web Scheduler

A small, dependency-free web page for scheduling one-time MP3 playback in a browser on your PC.

## Run on Windows

1. Download or clone this repository.
2. Double-click `Start-Scheduler.bat`.
3. In the page, choose an MP3 from your PC **or** enter a direct HTTP(S) audio-file URL.
4. Choose a future date and time in your local time zone, then select **Schedule playback**.
5. Keep the page open and leave the PC awake until playback starts.

You can also open `index.html` directly in a modern browser.

## Notes

- A local file is read by the browser and is not uploaded by this app.
- A URL must point directly to audio; a normal webpage link will not work. The remote host may have its own access restrictions.
- The browser and PC must remain available. Sleep, closing the page, or browser background throttling can delay or prevent playback.
- Browsers may block playback without user interaction. If prompted, select **Play now**.
- This is a one-time schedule; it does not run as a background Windows alarm.

# The bedroom program

Runs in the background on the bedroom PC and talks to the devices at home. The app in the browser is the front of it.

- `solace_hub.py`: devices, armband, the schedule when no page is open, wake sound.
- `solace_update.py`: new versions. Fetched whole, tested beside the old one, swapped, and swapped back when they do not answer. Never during a night.
- `solace_launcher.py`: `SolaceSleep.exe`. Starts the program and opens the app window.
- `solace_installer.iss`: the Windows installer.

Windows: install `SolaceSleepSetup.exe` from https://solacesleep.us/download. The files to run it on a Mac are in `public/hub-dist`.

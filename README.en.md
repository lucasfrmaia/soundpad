<div align="center">

# Vortex Soundpad

**Free, open-source desktop soundpad for Windows 10/11 — play sounds through your microphone in real time on Discord, games, and calls, with zero paywalls.**

<p>
  <a href="README.md">🇧🇷 Português (Brasil)</a> &nbsp;•&nbsp;
  <strong>🇺🇸 English</strong>
</p>

<p>
  <a href="https://github.com/lucasfrmaia/soundpad/releases/latest">
    <img src="https://img.shields.io/github/v/release/lucasfrmaia/soundpad?label=Download&color=a3e635&style=for-the-badge" alt="Latest release" />
  </a>
  <img src="https://img.shields.io/badge/Windows-10%20%2F%2011%20(x64)-0078D6?style=for-the-badge&logo=windows" alt="Windows 10/11" />
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/License-GPL--3.0-22c55e?style=for-the-badge" alt="GPL-3.0 License" />
  </a>
</p>

<br />

<img src="preview-interface.png" alt="Vortex Soundpad Interface" width="880" />

</div>

---

## What is Vortex Soundpad?

**Vortex Soundpad** was built as a fast, modern, and completely free alternative to paid Windows soundpads. It mixes your sounds with your voice at ultra-low latency and bundles the tools you'd normally need several apps for:

- **Dual microphone routing:** works with **VB-CABLE** (maximum compatibility) or a native **Capture APO** mode (injects audio directly into your real physical microphone, no virtual cable required).
- **Relative headphone return (`0% – 200%`):** monitor what you play in your own headphones, where `100%` matches the normal volume sent to your microphone — turn it down or boost up to `200%` without affecting what people hear on call.
- **Pitch-preserving speed control:** change playback speed from `0.10x` to `2.00x` in real time using WSOLA time-stretching, with per-sound volume and anti-clipping protection.
- **Global hotkeys & system tray:** trigger sounds or stop everything from anywhere, even in fullscreen games or while minimized to the tray.
- **App Mic (Per-app Loopback):** stream audio from a single running app (browser, Spotify, game) straight into your microphone, with automatic shutoff when leaving the tab to prevent accidental leaks.
- **Import from URLs:** paste YouTube, Shorts, or Instagram Reels links to download and add audio directly to your library (`yt-dlp` + `FFmpeg`).
- **Built-in waveform editor:** trim, split, preview on headphones only, and export without overwriting your original file unless you want to.
- **Automatic updates:** new releases download and install automatically when you launch the app.
- **Bilingual & themed:** English (US) and Portuguese (BR) UI, with dark, light, and system themes.

---

## Quick Install

1. Go to **[Releases](https://github.com/lucasfrmaia/soundpad/releases/latest)** and download the `Vortex.Soundpad_*_x64-setup.exe` installer.
2. Run the installer and open **Vortex Soundpad**.
3. Pick your audio library folder (or load the starter pack) and choose your preferred microphone setup below.

> **Privacy first:** everything runs locally on your machine (`%LOCALAPPDATA%\VortexSoundpad`). No telemetry, no tracking, and no audio ever leaves your PC.

---

## Microphone Setup

Pick whichever mode works best on your system under **Settings → Audio**:

### Option 1 — VB-CABLE Mode (most reliable & compatible)

Best if you want a rock-solid setup across Discord, games, and recorders without relying on Windows audio enhancements.

1. Install the free **[VB-CABLE Virtual Audio Device](https://vb-audio.com/Cable/)** driver (reboot if prompted).
2. In **Vortex Soundpad**, go to **Settings → Audio**, choose **Virtual Cable (VB-CABLE)**, and make sure `CABLE Input` is selected as the output.
3. Select your physical microphone for voice passthrough (if you already use Windows *"Listen to this device"*, Vortex detects it automatically to prevent double voice/echo).
4. In **Discord** (or your game), pick **`CABLE Output (VB-Audio Virtual Cable)`** as your input device.

### Option 2 — Plug & Play Mode (Native Capture APO, no virtual cable)

Injects Soundpad audio directly into your real physical microphone inside the Windows Audio Engine — no virtual cable needed.

1. In **Vortex Soundpad**, go to **Settings → Audio** and select **Plug & Play Mode (Capture APO)**.
2. Choose your physical microphone and click **Enable on this Mic (Admin)** (asks for Administrator permission once; fully reversible anytime via **Restore Original**).
3. Click **Test APO Connection** to verify it's live.
4. Keep your **normal physical microphone** selected in Discord and games.

> **Important for Discord (Capture APO mode):** in *Settings → Voice & Video → Advanced*, **turn off** *"Bypass System Audio Input Processing"* and **fully quit Discord** (system tray icon → Quit Discord) before reopening it.

---

## Recommended Discord Settings

Discord's voice filters are tuned for speech and often mute or muffle sound effects and music. Under **Settings → Voice & Video**, set:

| Discord Setting | Recommended | Why |
| :--- | :--- | :--- |
| **Noise Suppression (Krisp)** | Off / None | Prevents muffling or cutting out music and SFX |
| **Echo Cancellation** | Off | Prevents clipping parts of your soundpad audio |
| **Automatic Gain Control** | Off | Keeps playback volume consistent |
| **Input Sensitivity** | Manual (e.g. `-65 dB`) | Prevents quiet sounds from getting gated when you aren't speaking |
| **Bypass System Audio Input Processing** | Off *(required for APO mode)* | When enabled, Discord opens the mic in RAW mode and skips Capture APO |

---

## Troubleshooting

<details>
<summary><strong>Works in Windows Sound Recorder, but not in Discord (Capture APO mode)</strong></summary>

Discord enables *"Bypass System Audio Input Processing"* by default, which forces Windows RAW capture mode and bypasses all Capture APOs. Turn it off in **Voice & Video → Advanced**, fully quit Discord from the system tray, and reopen it. Alternatively, switch to **VB-CABLE Mode**.

</details>

<details>
<summary><strong>Capture APO test fails on Windows 11</strong></summary>

Go to **Windows Settings → System → Sound → Input → [Your Microphone] → Audio enhancements** and choose **"Device Default Effects"**. When set to *Off* or *Voice Clarity*, Windows will not load the APO. (When idle, Vortex passes your mic audio through untouched.)

</details>

<details>
<summary><strong>Double voice or echo in calls (VB-CABLE mode)</strong></summary>

This happens when Windows *"Listen to this device"* is enabled alongside Vortex's internal mic passthrough. Vortex automatically detects and pauses its own passthrough when it sees a conflict, but for the cleanest setup, disable *"Listen to this device"* in your mic's Windows properties (`mmsys.cpl`) and use Vortex's built-in passthrough only.

</details>

<details>
<summary><strong>A game or app takes exclusive control of the microphone</strong></summary>

Press `Win + R`, type `mmsys.cpl`, go to **Recording → [Your Microphone] → Properties → Advanced**, and uncheck *"Allow applications to take exclusive control of this device"*.

</details>

---

## Building from Source

Built with **Tauri 2**, **Rust**, **C++ (Capture APO)**, **React 18**, **TypeScript**, and **Tailwind CSS**.

```text
Soundpad/
├── src/                      # React + TypeScript frontend
│   ├── app/                  # Main app shell, top bar, and routing
│   ├── components/           # Sound cards, sidebar, modals, waveform, toasts
│   ├── features/             # Library, App Mic, Media, Editor, Guide, About, Settings
│   ├── hooks/                # Global shortcuts & auto-updater
│   ├── i18n/                 # pt-BR and en-US translations
│   └── services/             # Typed Tauri IPC bridge
└── src-tauri/                # Rust backend + C++ Capture APO
    ├── apo/                  # C++ COM Capture APO source + build script
    ├── resources/bin/        # Bundled vortex_capture_apo.dll and yt-dlp.exe
    └── src/                  # audio, commands, database, devices, downloads, editor, hotkeys, library, settings
```

### Prerequisites
- **Node.js 20+** and **npm**
- **Rust (stable)** via `rustup`
- **Visual Studio C++ Build Tools (x64)** *(only needed if rebuilding the Capture APO DLL)*

### Commands

```powershell
# Install frontend dependencies
npm install

# (Optional) Rebuild the native Capture APO DLL
powershell -ExecutionPolicy Bypass -File .\src-tauri\apo\build_apo.ps1

# Run in development mode
npm run tauri dev

# Build the production installer
npm run tauri build
```

---

## Credits & License

Created by **Lucas Maia** (Discord: `yLexter`).  
Licensed under the **GNU GPL v3.0** — see [LICENSE](LICENSE) for details.

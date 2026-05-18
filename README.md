# LittleRule OS

A personal AI assistant desktop app — chat, a self-building knowledge wiki, and
live system monitoring — built with **Angular 20** and **Tauri 2**.

## Features

- **AI Chat** — streaming chat with Gemini, DeepSeek, or a local Ollama model.
  Answers are grounded in your personal wiki (RAG) and can read attached files.
- **Knowledge Wiki** — an AI agent extracts, structures, and cross-links
  knowledge into Markdown pages. Includes ingest, web research
  (Wikipedia / DuckDuckGo), and a `/lint` health check.
- **Knowledge Graph** — visual graph of wiki pages and their `[[wikilinks]]`.
- **System Monitor** — live CPU / RAM / disk / GPU stats with background alerts
  and OS notifications; an AI diagnostic agent that can audit processes and
  Windows event logs.
- **Text-to-Speech** — Microsoft Edge neural voices (via the Rust backend) or
  the offline Web Speech API.
- **System tray** — closing the window hides to tray instead of quitting.

## Tech stack

- **Frontend:** Angular 20 (standalone, zoneless, signals), Tailwind CSS,
  `ngx-markdown`, `force-graph`
- **Backend:** Tauri 2 (Rust) — `sysinfo`, `nvml-wrapper`, `notify`,
  `tokio-tungstenite`

## Prerequisites

- [Node.js](https://nodejs.org/) 20+
- [Rust](https://www.rust-lang.org/tools/install) (stable)
- Tauri platform dependencies — see the
  [Tauri prerequisites guide](https://tauri.app/start/prerequisites/)

## Getting started

```bash
npm install

# Run the desktop app in development (hot reload)
npm run tauri:dev

# Build a production desktop bundle
npm run tauri:build
```

To work on the frontend alone in a browser, run `npm run start` and open
`http://localhost:4200/` — note that Tauri-only features (system info, TTS,
file system) are unavailable outside the desktop shell.

## Configuration

API keys are entered in the in-app **Settings** page and stored locally; no
`.env` file is required to run the app. Pick the active AI provider
(Gemini / DeepSeek / Ollama) there as well.

## Project structure

```
src/                Angular frontend
  app/pages/         route components (chat, wiki, graph, system, settings)
  app/services/      AI, wiki, TTS, filesystem, diagnostics, etc.
src-tauri/           Tauri (Rust) backend
  src/lib.rs         commands, system tray, health monitor, wiki watcher
```

## Testing

```bash
npm test             # Angular unit tests (Karma + Jasmine)
```

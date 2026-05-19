# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
# Dev server (Angular only, browser)
npm start

# Dev build (watch mode)
npm run watch

# Production build
npm run build

# Full Tauri dev (Angular + native shell)
npm run tauri:dev

# Full Tauri production build
npm run tauri:build

# Run tests (Karma/Jasmine)
npm test
```

TypeScript compilation errors surface during `npm run build`. There is no separate lint command — use the build to verify types.

## Architecture

This is a **Tauri 2 desktop app**: Angular 20 frontend + Rust backend. The two halves communicate via `invoke()` (Tauri commands) and `listen()` (Tauri events).

### Frontend (`src/app/`)

All pages are lazy-loaded standalone components under `pages/`. Services are `providedIn: 'root'` singletons. Angular 20 signals are used for all reactive state — no NgRx, no BehaviorSubjects for UI state.

**AI layer (`services/ai.service.ts`)**
- Supports three providers: `gemini` | `deepseek` | `ollama`
- `chatStream(messages, agentConfig?)` — streaming, updates `isLoading` and `streamingText` signals
- `chat(messages, agentConfig?)` — non-streaming batch call
- `chatBackground(messages, config)` — silent call that does **not** touch `isLoading`/`streamingText`; used by the orchestrator for routing without flickering the UI
- Each provider method receives an explicit `model: string` param — does not read from the global signal internally
- Pass `AgentConfig { provider, model }` to any of the above to override the global setting for a single call

**Orchestrator (`services/orchestrator.service.ts`)**
- `route(userText, fullMessages)` — makes a background call to the lead agent with a JSON routing prompt; returns `{ agent, messages }` ready to stream
- Always falls back to the lead agent on error
- To add a new specialist, add its `agentId` to `ROUTING_PROMPT` in this file

**Agent team (`services/agent.service.ts`)**
- Seed roster: `lead` (นิดหน่อย), `coder`, `researcher`, `planner`, `writer`
- Each `Agent` stores its own `provider` and `model`
- Built-in agents are editable but not deletable; custom agents can be removed
- Persisted to `localStorage` under `lr-agents`

**Chat flow (`pages/chat/chat.component.ts`)**
1. User sends → `doSend()` (async)
2. `isRouting` signal set → orchestrator `route()` called (background)
3. Routing resolves → `respondingAgent` signal set, `isRouting` cleared
4. `ai.chatStream()` called with agent's config → `isLoading` takes over
5. Response saved with `agentId` on the message for attribution display

**Wiki system**
- `wiki.service.ts` — CRUD for wiki pages via Tauri `invoke()`; maintains an in-memory content cache for RAG; listens to `wiki://changed` events for live sync
- `wiki-agent.service.ts` — AI that ingests raw text and writes/updates structured wiki pages with YAML frontmatter; also runs lint checks
- `web-research.service.ts` — Wikipedia → DuckDuckGo fallback for research; result is fed into `WikiAgentService.ingestSource()`
- Wiki pages use `[[slug]]` wikilink syntax; the chat component converts these to clickable chips

**Other services**
- `chat-session.service.ts` — sessions persisted to Tauri app-data via `invoke('append_session_lines')` / `invoke('load_session')`; buffered flush every 5 messages or 30 s
- `task.service.ts` — Kanban tasks in `localStorage`
- `diagnostic-agent.service.ts` — AI-powered system diagnostics

### Backend (`src-tauri/src/lib.rs`)

Rust backend exposes Tauri commands for:
- **Sessions** — `append_session_lines`, `load_session`, `delete_session`, `save_session_index`, `load_session_index` (stored in app-data `sessions/`)
- **Wiki** — `list_wiki_pages`, `read_wiki_page`, `write_wiki_page`, `delete_wiki_page`, `search_wiki` (stored in app-data `wiki/`)
- **System** — `get_system_info`, `get_health_snapshot`, `get_processes`, `kill_process`, `get_event_log`, `run_sfc_scan`

System health is broadcast every second as a `system://health` Tauri event; the app shell (`app.ts`) listens and updates `healthSummary` / `hasAlert` signals.

GPU monitoring uses `nvml-wrapper` (NVIDIA only; `get_gpu_info()` returns `None` on non-NVIDIA hardware).

### Data persistence summary

| Data | Storage |
|------|---------|
| Chat sessions | Tauri app-data `sessions/` (JSONL files) |
| Wiki pages | Tauri app-data `wiki/` (`.md` files) |
| Kanban tasks | `localStorage` (`lr-tasks`) |
| Agent roster | `localStorage` (`lr-agents`) |
| AI settings (provider, model, keys) | `localStorage` (`lr-*`) |

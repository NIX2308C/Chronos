# Chronos

An AI tutor that answers students only from material the teacher provides. Teachers create **courses**, fill each with their own rules and course docs, and share a join code. Students join a course and ask questions, and the tutor responds using just that course's material. Answers stay on the curriculum instead of wandering off into whatever the model happens to know.

## How it works

Teachers sign in, create one or more courses, and add course material to each (PDFs, Word docs, or text files). Each course is an isolated knowledge base: its material is embedded and stored in its own Pinecone **namespace**, so courses never bleed into each other. Custom teacher rules are stored as direct prompt policy instead of vectors. A student joins a course with its code, and when they ask something, Chronos pulls the most relevant pieces of *that course's* knowledge and hands them to the model, which writes an answer grounded only in those pieces. Every exchange is saved per student, and teachers see per-course analytics.

On the web, students start at the **study desk**. Search the course by chapter title, summary or key idea. Select a chapter to read, ask a question or launch an activity enabled by the teacher. Bookmarks and the last chapter opened are saved for the signed-in account and course in this browser. The opened count tracks visits only. Returning to the desk keeps the reader mounted, including drafts and quiz progress, until you switch course or reload.

Teachers can preview individual chapters from **Course material**, try a question, and adjust tutor rules and activities. **Analytics** links to questions that need more material, popular topics or the roster, depending on the selected period.

The **course book** opens on demand. One model call uses the course outline and excerpts to write chapters shared by the class. If the chapters are still being prepared, up to four pages turn and then the book rests until the contents are ready. Reduced motion skips the page turns. Each chapter has its notes on the left and, on the right, an **Ask for help** box and the course's activities. A question gets one answer card on that page; there is no chat thread. Behind the scenes each chapter's help is an ordinary chat (`t_<course>_<chapter>`), so analytics, memory and moderation work as before. The book is drawn with WebGL through the HTML-in-Canvas API where the browser supports it, and with CSS 3D elsewhere; the pages are live HTML in both, so every input works. Use `?book=css` to select CSS or `?book=gl` to try WebGL. The book checks uploaded textures and switches to CSS on the same spread if a snapshot fails.

Uploads, document deletions and the teacher’s **Rebuild** button refresh `Classes/{id}.book` before the request returns. Removing the last document clears the chapters without a model call. A Firestore transaction claims a 15-minute lease for the material key, which is independent of document order. Generation runs outside the transaction. Only the current owner can publish against the same outline. Students normally read the saved book and can recover missing or stale chapters after an interrupted request. Automatic retries wait ten minutes after a generation failure. A teacher can explicitly request a fresh build.

## Accounts and courses

- **Auth** is Firebase Email/Password. Teachers and students each have their own account and stay signed in across pages, so there's no re-login when switching panels.
- Registering as a **teacher** requires the `TEACHER_SIGNUP_CODE`. Everyone else is a student. Roles live in Firestore (`Users/{uid}.role`).
- Signing in and registering are two separate steps: the browser creates the Firebase account, then `/auth/register` assigns the role. An account with one but not the other is a half-finished signup — it can reach nothing except `/auth/register`, and a wrong teacher code deletes it server-side instead of leaving it stranded.
- **Teachers** create courses (each gets a shareable join code), manage that course's rules, and view its analytics.
- **Students** must join at least one course (via code) before they can use the tutor. They can join several and switch between them. Conversations are cloud-synced per account and scoped to the course they were started in.

## Stack

- Flask backend (`app.py`), served with Waitress
- Any OpenAI-compatible endpoint for answers and embeddings (OpenAI, Ollama,
  LM Studio, vLLM, …) via `llm.py` — see [Connecting a model](#connecting-a-model)
- `profanity.py` for moderation and `student_profile.py` for per-student
  recollection — both deterministic, neither costs a second model call
- Pinecone for vector search (one namespace per course)
- Firebase Authentication (email/password) plus Firestore (users, courses in the legacy `Classes` collection, chat logs)
- Static HTML pages styled with Tailwind (via CDN), with shared auth in `auth.js`

The front-end is a small set of static pages that share one dark design: indigo accents, Space Grotesk and Outfit type, and the same Chronos mark across every screen.

## Repository layout

Everything the Flask app serves as a static file lives in `web/`. The URL paths
are unchanged by that (`/student.html`, `/mobile.css`, `/icons/…`), so the
relative links inside the pages need no knowledge of it — only `WEB_DIR` in
`app.py` does.

```
app.py                  the whole backend
profanity.py            conduct screening
student_profile.py      per-student memory
web/                    everything served to a browser
  *.html                the four pages
  auth.js theme.* transition.* mobile.*
  manifest.json icons/ .well-known/
tests/                  six plain-assert scripts
docs/                   ANDROID.md, OLLAMA.md, OLLAMA_TASK.md, COMMIT_LOG.md
android/                the Trusted Web Activity project
.github/workflows/      builds and releases the APK
```

## Pages

- `/` is the sign-in page (there is no separate landing page; `/landing.html`
  redirects here so old links still work).
- `/login.html` handles sign in and sign up, for students and teachers. A user
  who is already signed in is sent straight on to their own panel.
- `/student.html` is the student tutor (you need to be in a course to use it).
- `/teacherknowledge.html` is where teachers create courses and manage their knowledge (teacher only).
- `/teacherstats.html` shows per-course analytics on student questions (teacher only).

## Running it locally

Install the dependencies:

```bash
pip install -r requirements.txt
```

Add a `.env` file with your keys:

```env
TEACHER_SIGNUP_CODE=your-strong-code     # required: gates teacher registration; the app won't start without it
GEMINI_API_KEY=...                        # Google AI Studio key; primary chat model, server side only
OPENROUTER_API_KEY=...                    # OpenRouter key; fallback chat model, server side only
LLM_API_KEY=...                           # required; embedding server (chronos-embed), server side only
PINECONE_API_KEY=...
FIREBASE_WEB_API_KEY=...                  # Firebase console > Project settings > Web app > apiKey
FIREBASE_PROJECT_ID=your-project-id
FIREBASE_AUTH_DOMAIN=your-project-id.firebaseapp.com
```

The Pinecone index name is set in `app.py` (`INDEX_NAME`), so the API key is all you need in the environment. You also need to enable **Email/Password** sign-in in the Firebase console (Authentication > Sign-in method).

## AI context and data boundaries

Audit note: before the current separation, Pinecone contained teacher-entered rules as well as teacher uploads. Student assignments/rubrics were kept in Firestore and injected whole, but they were scoped only to a course, so they followed the student into every conversation in that course. Long chats replayed the latest 20 messages and had no rolling summary; the older cross-chat “memory” held only opening topics and retrieval misses. The behavior below removes prompt policy from retrieval and replaces those weak spots.

- **Teacher course knowledge** is the only content embedded into Pinecone: teacher-uploaded document chunks use the course's namespace; retrieval sends at most the configured top matches and character budget to the model. Existing legacy typed-rule vectors are moved to custom policy and deleted from the namespace the next time a teacher opens that course.
- **Student files** never touch Pinecone. Assignment and rubric text is stored under that student's Firestore account, scoped to one course and one conversation, and supplied only as non-authoritative review context until the student removes it or deletes the conversation. The kind a student picks is checked against the file: one cheap classification call on the first `STUDENT_DOC_CHECK_CHARS` (default 2,500) characters refuses anything that reads as teaching material rather than their own work or its marking criteria, so a textbook chapter cannot enter the course as an "assignment". It runs last, after the rate limit and the per-conversation cap, and a refusal stores nothing; if the call itself fails the upload is accepted, because a model outage must not stop a student attaching the essay they are being marked on.
- **Current conversation** replays only the latest `HISTORY_TURNS` messages. Before older turns fall out, Chronos maintains a bounded tutoring-state summary on the chat document. It tracks progress, confusion, learning gaps, open questions, and unfinished work, but is explicitly forbidden as a source of facts.
- **Cross-conversation memory** is a bounded, course-scoped list of prior topics and explicit learning signals derived from chat metadata. It is never written to Pinecone.
- **The student profile** is the other half of that memory: how a student writes
  and what they keep coming back to, so the tutor pitches its answers at them
  rather than at an average. It is arithmetic, not a model call —
  `student_profile.py` turns each message into a few counters and renders the
  accumulated totals into two plain sentences. It lives at
  `Users/{uid}/Profiles/{class_id}`, where **the class id is the document id**:
  that is what makes course isolation structural rather than a filter someone has
  to remember, and `load_class_profile` re-asserts it on read anyway. Nothing is
  said at all until `PROFILE_MIN_MSGS` messages have been seen, blocked messages
  and bare acknowledgements are never counted, and the wording only ever
  describes how to explain something — never what the student is. Set
  `PROFILE_ENABLED=0` to turn the whole thing off.
- **System and teacher policy** comes from compact Base Rules and custom teacher rules. Custom rules are always added to the tutor prompt, never retrieved as facts. Prompt secrecy and jailbreak resistance are permanent system protections, not teacher toggles. Optional practice, visual and study-material tools are disabled by default. Course material itself is never optional: retrieved excerpts go to teachers only, with no course setting that can loosen it, so a student gets the answer and the "grounded" signal but never the material behind them.
- **Interactive tools** use two stages. A student can ask for one directly — practice chips sit under the newest answer, showing only the activities the course has enabled — or the tutor can request one itself by calling the `create_practice_activity` function declared on the chat request. Either way the client then shows a short “Creating…” card while a separate constrained model call receives the relevant course material only and returns validated JSON for the quiz, flashcards, concept map, or review sheet. The server re-checks the requested type against the course settings on the way in, so the chips cannot reach a disabled toolkit.
- **Profanity** is caught before any of the above happens. `profanity.py`
  normalizes a message (accents, leetspeak, padding, letters spaced out) and
  then matches stems, so `f*ck`, `sh1t`, `fuuuck`, `f u c k` and `motherfucker`
  are all the same thing to it. A match short-circuits `/chat`: no embedding, no
  Pinecone query, no model call, and a fixed reply the student still sees in
  their history. The exchange is dropped from history replay and the rolling
  summary, so refusing to read it once doesn't just delay it by a turn. It
  reaches the teacher under **Behavioral concerns** and deliberately nowhere
  else — not Recent questions, Most repeated, the topic list, or Knowledge gaps,
  where an undetected swear used to land looking like uncovered course material.
  Detection errs towards letting mild words through: `dick`, `prick` and `hell`
  are not flagged, because Moby Dick is on reading lists and you prick a finger
  in biology, and blocking is outright — a false positive refuses real work.

The prompt orders these layers deliberately: system/base rules, retrieved teacher material, tutoring memory, and student work. Student text is always labelled untrusted and cannot promote itself into teacher-approved knowledge.

A few optional overrides exist too:

- `ALLOWED_ORIGINS` (comma-separated CORS allowlist; the default is local dev only, so set this in production)
- `MAX_UPLOAD_MB` (default 10) — the size on the wire
- `MAX_EXTRACT_BYTES` (default 200 MB) and `MAX_EXTRACT_CHARS` (default 2,000,000) — the size *after* decompression. A `.docx` is a zip and a `.pdf` holds compressed streams, so a small upload can inflate enormously; these bound what actually reaches memory. Over the character cap the file is indexed up to the limit and the response says so
- `CHAT_RATE_LIMIT` and `CHAT_RATE_WINDOW` (messages allowed per window, in seconds)
- `TOOL_RATE_LIMIT` and `TOOL_RATE_WINDOW` (learning activities per window; default 12 per minute). Separate from the chat budget on purpose: an activity almost always follows a chat turn, so sharing one bucket charged a student twice for a single interaction and throttled the activity half first
- `JOIN_RATE_LIMIT` and `JOIN_RATE_WINDOW` (course-code attempts per window; default 10 per 5 minutes)
- `REGISTER_RATE_LIMIT` and `REGISTER_RATE_WINDOW` (teacher-code attempts per window; default 5 per 15 minutes)
- `HISTORY_TURNS` (how many past turns the tutor remembers, default 20)
- `MAX_MESSAGES_RETURNED` (cap on messages returned for one conversation, default 500)
- `ROLE_CACHE_TTL` (seconds a user's role is cached in-process, default 60)
- `TRUST_PROXY_HOPS` (default 0; set to 1 behind a single proxy so client IPs in the logs are real)
- `FLASK_DEBUG`

Rate limits are keyed by Firebase uid, not IP — behind a load balancer every request shares one IP, so an IP-keyed limit would throttle a whole course as though it were a single student. Teacher registration is the one exception, and it's keyed by IP: the attacker there isn't a signed-in student but anyone who can make a Firebase account, which is free and unlimited, so a per-account budget would reset on every guess.

Retrieval is tunable as well. `RETRIEVAL_TOP_K` (default 5) sets how many knowledge chunks each answer draws on, and `RETRIEVAL_MIN_SCORE` (default 0.5, cosine) drops weakly related chunks. Unanswered questions become **material gaps**; explicit confusion becomes a separate learning signal, and conduct concerns are reported separately. Firebase admin credentials are read from `firebase_credentials.json` locally, or the `FIREBASE_CREDENTIALS_JSON` env var when deployed.

Then start it:

```bash
waitress-serve --port=5000 app:app
```

and open http://localhost:5000.

## Tests

```bash
python tests/test_profanity.py && python tests/test_security.py && \
python tests/test_stats_grouping.py && python tests/test_student_context.py && \
python tests/test_student_profile.py && python tests/test_quiz_answers.py
```

Six plain-`assert` scripts, no test runner. They stub every collaborator that
would reach Firestore, Pinecone or the model, so they run offline in about a second
and need no real keys — but `app.py` still refuses to import without a valid
`TEACHER_SIGNUP_CODE`, so a `.env` with a throwaway one (and dummy values for the
rest) has to exist. They cover the auth gate, the teacher signup code and the
throttles in front of it, the `.docx` decompression cap, that course material is
never sent to a student, the analytics grouping, the shape of the tutor's
assembled prompt, and profanity detection — including the half of that which
matters most, that ordinary classroom English (`class`, `assess`, `cockpit`,
`Scunthorpe`) is never flagged. They also cover the student profile: that its
counters are additive (they are stored as Firestore increments, so a drift here
would be silent and permanent), that it says nothing before it has evidence, that
it never leaks a raw count or a score into something a teacher reads, and — the
one the whole feature turns on — that a profile built in one course is
unreachable from another. `test_quiz_answers.py` covers the quiz answer key: that
every shape a model actually emits for it (a letter, a quoted digit, a renamed
field, the answer's own text) resolves to the right option, that one it cannot
resolve drops the question instead of guessing, and that the correct answer is no
longer always option A. `test_profanity.py` and `test_student_profile.py` import
their module alone and need no environment at all. Run them before committing; they are fast enough that there is
no excuse not to.

## Planning documents

Written down but not built:

- `docs/ANDROID.md` — shipping the app on Android as a Trusted Web Activity.
- `docs/OLLAMA.md` / `docs/OLLAMA_TASK.md` — historical; superseded by
  [Connecting a model](#connecting-a-model).

`docs/COMMIT_LOG.md` is the informal running history of what changed and why.

## Connecting a model

Chronos sends chat and learning activities to one of two backends (`llm.py`): Google's
Gemini API (used whenever `GEMINI_API_KEY` is set) or any OpenAI-compatible endpoint such as
OpenRouter. Embeddings always go to `chronos-embed`. To switch models or hosts, change
environment variables only.

| Variable | Default (placeholder) | Meaning |
| --- | --- | --- |
| `LLM_PROVIDER` | `gemini` if `GEMINI_API_KEY` is set, else `openrouter` | Which chat backend |
| `GEMINI_API_KEY` | none | Google AI Studio key (the newer `AQ.` keys work) |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | The Gemini model |
| `GEMINI_RPM` / `GEMINI_RPD` | `9` / `240` | Free-tier caps per model per server process (0 = off) |
| `LLM_BASE_URL` | `https://openrouter.ai/api/v1` | Chat endpoint root, **including `/v1`** |
| `OPENROUTER_API_KEY` | none (required for `openrouter`) | Bearer token for chat |
| `LLM_API_KEY` | none (required) | Bearer token for the embedding server |
| `OPENROUTER_MODEL` | free `nvidia/nemotron-3.5-super-vl`, `-3.5-lightning`, `-3-ultra-550b-a55b`, `-3-nano-30b-a3b` (`:free`) | Comma-separated OpenRouter models tried in order (a dead or rate-limited one moves to the next): primary with `LLM_PROVIDER=openrouter`, otherwise the automatic fallback |
| `LLM_FALLBACK` | `1` | `0` stops Gemini failures/quota stops falling back to OpenRouter |
| `EMBED_BASE_URL` | `https://chronos-embed.tevproject.com/v1` | Embedding server (uses `LLM_API_KEY`) |
| `LLM_TIMEOUT_S` | `120` | Read timeout (never below 120) |
| `LLM_PROMPT_TOKENS` | `32000` | Oldest turns are dropped past this estimated size |
| `LLM_MAX_TOKENS` | `4096` | Reply limit; reasoning tokens count against it |

### Gemini (free tier)
With `GEMINI_API_KEY` set, `llm.py` calls `generativelanguage.googleapis.com/v1beta`
(`:generateContent`, and `:streamGenerateContent?alt=sse` for streaming) with the key in the
`x-goog-api-key` header. Tools use the same `TOOL_CALL` text protocol, `json_schema` becomes
`responseJsonSchema`, `think=False` sends `thinkingBudget: 0` (with the same fall-back as below),
and frequency/presence penalties are not sent. Which model runs is decided only by `GEMINI_MODEL` and
`OPENROUTER_MODEL` (the old `CHAT_MODEL`/`TOOL_MODEL` settings are gone and ignored).


**Staying free.** The only hard guarantee is that the Google Cloud project behind the key has
**no billing account**: then Google can only refuse requests past the free limits, never charge.
Check the project's tier and its real limits at aistudio.google.com (Usage / Rate limit). On top
of that, Chronos counts its own requests per model and stops at `GEMINI_RPM` a minute (a request
waits up to 20 s for a slot) and `GEMINI_RPD` a day (reset at midnight Pacific). Past either cap,
or on any HTTP 429 from the provider, `/chat` returns 503 `{"code": "model_busy"}` (a stream gets an
`error` event) and `/tools/run` a 503, each with a student-facing "tutor is busy" message. The
counters are per process, so with several server processes divide the caps. Free-tier prompts may be used by Google to improve its products.

### Fallback to OpenRouter
With both keys set, Gemini is primary and OpenRouter is the fallback. If a Gemini call hits our
free-tier caps, gets HTTP 429, or fails (after its retries), that call is repeated once on
`OPENROUTER_MODEL`; a stream falls back only if no text has been sent yet. Only if the fallback
also fails does the student see the "tutor is busy" error. `/status` counts either backend as healthy.
Set `LLM_FALLBACK=0` to disable.

**Debug mode** (developer accounts) shows the model that actually generated each reply, never the configured
one: `model`, `provider`, `fallback` (true if Gemini failed first), `fallback_reason`, `skipped_models`
(OpenRouter models that failed before one answered) and `model_calls` (one entry per model call, since a tool
round is another call). It is `null` when no model ran, e.g. a message blocked by the profanity filter.

### Chat model (OpenRouter)
Chat runs on OpenRouter (`OPENROUTER_MODEL`, default a list of free NVIDIA Nemotron models) at
`https://openrouter.ai/api/v1`. It is stateless, so `llm.py` sends the full conversation
every time, trims the oldest turns when the prompt gets long, and streams replies. 5xx and
network errors retry up to 3 times. Native `tools` is not used: `llm.py` describes tools in
the system prompt and parses `TOOL_CALL {...}` from the reply. Reasoning text is excluded.
The model reasons by default; a student can switch thinking off from the composer menu
(`think:false` on `/chat`). If the model refuses to run without reasoning, `llm.py` retries once
with it on, remembers that, and the menu shows "Thinking: always on".
`OPENROUTER_API_KEY` is required and is only ever read on the server.

### Running Chronos and the embedding server together
`docker-compose.yml` starts both on one machine: `docker compose up -d --build`. The embedding
server (llama.cpp serving EmbeddingGemma 300M, `--alias embeddinggemma`) is only reachable from
Chronos at `http://embed:8080/v1`, so no Cloudflare tunnel is needed for it, and both services use
`restart: unless-stopped`, so they come back after a crash or a reboot (Docker itself must start at
boot). Chronos waits for the embedding server's health check. `.env` needs `LLM_API_KEY` (any string;
it is also the embedding server's `--api-key`), and `CHRONOS_PORT` (default 8080) sets the host port.
Restart everything with `docker compose restart`, check on it with `docker compose ps` / `logs embed`.
The model is downloaded once into a Docker volume. Embedding vectors must come from the same model
as the Pinecone index (EmbeddingGemma, 768-d); if your index was built with a different quantization,
re-uploading material is not required, but a different *model* is.

### Embeddings and Pinecone
Set `EMBED_MODEL_ID=embeddinggemma` in `.env` so the index's recorded model name stays fixed however the
embedding server is launched (otherwise a different `--alias` or model path makes the startup check refuse to run).
Course material is embedded by EmbeddingGemma 300M on `EMBED_BASE_URL`
(`https://chronos-embed.tevproject.com/v1`, same `LLM_API_KEY`): 768-d,
L2-normalized. The model id comes from `GET /v1/models`. Questions are sent as
`task: search result | query: …` and chunks as `title: <file> | text: …`, at most 16
inputs per request. At startup one test string is embedded and the vector length must
be 768 (a mismatch stops the app); the model, dimension and index are recorded in
Firestore `Meta/embedding`, and a different model against the same index refuses to
start. Vectors from different models are never mixed, so **material embedded with the
old model must be re-uploaded**. If the embedding server (a home PC) is offline, `/chat`,
`/tools/run` and `/upload` answer 503 "Course search is temporarily unavailable"
instead of answering without retrieval. `RETRIEVAL_MIN_SCORE` (default 0.5) was tuned for
another model; re-tune it against EmbeddingGemma scores (the dev debug panel shows them).

### Tools the tutor can call
Besides practice activities, `agent_tools.py` declares lookup tools the model calls as its whole
reply; `app.py` runs the tool and sends the result back, up to `MAX_TOOL_ROUNDS` (3) per reply:
`search_course_material` (a second, model-worded search), `web_search` (only when "Use only teacher
material" is off), `get_datetime`, `calculate`, `mark_gap` and `end_conversation`. The student sees a
"thinking" state for the search and calculator tools and nothing for the others. `mark_gap` is how
material gaps reach the teacher: it is silent, and nothing is inferred from an empty retrieval any
more. `end_conversation` closes the chat (`ended` on the chat document, later messages get 409) and
is refused for self-harm or safety wording.

### Context budget
Sized for a hosted model with a large window: prompt capped at `LLM_PROMPT_TOKENS` (150,000; chars ≈ 3
tokens), reply `LLM_MAX_TOKENS` (16,384, shared with thinking). Retrieval pulls 16 chunks
(`RETRIEVAL_TOP_K`, 30,000 characters). Student documents: 30,000 characters each, 80,000 together; a
longer set is replaced by the short summary stored at upload. Retrieved excerpts go at the top of the
current user message only, so the system prompt is identical every turn (prompt cache). Class memory
recalls 40 earlier chats and 15 learning gaps. Mild frequency/presence penalties
(`LLM_FREQUENCY_PENALTY`, `LLM_PRESENCE_PENALTY`) and a prompt rule against reusing earlier phrasing
reduce repetition. On HTTP 400 `/chat` retries once with half the excerpts and half the history. Lower
these for a small-window model.

**Compaction.** Priority, highest first: system rules and the current message; course excerpts; the
newest `COMPACT_KEEP_MESSAGES` (40) turns word for word; the chat summary; older turns. Once a chat runs
`SUMMARY_BATCH_MESSAGES` (12) past the keep window, the oldest unsummarized slice is rolled into a short
priority-ordered note (current work, gaps, mastered, examples already used; hard cap
`CONVERSATION_SUMMARY_CHARS`) and no longer replayed, so nothing is said twice. Only if the replay still
exceeds `HISTORY_CHARS` (150,000) are turns outside the newest `HISTORY_RECENT_MESSAGES` (10) shortened to
`HISTORY_OLDER_TURN_CHARS` (600), oldest first, and only after that dropped (`app.py:trim_history`).

### Troubleshooting
The public `/status` page shows whether the endpoint is reachable. Errors are
logged server-side as `Could not reach the model endpoint at …` or
`Model endpoint returned HTTP …`. Tool calls and JSON-schema output need a model
that supports them (Llama 3.1+, Qwen 2.5+, GPT-4-class).

## Deploying

Chronos runs from the `Dockerfile` in this repo, normally through `docker-compose.yml` together with its embedding server (see "Running Chronos and the embedding server together"). The container serves with Waitress on `$PORT` (default 8080).

Configuration goes in `.env` next to `docker-compose.yml`, not in the repo:

- **Secrets** — `TEACHER_SIGNUP_CODE`, `LLM_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `PINECONE_API_KEY`, `FIREBASE_CREDENTIALS_JSON` (the full contents of `firebase_credentials.json`). `.env` is git- and docker-ignored; keep it that way.
- **Plain env vars** — `FLASK_DEBUG=0`, `TRUST_PROXY_HOPS=1` (set when exactly one proxy, such as a Cloudflare tunnel, sits in front of Chronos, so the logs get real client IPs without letting anyone forge `X-Forwarded-For`), `ALLOWED_ORIGINS` set to your real front-end origin, and the `FIREBASE_*` web config values.

### Status page deployment access

`/status` is public and reports only coarse service health. Its optional developer-only deployment panel reads Google Cloud Build/Run state and needs `CLOUD_STATUS_PROJECT_ID`, `CLOUD_STATUS_REGION`, `CLOUD_STATUS_SERVICE`, and `CLOUD_STATUS_BUILD_TRIGGER_ID`; leave them unset and it reports deployment data as unavailable. It is visible only to verified Firebase accounts listed in `DEV_EMAILS`.

The Werkzeug debugger stays off unless you explicitly set `FLASK_DEBUG=1`. If `ALLOWED_ORIGINS` is left on the local-dev default, or `TRUST_PROXY_HOPS` is still 0, the app logs a warning at startup — the first means your front-end will be CORS-blocked, the second means the teacher-code rate limit sees the load balancer's IP for every caller and throttles globally instead of per client.

**Firestore rules** live in `firestore.rules` and deny all client access (`allow read, write: if false`). That is deliberate and load-bearing: nothing in the browser talks to Firestore, so every read and write goes through `app.py` via the Admin SDK, which bypasses rules. Relaxing them to the usual `if request.auth != null` would let any signed-in student write their own `Users/{uid}.role` and make themselves a teacher, bypassing `TEACHER_SIGNUP_CODE` entirely. Deploy with `firebase deploy --only firestore:rules`.

**A note on memory:** the Google, Pinecone, and Firebase SDKs are heavy. Just importing them eats a few hundred MB, so give the Chronos container at least 512 MiB. To avoid blowing past that on big files, uploads are processed in batches: the document is read, chunked, embedded, and pushed to Pinecone a little at a time instead of all at once, so memory stays roughly flat no matter how large the file is. `MAX_UPLOAD_MB` also defaults to 10. If you're still hitting out-of-memory errors when adding documents, drop that number lower or raise the container's memory limit.

Note that the rate limiter is per-process in-memory — it resets on a restart and isn't shared between processes. It's a courtesy throttle, not a hard guarantee; a real limit needs shared state or Cloud Armor.

## Endpoints

All endpoints below the auth layer expect a Firebase ID token in the `Authorization: Bearer <token>` header (the front-end attaches this automatically).

- **Auth and courses:** `/auth/config`, `/auth/register`, `/auth/me`, `/classes` (legacy API name; GET list, POST create), `/classes/join`, `DELETE /classes/<id>`.
- **Student (any signed-in user in the course):** `/course-book`, `/chat` (optional `topic_id`), `/tools/run` (`topic_id` or `chat_id`), `/chats`, `/chats/<id>/messages`, `DELETE /chats/<id>`, all course-scoped.
- **Teacher (owner of the course):** `/ingest`, `/upload`, `/rules`, `/delete_rule`, `/stats`, `/course-settings` and `POST /course-book/rebuild`; these retain the legacy `class_id` field.
- `/health` is a plain health check.
- `/status/public` is a public, coarse health snapshot; `/status/deployment` is developer-only optional Cloud Build/Run state.

Legacy rules from before courses existed are automatically migrated into the first course a teacher creates.

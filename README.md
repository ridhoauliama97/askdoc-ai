# AskDoc AI

<p align="center">
  <img src="docs/screenshots/hero-chat.png" alt="AskDoc AI answering a question about a PDF with inline page citations" width="100%">
</p>

<p align="center">
  <img src="docs/screenshots/pdf-preview.png" alt="PDF preview opened at the cited page" width="70%">
  <img src="docs/screenshots/mobile-sidebar.png" alt="AskDoc AI mobile sidebar" width="22%">
</p>

<p align="center">
  <a href="https://askdoc-ai-mu.vercel.app"><strong>Live demo</strong></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/ridhoauliama97/askdoc-ai">Source code</a>
</p>

AskDoc AI is a full-stack **Retrieval-Augmented Generation (RAG)** portfolio project for PDF question answering. A visitor uploads a document, asks a question in natural language, and gets a streamed answer grounded only in that document. Answers render as Markdown, and every `[Halaman N]` marker is a clickable citation that opens the PDF at the cited page.

The project focuses on the engineering behind a dependable document assistant rather than a prompt wrapper: page-aware extraction and chunking, vector search with pgvector, resumable ingestion, server-side citation validation, per-visitor isolation, and a 24-hour retention model. It is designed to be tried immediately, without creating an account.

## What this project demonstrates

- **End-to-end RAG:** PDF upload → page-aware extraction → chunking → Gemini embeddings → pgvector/HNSW retrieval → grounded Gemini answer with page citations.
- **Resumable ingestion:** extraction and embedding are separate stages with visible progress; closing the tab or hitting a rate limit does not lose completed work.
- **Grounded answers:** the model only sees retrieved context, invalid page citations are stripped before streaming and persistence, and an empty retrieval returns a fixed "not found in the document" answer.
- **Conversational retrieval:** follow-up questions reuse recent user turns, small documents are answered from their full context, and broad summary questions use a document-wide sampled context.
- **Product constraints:** anonymous per-browser sessions, private storage, Postgres-backed rate limits and quotas, 5 active documents per session, 15 MB / 100 page limits, and automatic 24-hour cleanup.
- **Safe rendering:** assistant output is rendered as GitHub-flavored Markdown; raw HTML and remote images are never rendered.

**Stack:** Next.js 16 App Router, TypeScript, Tailwind CSS + shadcn/ui, Vercel AI SDK with Google Gemini, Supabase Postgres + pgvector + Storage, `unpdf`, `react-pdf`, and Vitest.

> **Deployment status:** production is live at **https://askdoc-ai-mu.vercel.app**. The requested `https://askdoc-ai.vercel.app` is already owned by another Vercel account, so Vercel assigned the `-mu` suffix. Pushes to `main` deploy through the Vercel Git integration, and GitHub Actions runs the CI checks. See [Verification status](#verification-status).

## How the RAG pipeline works

- **Upload:** the browser requests a signed upload URL from the Next.js API, then uploads the PDF directly to a private Supabase Storage bucket. File bytes do not pass through Vercel's request-body limit.
- **Ingestion:** extraction, chunking, and embedding run in resumable phases. Chunks are written first with `embedding = NULL`; later ingest calls embed the remaining batches, so closing the tab does not lose progress.
- **Answering:** the question is embedded, the top matching chunks are retrieved with pgvector, and Gemini streams an answer constrained to those chunks. Citation markers are validated against the retrieved page metadata before they are streamed or saved. Broad summary questions ("apa inti dokumen ini?") use a document-wide sampled context and a summary instruction instead of the cosine threshold. Documents with at most 8 chunks (for example a one-page CV) skip retrieval and use the whole document as context. Follow-up questions on larger documents embed the last two user questions together, so a short follow-up keeps its conversational context. Assistant answers render as safe GitHub-flavored Markdown with clickable inline page chips.
- **Retention:** document access is gated by `expires_at` (24 hours). A daily Vercel Cron removes expired rows and files from Storage, and an hourly `pg_cron` job removes uploads that never completed.
- **Stack:** Next.js 16 App Router, TypeScript, Tailwind CSS + shadcn/ui, Vercel AI SDK with Google Gemini, Supabase Postgres + pgvector + Storage, `unpdf` for extraction, and `react-pdf` for the viewer.

## Features

- Drag-and-drop PDF upload with server-side size, page, chunk, document-count, and quota checks.
- Two-phase, resumable ingestion with visible status (`parsing`, `embedding`, `ready`, `failed`).
- Retrieval-augmented chat with streaming responses and a friendly "not found in document" answer when retrieval is empty.
- Page citations in the form `[Halaman N]`; only pages returned by retrieval are allowed, and invalid markers are removed before streaming and persistence.
- Answers render Markdown (bold, lists, headings, tables) safely; raw HTML and remote images are never rendered.
- Click a source chip to open the PDF preview at that page. The separate "Sumber:" row is hidden when every source page is already cited inline.
- Follow-up questions reuse recent user turns for retrieval, and small documents are answered from their full context.
- One chat thread per document, persisted for the lifetime of the document.
- Remaining-time indicators, expiry states, and document deletion in the UI.
- Per-IP rate limits and global daily quotas backed by Postgres (no in-memory counters).
- No OCR.

## Demo limits

| Limit | Value |
| --- | --- |
| Document lifetime | 24 hours from row creation |
| Active documents per anonymous session | 5 |
| PDF file size | 15 MB |
| PDF pages | 100 |
| Chunks per document | 300 |
| Retrieval depth | Top 5 chunks, cosine threshold configurable (`0.35` default; synthetic-fixture demo calibrated at `0.70`) |
| Supported format | PDF with selectable text only |
| OCR | Not supported |
| Chat scope | One document per thread; no cross-document chat |

Global demo quotas (all configurable through environment variables):

- 50 uploads per day
- 1,000 ingest batches per day
- 300 chats per day
- 500 MB of active storage

Per-IP limits: signed upload URL 10 per 10 minutes, ingest 60 per minute, chat 12 per minute, signed file URL 30 per minute. IP addresses are hashed with `RATE_LIMIT_SALT`; raw IPs are not stored.

The anonymous session cookie lives for 7 days for UI continuity, but documents and messages still expire after 24 hours. Clearing cookies or using another browser loses access to the previous session; there is no account recovery.

## Architecture

```text
┌──────────────┐        ┌───────────────────────────────┐
│   Browser    │        │  Next.js API routes           │
│  React UI    │ ─────► │  /api/documents               │
│              │ ◄───── │  /api/documents/:id/ingest    │
│              │ stream │  /api/chat                    │
│              │        │  /api/cron/cleanup            │
└──────┬───────┘        └───────┬───────────────┬───────┘
       │                        │               │
       │ signed upload          │ service role  │ API key
       ▼                        ▼               ▼
┌─────────────────┐    ┌────────────────┐  ┌──────────────┐
│ Supabase Storage│    │ Supabase       │  │ Gemini API   │
│ private bucket  │    │ Postgres +     │  │ embeddings   │
│ rag-documents   │    │ pgvector       │  │ + chat       │
└─────────────────┘    └────────────────┘  └──────────────┘
```

### Ingestion flow

1. `POST /api/documents` creates a `rag_documents` row (`awaiting_upload`) and returns a signed upload URL plus token.
2. The browser uploads the PDF directly to the private `rag-documents` bucket under `<session-id>/<document-id>.pdf`.
3. `POST /api/documents/:id/ingest` downloads the file with the service role, validates the PDF, extracts text per page, chunks page-by-page, and inserts chunks.
4. Subsequent ingest calls embed unembedded chunks in batches until the document is `ready`.
5. A failed PDF gets a stored error code/message; transient calls can be retried and resume where they stopped.

### Chat flow

1. The client posts the document id and message history to `POST /api/chat`.
2. The server verifies session ownership and `ready` status, applies rate limits and quotas, embeds the question with `RETRIEVAL_QUERY`, and retrieves top-5 chunks.
3. Gemini streams an answer using only the retrieved context. If nothing matches, the app streams a canned answer without calling the model.
4. `[Halaman N]` markers are kept only when every referenced page is in the retrieval result. Structured sources are sent separately and drive the clickable citation chips.

### Cleanup

- **Daily Vercel Cron:** `GET /api/cron/cleanup` removes expired documents and their Storage objects, sweeps orphaned bucket objects, deletes old rate-limit rows, and removes empty sessions. It requires `Authorization: Bearer <CRON_SECRET>`.
- **Hourly `pg_cron`:** deletes `awaiting_upload` rows older than one hour that never produced a file.
- Expired documents are also hidden and lazily cleaned when a session lists its documents.

### API routes

| Method | Route | Purpose |
| --- | --- | --- |
| `GET` | `/api/documents` | List the current session's active documents |
| `POST` | `/api/documents` | Create a document row and signed upload URL |
| `GET` | `/api/documents/:id` | Read one owned document |
| `DELETE` | `/api/documents/:id` | Delete an owned document and its file |
| `POST` | `/api/documents/:id/upload-url` | Reissue a signed upload URL |
| `POST` | `/api/documents/:id/ingest` | Parse, chunk, or embed the next batch |
| `POST` | `/api/documents/:id/file-url` | Issue a 5-minute signed download URL |
| `GET` | `/api/documents/:id/messages` | Read the document's chat history |
| `POST` | `/api/chat` | Retrieve context and stream an answer |
| `GET` | `/api/cron/cleanup` | Daily retention cleanup (secret required) |

## Prerequisites

- **Node.js 26** (current LTS; the repo requires `>=22`).
- **pnpm 12** (`package.json` pins `pnpm@12.18.0`; run `corepack enable` if pnpm is not installed).
- A **Supabase project**. This repo targets project ref `cdkdzfbmaandnrncalmx`. If you use your own project, substitute its ref and URL in the steps below.
- A **Google Gemini API key** from [Google AI Studio](https://aistudio.google.com/apikey).
- Optional: the [Supabase CLI](https://supabase.com/docs/guides/cli) for migrations and type generation.
- Optional: the Supabase MCP server for agent-assisted migration application.

## Local setup

```bash
corepack enable
pnpm install
cp .env.example .env.local
# Windows PowerShell: Copy-Item .env.example .env.local
```

Fill in `.env.local` with real values (see [Environment variables](#environment-variables)). `.env.local` is gitignored; never commit real secrets.

```bash
pnpm dev
```

Open <http://localhost:3000>. `predev` copies the pdf.js worker to `public/pdf.worker.min.mjs`; the file is generated and gitignored.

Before pushing, run the full local check suite:

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

## Environment variables

`.env.example` is the source of truth for variable names and defaults. `src/lib/env.ts` validates server environment variables with Zod; missing required secrets fail fast instead of falling back silently.

### Required

| Variable | Description |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL, e.g. `https://<project-ref>.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Publishable/anon key. Browser-safe; used for signed uploads. |
| `SUPABASE_SERVICE_ROLE_KEY` | Service role key. **Server only**; never expose it to the browser. |
| `GEMINI_API_KEY` | Google Gemini API key. **Server only**. |
| `RATE_LIMIT_SALT` | Random string used to hash client IPs for rate limits. Generate with `openssl rand -hex 32`. |
| `CRON_SECRET` | Shared secret for `Authorization: Bearer ...` on `/api/cron/cleanup`. Generate with `openssl rand -hex 32`. |

### Server env vars with effect

These are read by the server at runtime. Defaults come from `src/lib/env.ts`; override them only when you have a reason and can accept the related client/schema constraints.

| Variable | Default | Notes |
| --- | --- | --- |
| `GEMINI_CHAT_MODEL` | `gemini-3.5-flash-lite` | Passed to Gemini for chat. |
| `GEMINI_EMBEDDING_MODEL` | `gemini-embedding-001` | Must remain compatible with the 768-dimension schema. |
| `MAX_PDF_BYTES` | `15728640` (15 MB) | Server upload check. The Storage bucket limit and client validation are also 15 MB; raising this alone will not permit larger files. |
| `MAX_PDF_PAGES` | `100` | Server ingest check. Sidebar copy is hardcoded to 100. |
| `MAX_CHUNKS_PER_DOC` | `300` | Server ingest check. |
| `MAX_DOCS_PER_SESSION` | `5` | Server check. Sidebar copy/count is hardcoded to 5. |
| `INGEST_BATCH_SIZE` | `16` | Embedding batch size. |
| `MATCH_COUNT` | `5` | Number of chunks retrieved for chat. |
| `MATCH_THRESHOLD` | `0.35` | Cosine threshold; calibrate with `pnpm calibrate`. |
| `CHAT_HISTORY_MESSAGES` | `6` | Prior messages sent to the model. |
| `GLOBAL_DAILY_UPLOADS` | `50` | Global daily quota. |
| `GLOBAL_DAILY_INGEST_BATCHES` | `1000` | Global daily quota. |
| `GLOBAL_DAILY_CHATS` | `300` | Global daily quota. |
| `GLOBAL_ACTIVE_STORAGE_BYTES` | `524288000` (500 MB) | Global active-storage cap. |

### Fixed by schema or client

These names are present in `.env.example` and parsed by `env.ts`, but changing them does not reconfigure the current build:

| Variable | Actual behavior |
| --- | --- |
| `DOC_TTL_HOURS` | Parsed but unused. Expiry is set by the database default `now() + interval '24 hours'` in migration 001, and the UI displays the hardcoded `DOCUMENT_TTL_HOURS = 24` from `src/lib/upload.ts`. |
| `EMBEDDING_DIMENSIONS` | Parsed but unused. `src/lib/embeddings.ts` hardcodes 768 dimensions and the database column is `vector(768)`. |

The upload UI limits (15 MB, 100 pages, 5 active documents) are hardcoded in `src/lib/upload.ts` and the sidebar. If you change a server limit, update the matching client constant/copy and the bucket limit (for file size) as well; otherwise the UI and API will disagree.

Do not add a `NEXT_PUBLIC_` prefix to the service role key, Gemini key, rate-limit salt, or cron secret.

## Supabase setup

### 1. Get the project keys

In the Supabase dashboard, open **Project Settings → API** and copy:

- Project URL → `NEXT_PUBLIC_SUPABASE_URL`
- Publishable/anon key → `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- Service role key → `SUPABASE_SERVICE_ROLE_KEY`

The service role key bypasses RLS. Store it only in `.env.local` and in server-side Vercel environment variables.

### 2. Verify the MCP target before any migration

If you use the Supabase MCP server, call `get_project_url` and confirm it returns:

```text
https://cdkdzfbmaandnrncalmx.supabase.co
```

Do this **before every** `apply_migration`. If the URL is different, stop and reconnect the MCP server to the correct project. Migrations must never be applied to an unrelated project.

### 3. Enable extensions if needed

The migrations run:

```sql
create extension if not exists vector with schema extensions;
create extension if not exists pg_cron;
```

On a fresh hosted Supabase project, both extensions are normally available. If the migration reports that an extension is unavailable, open **Database → Extensions** in the dashboard, enable `vector` (install into the `extensions` schema) and `pg_cron`, then apply the migration again.

### 4. Verify the database objects

Run these read-only checks in the SQL editor:

```sql
-- Both rows should be present.
select extname, extversion
from pg_extension
where extname in ('vector', 'pg_cron');

-- All five rag_* tables should have rowsecurity = true.
select tablename, rowsecurity
from pg_tables
where schemaname = 'public' and tablename like 'rag_%'
order by tablename;

-- Expect zero rows: RLS is enabled with no policies (service role only).
select *
from pg_policies
where schemaname = 'public' and tablename like 'rag_%';

-- Private bucket, 15 MB, PDF only.
select id, public, file_size_limit, allowed_mime_types
from storage.buckets
where id = 'rag-documents';

-- Hourly orphan cleanup job should be active.
select jobname, schedule, active
from cron.job
where jobname = 'rag-cleanup-awaiting-upload';
```

Expected: `vector` and `pg_cron` installed; five `rag_*` tables with RLS enabled; no policies; bucket `rag-documents` private with `file_size_limit = 15728640` and `allowed_mime_types = {application/pdf}`; cron job schedule `0 * * * *`, active `true`.

### 5. Generate TypeScript types

The generated types are committed at `src/lib/database.types.ts`. After any schema change, regenerate them from the target project.

With the Supabase MCP server, call `generate_typescript_types` and save the output to `src/lib/database.types.ts`.

With the Supabase CLI (v3), after linking the project (see [Migrations](#migrations)):

```bash
supabase login
supabase gen types typescript --remote > src/lib/database.types.ts
```

`--remote` uses the linked hosted project; on CLI v3 a bare `supabase gen types` targets the local database. If you pin CLI 2.x, use `supabase gen types typescript --project-id <your-project-ref>` instead.

Do not hand-edit the generated file.

## Migrations

The migration files are:

```text
supabase/migrations/20261122032316_rag_schema.sql
supabase/migrations/20261122032326_rag_functions.sql
supabase/migrations/20261122034040_rag_hardening.sql
```

They create the `rag_*` schema, indexes (including HNSW), RPC functions, private Storage bucket, grants/revokes, and the hourly `pg_cron` job.

### Applied history on `cdkdzfbmaandnrncalmx`

This project was migrated through the Supabase MCP server. The local filenames now use the same versions recorded in `supabase_migrations.schema_migrations`, so Supabase Preview and `supabase migration list` can match local files to remote history:

| Version | Name |
| --- | --- |
| `20261122032316` | `rag_schema` |
| `20261122032326` | `rag_functions` |
| `20261122034040` | `rag_hardening` |

These three migrations are already applied. Do not run them again on this project just to "verify" the setup; use the SQL checks above.

### Applying to a fresh project or branch

Use the Supabase CLI so the timestamp prefixes in the filenames become the recorded versions:

```bash
supabase login
supabase link --project-ref <your-project-ref>
supabase db push --yes --remote
```

`--remote` is required for CLI v3 to target the hosted project; a bare `supabase db push` targets the local stack. If you pin CLI 2.x, use `supabase db push` instead. Do not mix v2 and v3 commands.

The MCP `apply_migration` tool is convenient for ad-hoc changes, but it records the server timestamp rather than the filename prefix. If you use MCP on a project that is also checked by Supabase Preview, keep the local filenames and remote versions aligned (rename the local file to the recorded version, or create a new migration with that prefix). Never replay an applied migration just to fix the history.

**Migration `20261122034040` is not replay-safe.** It renames `rg_set_updated_at` to `rag_set_updated_at`; running it a second time in the same database fails because the old name no longer exists. Apply it exactly once per database. For later changes, create a new migration instead of editing or replaying applied history.

## Vercel deployment

Production project: **`askdoc-ai`** in the personal Vercel scope, framework **Next.js**, Node.js **26**, production branch **`main`**, connected to `ridhoauliama97/askdoc-ai` through the Vercel Git integration.

- **CI:** `.github/workflows/ci.yml` runs on pushes to `main` and on pull requests: frozen install, lint, typecheck, test, and production build.
- **CD:** every push to `main` creates a production deployment through the Vercel Git integration; pull requests get preview deployments. No Vercel token is stored in GitHub.
- **Analytics:** Web Analytics is enabled on the project and `@vercel/analytics` renders `<Analytics />` in the root layout. The script is served at `/_vercel/insights/script.js`.
- **Domain:** `https://askdoc-ai.vercel.app` already belongs to a different Vercel account and cannot be assigned. The production URL is **https://askdoc-ai-mu.vercel.app**; add a custom domain under Project → Settings → Domains if you own one.
- **Environment:** the variables from [Environment variables](#environment-variables) are set for Production, Preview, and Development. `MATCH_THRESHOLD=0.70` is the calibrated demo value.
- **Cron:** `vercel.json` registers the daily cleanup job at 03:00 UTC. Hobby invocations may start within the scheduled hour. `CRON_SECRET` is set, and the cleanup route returns 401 without `Authorization: Bearer <CRON_SECRET>`.
- **Runtime:** the ingest route exports `maxDuration = 60`, within the Node.js runtime limits.

### Smoke test after deploying

Use the production URL **https://askdoc-ai-mu.vercel.app** (or your custom domain).

1. Open the deployment and upload `scripts/fixtures/peraturan-perusahaan.pdf`.
2. Wait until the document status shows **Siap ditanya** (`ready`).
3. Ask: `Berapa hari cuti menikah?` The expected grounded answer is 3 working days with a citation to page 4.
4. Click the citation chip and confirm the PDF preview opens at page 4.
5. Delete the document and confirm it disappears from the sidebar.
6. Trigger cleanup manually (substitute your deployment host):

   ```bash
   curl -i \
     -H "Authorization: Bearer $CRON_SECRET" \
     https://<your-deployment>/api/cron/cleanup
   ```

   A successful response is JSON with `deleted`, `failed`, and `orphansDeleted` counts.

## Calibration

`MATCH_THRESHOLD` defaults to `0.35` in code. The synthetic fixture was live-calibrated on 2026-11-29; the recommended value is `0.70` for that demo dataset. A fresh environment starts at `0.35` until you set the calibrated value.

1. Upload `scripts/fixtures/peraturan-perusahaan.pdf` through the local UI.
2. Wait until the document shows **Siap ditanya** (`ready`) and copy its UUID. You can query it:

   ```sql
   select id, file_name, status, created_at
   from public.rag_documents
   order by created_at desc
   limit 5;
   ```

3. Run the calibration script:

   ```bash
   pnpm calibrate --document-id <uuid>
   ```

   Optionally test a custom threshold list:

   ```bash
   pnpm calibrate --document-id <uuid> --thresholds 0.2,0.3,0.35,0.4
   ```

4. The script loads `.env.local` read-only, runs the 14 cases in `scripts/fixtures/retrieval-cases.json` (8 answerable, 6 without an answer), and prints hit@5, MRR, false-positive counts, and a one-line recommendation. It never writes environment files.
5. Record the chosen threshold in `MATCH_THRESHOLD` (`.env.local` and Vercel), then restart or redeploy.

**Current calibrated value: `0.70` for the synthetic fixture (2026-11-29).** At `0.70`: hit@5 **8/8 (1.000)**, MRR **1.000**, false positives **1/6 (0.167)**. The local `.env.local` uses `0.70`; set the same value in Vercel. The code default remains `0.35` for a fresh setup. The live run used a ready fixture document created through the real upload/ingest path, then deleted the document, session, and Storage object.

## Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| `PDF_NO_TEXT` / "PDF ini tidak mengandung teks ... OCR belum didukung." | Scanned or image-only PDF. | Upload a PDF with selectable text, or OCR it externally first. OCR is intentionally out of scope. |
| `PDF_TOO_MANY_PAGES` | More than 100 pages. | Split the PDF before uploading. The limit is `MAX_PDF_PAGES` (default 100). |
| `PDF_TOO_MANY_CHUNKS` | More than 300 chunks after chunking. | Split the PDF into smaller files. The limit is `MAX_CHUNKS_PER_DOC` (default 300). |
| `FILE_TOO_LARGE` | File exceeds 15 MB. | Compress or split the PDF. The bucket and API both enforce 15 MB. |
| `AI_RATE_LIMITED` / "Layanan AI sedang sibuk ..." or HTTP 429 | Gemini quota or rate limit. | Check the Gemini API quota/billing for the key, wait, and retry. Embedding calls retry transient 429s; chat streams a friendly error. |
| PDF preview 404s for `/pdf.worker.min.mjs`, or the viewer stays blank | pdf.js worker missing from `public/`. | Run `pnpm copy:pdf-worker`, confirm `public/pdf.worker.min.mjs` exists, then rebuild/redeploy and hard-refresh the browser. `predev` and `prebuild` normally do this automatically. |
| `pg_cron` extension missing, migration error, or cleanup job absent | Extension not enabled on the project. | Enable `pg_cron` under **Database → Extensions**, then apply only `20261122032316_rag_schema.sql` (or just its `cron.schedule` block). Do not replay the whole migration history; `20261122034040_rag_hardening.sql` is one-shot. Verify with the `cron.job` query above. |
| Storage returns 400/403 "expired" for a PDF or upload | Signed URL expired. Download URLs last 5 minutes; upload URLs are short-lived. | Reopen the preview to request a fresh download URL, or retry the upload so the client requests a new signed upload URL. |
| MCP migration lands on the wrong project | MCP session is connected to another project. | Stop. Run `get_project_url` and require `https://cdkdzfbmaandnrncalmx.supabase.co` before retrying. Never continue if the URL differs. |
| `/api/cron/cleanup` returns 401 | Missing or wrong `CRON_SECRET`. | Send `Authorization: Bearer <CRON_SECRET>` and ensure the same value is set in the environment. Vercel adds this header automatically for cron invocations when `CRON_SECRET` is configured. |
| App fails fast with a Zod environment error | Missing or invalid required variable. | Compare `.env.local` with `.env.example`; fill every required secret. |
| `DOC_LIMIT_REACHED` | Five active documents in this session. | Delete a document or wait for the 24-hour expiry. |
| `GLOBAL_LIMIT_REACHED` / "Kuota demo hari ini sudah habis." | Global daily or storage quota exhausted. | Wait until the next UTC day, delete documents to free storage, or raise the relevant `GLOBAL_*` variable if you operate the demo. |
| `DOC_EXPIRED` / 410 | The document passed its 24-hour expiry. | Upload it again. Expired rows and files are cleaned up automatically. |
| `UPLOAD_NOT_FOUND` / "Upload belum selesai ..." | The browser did not finish uploading before ingest was called. | Retry the upload; the client can request a new signed upload URL. |

## Security and limitations

- **Service role is server-only.** `SUPABASE_SERVICE_ROLE_KEY` is validated in `src/lib/env.ts` and used only through server modules. It is never prefixed with `NEXT_PUBLIC_` and never sent to the browser.
- **RLS is enabled on every `rag_*` table with no policies.** `anon` and `authenticated` have no table grants, so a leaked publishable key still cannot read application data. All data access goes through API routes using the service role after checking session ownership.
- **Anonymous sessions.** The session is a random UUID in an `httpOnly`, `SameSite=Lax` cookie, marked `Secure` in production. Every document, message, upload URL, and file URL query includes the session id, so one visitor cannot read another's documents.
- **Private storage and short-lived URLs.** The `rag-documents` bucket is private. Uploads use one-path signed URLs; downloads use 5-minute signed URLs issued only after an ownership check.
- **Rate limits and quotas are in Postgres.** They survive serverless cold starts and apply per IP plus global daily caps.
- **24-hour retention.** All queries filter on `expires_at`; the daily Vercel Cron removes expired rows/files, and hourly `pg_cron` removes abandoned `awaiting_upload` rows.
- **PDF text is untrusted data.** Document content is wrapped as data and never treated as instructions. Citation markers not backed by retrieved page metadata are removed. File names are rendered as text, not HTML.
- **No document content in logs.** Error logging uses metadata such as document id and error code.
- **No OCR.** Image-only/scanned PDFs are rejected with `PDF_NO_TEXT`.
- **No multi-user accounts.** There is no Supabase Auth, login, sharing, or recovery. Clearing cookies loses the session.
- **No cross-document chat.** Each thread is scoped to one document.
- **No credentials in the repository.** Production secrets live in Vercel environment variables; `.env.local` and `.vercel` are ignored.

## Public test fixture

`scripts/fixtures/peraturan-perusahaan.pdf` is a synthetic 12-page employee handbook for the fictional company "PT Contoh Sejahtera". It contains no real people, companies, addresses, or other PII. It is generated by `scripts/generate-fixture-pdf.ts` (`pnpm fixture:pdf`) and is safe to commit, upload, and use for demos or calibration.

`scripts/fixtures/retrieval-cases.json` contains 14 test questions grounded in that fixture: 8 with expected pages and 6 deliberately unanswerable questions.

## Verification status

- Automated suite: **609 tests across 42 files**, plus lint, typecheck, and a production build. External services are mocked in tests.
- **Production deploy passed on 2026-11-29** at **https://askdoc-ai-mu.vercel.app**: GitHub Actions CI succeeded, Vercel built and deployed from `main`, and the production smoke test uploaded the synthetic fixture, ingested 12 chunks to `ready`, and answered "Berapa hari cuti menikah?" with "3 hari" and `[Halaman 4]`. The test document and session were deleted afterwards.
- **Web Analytics is enabled** on the project and the `/_vercel/insights/script.js` endpoint returns 200.
- **Live smoke passed on 2026-11-29** against Supabase project `cdkdzfbmaandnrncalmx` and Gemini: signed upload of the 8,998-byte synthetic fixture, 12 chunks ingested to `ready`, question "Berapa hari cuti menikah?" answered with "3 hari" and `[Halaman 4]`, a broad summary question answered with a cited document-wide summary (pages 1–12), and threshold calibration at `0.70` gave hit@5 8/8, MRR 1.000, 1/6 false positives.
- **Follow-up smoke passed on 2026-11-29** with a synthetic one-page CV (fictional person, no real data): "Apa isi dari pdf ini?" produced a Markdown summary, then "Pengalaman kerja hanya 3 saja?" answered with the three experiences and `[Halaman 1]` instead of the canned not-found reply. The test document and session were deleted afterwards.
- **Real-browser check passed on 2026-11-29 in Chrome:** Markdown bold and lists rendered, exactly one inline page chip appeared, the redundant "Sumber:" row was hidden, clicking the chip opened the PDF modal and rendered page 1 through the pdf.js worker, and deleting the document removed it from the sidebar.
- **Not yet exercised live:** the mobile Sheet, a scheduled Vercel cleanup run, and a custom domain.
- The requested `askdoc-ai.vercel.app` domain is unavailable because another Vercel account owns it; this is not an invented URL.

## Useful commands

| Command | Purpose |
| --- | --- |
| `pnpm dev` | Start the development server (copies the pdf.js worker first) |
| `pnpm build` | Production build (copies the pdf.js worker first) |
| `pnpm start` | Serve the production build |
| `pnpm lint` | ESLint |
| `pnpm typecheck` | TypeScript without emitting |
| `pnpm test` | Run the Vitest suite once |
| `pnpm test:watch` | Run Vitest in watch mode |
| `pnpm copy:pdf-worker` | Copy `pdf.worker.min.mjs` into `public/` |
| `pnpm fixture:pdf` | Regenerate the synthetic calibration fixture |
| `pnpm calibrate --document-id <uuid>` | Evaluate retrieval thresholds against a ready document |

# PAN Extractor Service

A Node.js service that accepts a ZIP archive containing Indian PAN card PDF documents, extracts the 10-character PAN number (`AAAAA0000A`) from each PDF, and groups the PDFs by their PAN number.

Two independent operating modes are available:

| | Mode A — Local CLI | Mode B — HTTP API Server |
|---|---|---|
| **Command** | `npm run process` | `npm run start:dev` |
| **Input** | ZIP placed in `input/` folder | `POST /pan-extractor/upload` |
| **Output** | `output/` folder + `results.json` | PostgreSQL database |
| **Needs Docker?** | No | Yes (for Postgres + Redis) |
| **Needs `.env`?** | No | Yes |

---

## Project Structure

```
pan-extractor-service/
├── src/
│   ├── main.ts                              # HTTP server bootstrap
│   ├── app.module.ts                        # Root NestJS module
│   ├── local-processor/
│   │   └── local-processor.command.ts       # Mode A CLI entry point
│   ├── pan-extractor/
│   │   ├── pan-extractor.controller.ts      # HTTP endpoints
│   │   ├── pan-extractor.service.ts         # Upload + job query logic
│   │   ├── pan-extractor.module.ts
│   │   ├── dto/                             # Request/response shapes
│   │   ├── entities/                        # TypeORM DB entities
│   │   ├── processors/
│   │   │   └── zip.processor.ts             # Bull queue worker (async ZIP processing)
│   │   └── utils/
│   │       ├── zip-handler.util.ts          # ZIP extraction (shared by both modes)
│   │       └── pdf-extractor.util.ts        # PAN regex extraction (shared by both modes)
│   └── common/
│       └── filters/
│           └── all-exceptions.filter.ts     # Global HTTP error handler
├── input/                                   # [Mode A] Drop ZIP files here
│   └── processed/                           # [Mode A] ZIPs moved here after processing
├── output/                                  # [Mode A] Extracted PDFs + results.json written here
├── logs/                                    # Winston log files (HTTP server mode)
├── tmp/uploads/                             # Multer staging area for HTTP uploads
├── docker-compose.yml                       # PostgreSQL 16 + Redis 7 (Mode B only)
├── .env.example                             # Environment variable template (Mode B)
├── LOCAL-PROCESSOR.md                       # Detailed reference for Mode A
└── package.json
```

---

## Mode A — Local ZIP Processor

No server, no database, no Docker required.

### Prerequisites

| Requirement | Version |
|---|---|
| Node.js | ≥ 18 (LTS recommended) |
| npm | ≥ 9 |

### Setup

```bash
# 1. Enter the project folder
cd pan-extractor-service

# 2. Install dependencies
npm install
```

### Run

```bash
# Place your ZIP in input/ (a demo ZIP is already there for testing)
cp /path/to/your-pan-cards.zip input/

# Process
npm run process
```

### What happens

1. Every `*.zip` in `input/` is processed sequentially.
2. All PDFs inside each ZIP are extracted and the PAN number is read from each.
3. Each PDF is copied to `output/<PAN_NUMBER>/<zip-stem>__<original-filename>.pdf`.
4. A summary `output/results.json` is written (overwritten on every run).
5. Each processed ZIP is moved to `input/processed/`.

### Output layout

```
output/
├── ABCDE1234F/
│   └── my-pans__form16.pdf
├── BNZAA2318J/
│   └── my-pans__pan-card.pdf
├── NO_PAN_FOUND/              ← readable PDF but no PAN pattern found
│   └── my-pans__unknown.pdf
├── UNREADABLE/                ← scanned image or corrupt PDF
│   └── my-pans__scan.pdf
└── results.json
```

**Filename format:** `<zip-stem>__<original-filename>.pdf`
The ZIP stem prefix prevents collisions when multiple ZIPs share the same internal filenames.

### `results.json` schema

```json
{
  "processedAt": "2026-03-19T10:00:00.000Z",
  "runs": [
    {
      "sourceZip": "my-pans.zip",
      "totalPdfs": 1500,
      "uniquePans": 312,
      "sentinels": {
        "NO_PAN_FOUND": 14,
        "UNREADABLE": 3
      },
      "groups": [
        {
          "panNumber": "ABCDE1234F",
          "files": ["my-pans__doc1.pdf", "my-pans__doc2.pdf"]
        }
      ]
    }
  ]
}
```

For the full Mode A reference (multiple ZIPs, sentinel values, file lifecycle) see **[LOCAL-PROCESSOR.md](./LOCAL-PROCESSOR.md)**.

### Demo ZIP

`input/test-pans.zip` is committed as a placeholder for quick testing. It contains three PDFs:

| File | PAN |
|---|---|
| `doc1.pdf` | `ABCDE1234F` |
| `doc2.pdf` | `BNZAA2318J` |
| `doc3.pdf` | *(none — produces `NO_PAN_FOUND`)* |

Replace it with your real ZIP when ready.

---

## Mode B — HTTP API Server

### Prerequisites

| Requirement | Version | Notes |
|---|---|---|
| Node.js | ≥ 18 (LTS) | |
| npm | ≥ 9 | |
| Docker | any recent | For running Postgres + Redis via `docker-compose` |
| Docker Compose | v2+ | Bundled with Docker Desktop |

> **No Docker?** You can alternatively install PostgreSQL 16 and Redis 7 natively and point `.env` at them.

### Setup

```bash
# 1. Enter the project folder
cd pan-extractor-service

# 2. Install dependencies
npm install

# 3. Create .env from the template
cp .env.example .env
#    Edit .env if your credentials differ from the defaults (see Configuration below)

# 4. Start PostgreSQL + Redis
docker-compose up -d

# 5. Start the application
npm run start:dev        # development — watch mode, auto-restarts on file changes
```

The database schema (**`extraction_jobs`** and **`pan_records`** tables) is created automatically on first startup. No migrations needed.

The application is live at **`http://localhost:3000`**.

### API Endpoints

| Method | Path | Description |
|---|---|---|
| `POST` | `/pan-extractor/upload` | Upload a ZIP for async PAN extraction. Returns `{ jobId }` immediately (HTTP 202). |
| `GET` | `/pan-extractor/jobs/:jobId` | Poll job status. Returns grouped PAN results when `status = completed`. |
| `GET` | `/pan-extractor/jobs` | List recent jobs. Optional query param: `?status=pending\|processing\|completed\|failed` |

**Upload example:**
```bash
curl -X POST http://localhost:3000/pan-extractor/upload \
  -F "file=@/path/to/pan-cards.zip"
# → { "jobId": "a1b2c3d4-...", "message": "ZIP file uploaded successfully. Processing has been queued." }
```

**Poll for results:**
```bash
curl http://localhost:3000/pan-extractor/jobs/a1b2c3d4-...
# → { "jobId": "...", "status": "completed", "totalPdfs": 1500, "groups": [...] }
```

### Swagger / OpenAPI Docs

Interactive API documentation is available at:

```
http://localhost:3000/api/docs
```

### Other start commands

```bash
npm start                                # start once (no watch)
npm run build && npm run start:prod      # compile then run from dist/ (production)
npm run start:debug                      # debug mode with watch
```

### Stopping the infrastructure

```bash
docker-compose down          # stop containers, keep data volumes
docker-compose down -v       # stop containers and delete all data
```

---

## Configuration

All configuration is via the `.env` file (copy from `.env.example`).

| Variable | Default | Used by code | Description |
|---|---|---|---|
| `PORT` | `3000` | Yes | HTTP server port |
| `NODE_ENV` | `development` | Yes | Controls DB `synchronize` + query logging. Set to `production` in prod. |
| `DB_HOST` | `localhost` | Yes | PostgreSQL host |
| `DB_PORT` | `5432` | Yes | PostgreSQL port |
| `DB_USERNAME` | `postgres` | Yes | PostgreSQL username |
| `DB_PASSWORD` | `postgres` | Yes | PostgreSQL password |
| `DB_NAME` | `pan_extractor` | Yes | PostgreSQL database name |
| `REDIS_HOST` | `localhost` | Yes | Redis host |
| `REDIS_PORT` | `6379` | Yes | Redis port |
| `MAX_FILE_SIZE_MB` | `500` | No (hardcoded) | Defined but not read — upload limit is hardcoded to 500 MB |
| `UPLOAD_TEMP_DIR` | `./tmp/uploads` | No (hardcoded) | Defined but not read — path is hardcoded |

> **Mode A does not read `.env` at all.** It connects to nothing external.

---

## Running Tests

```bash
npm test                # run all unit tests
npm run test:cov        # unit tests with coverage report (output: coverage/)
npm run test:watch      # watch mode
```

Test files are co-located with their source files (`*.spec.ts`). The test suite covers:
- `PanExtractorService` — upload, job status, listing
- `ZipProcessor` — successful processing, empty ZIP, error handling
- `PdfExtractorUtil` — PAN regex matching, unreadable PDFs

---

## Troubleshooting

**`Error: connect ECONNREFUSED 127.0.0.1:5432`**
PostgreSQL is not running. Start it with `docker-compose up -d` or check your native install.

**`Error: connect ECONNREFUSED 127.0.0.1:6379`**
Redis is not running. Start it with `docker-compose up -d`.

**`Error: EADDRINUSE :::3000`**
Port 3000 is already in use. Either stop the other process or change `PORT` in `.env`.

**`No ZIP files found in input/`**
You ran `npm run process` but `input/` is empty. Place a `.zip` file there first.

**`No PDF files found in ZIP`**
The ZIP contains no `.pdf` files (case-insensitive), or all entries were in `__MACOSX/` or hidden directories. Verify your ZIP contents with any archive tool.

**ZIP processes but all PDFs land in `NO_PAN_FOUND/`**
The PDFs are scanned images (no embedded text layer). `pdf-parse` cannot extract text from image-only PDFs. A separate OCR step would be needed for those.

**`synchronize: true` warning in production**
Set `NODE_ENV=production` in `.env` to disable automatic schema synchronization and query logging.

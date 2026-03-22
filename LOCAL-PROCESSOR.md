# Local ZIP Processor

Process PAN card PDFs **without running the HTTP server, Redis, or PostgreSQL**.  
Drop a ZIP into `input/`, run one command, get results in `output/`.

---

## How It Works

```
input/my-pans.zip
       │
       ▼
  [npm run process]
       │
       ├─ Extracts all PDFs from the ZIP
       ├─ Reads PAN number from each PDF (regex: AAAAA0000A)
       ├─ Copies each PDF to output/<PAN_NUMBER>/<zip-stem>__<original.pdf>
       ├─ Writes output/results.json  (overwritten every run)
       └─ Moves ZIP to input/processed/my-pans.zip
```

No database. No queue. No HTTP. Pure Node.js.

---

## Quick Start

### 1. Prerequisites

```bash
cd pan-extractor-service
npm install
```

No Docker, Redis, or PostgreSQL needed for this mode.

### 2. Place your ZIP

```bash
# Replace the demo file with your real ZIP
cp /path/to/your/pan-cards.zip input/
```

A demo ZIP (`input/test-pans.zip`) is included with 3 sample PDFs:

| File | Embedded PAN |
|---|---|
| `doc1.pdf` | `ABCDE1234F` |
| `doc2.pdf` | `BNZAA2318J` |
| `doc3.pdf` | *(none — will produce `NO_PAN_FOUND`)* |

### 3. Run

```bash
npm run process
```

### 4. Check results

```
output/
├── ABCDE1234F/
│   └── test-pans__doc1.pdf
├── BNZAA2318J/
│   └── test-pans__doc2.pdf
├── NO_PAN_FOUND/
│   └── test-pans__doc3.pdf
└── results.json
```

---

## Output Reference

### Folder structure

```
output/<PAN_NUMBER>/<zip-stem>__<original-filename>.pdf
```

- **`<PAN_NUMBER>`** — extracted PAN (e.g. `ABCDE1234F`), or a sentinel value  
- **`<zip-stem>`** — ZIP filename without extension (e.g. `my-pans` from `my-pans.zip`)  
- **`<original-filename>`** — the PDF's name as it was inside the ZIP

The ZIP stem prefix prevents filename collisions when multiple ZIPs are processed and both happen to contain a file with the same name.

### Sentinel folder names

| Folder | Meaning |
|---|---|
| `NO_PAN_FOUND/` | PDF was readable but contained no 10-character PAN pattern |
| `UNREADABLE/` | PDF could not be parsed (scanned image, corrupted, or password-protected) |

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
        },
        {
          "panNumber": "NO_PAN_FOUND",
          "files": ["my-pans__unknown.pdf"]
        }
      ]
    }
  ]
}
```

`results.json` is **overwritten** on every run and reflects only the most recent execution.  
The `runs` array contains one entry per ZIP processed in that run.

---

## Multiple ZIPs

Place multiple ZIPs in `input/` before running — they are processed **sequentially**, one after the other:

```bash
cp batch1.zip batch2.zip batch3.zip input/
npm run process
```

Each ZIP becomes one entry in `results.json > runs[]`.  
All ZIPs are moved to `input/processed/` after successful processing.

---

## Replacing the Test ZIP

The committed `input/test-pans.zip` is a placeholder for development/testing.  
To use your real data:

```bash
# Remove the demo file
rm input/test-pans.zip

# Add your real ZIP
cp /path/to/real-pan-cards.zip input/

# Run
npm run process
```

The ZIP must contain PDF files (nested directories inside the ZIP are supported).  
Non-PDF files are silently skipped.

---

## File Lifecycle

| File | What happens |
|---|---|
| `input/*.zip` | Moved to `input/processed/` after successful processing |
| `input/processed/*.zip` | Left permanently (manual cleanup if needed) |
| `output/<pan>/*.pdf` | Created and left permanently; re-running the same ZIP will overwrite files with the same name |
| `output/results.json` | Overwritten on every run |

---

## Console Output

```
[pan-local] ============================================================
[pan-local] PAN Extractor — Local ZIP Processor
[pan-local] ============================================================
[pan-local] Found 1 ZIP file(s): test-pans.zip
[pan-local] Processing ZIP: test-pans.zip
[pan-local]   Found 3 PDF(s) in archive
[pan-local]   Progress: 3/3 PDFs (100%)
[pan-local]   Copied → output/ABCDE1234F/test-pans__doc1.pdf
[pan-local]   Copied → output/BNZAA2318J/test-pans__doc2.pdf
[pan-local]   Copied → output/NO_PAN_FOUND/test-pans__doc3.pdf
[pan-local]   Done: 3 PDFs | 2 unique PANs | NO_PAN_FOUND: 1 | UNREADABLE: 0
[pan-local]   Archived → input/processed/test-pans.zip
[pan-local] Results written to output/results.json
[pan-local] ============================================================
[pan-local] Finished. 1 ZIP(s) processed successfully.
[pan-local] ============================================================
```

---

## HTTP Upload Mode (unchanged)

The original HTTP API still works alongside the local processor.  
Start the server (requires Docker for Redis + PostgreSQL):

```bash
docker-compose up -d        # start Redis + PostgreSQL
npm run start:dev           # start NestJS on port 3000
```

Then upload via HTTP:

```bash
curl -X POST http://localhost:3000/pan-extractor/upload \
  -F "file=@/path/to/pan-cards.zip"
```

See Swagger docs at `http://localhost:3000/api/docs` for full API reference.

---

## Source

| File | Purpose |
|---|---|
| `src/local-processor/local-processor.command.ts` | CLI entry point |
| `src/pan-extractor/utils/zip-handler.util.ts` | ZIP extraction (shared with HTTP mode) |
| `src/pan-extractor/utils/pdf-extractor.util.ts` | PAN regex extraction (shared with HTTP mode) |
| `input/test-pans.zip` | Demo ZIP — replace with your real data |

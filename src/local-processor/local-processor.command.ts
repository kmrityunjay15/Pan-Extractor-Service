/**
 * Local ZIP Processor — standalone CLI script (no HTTP, no DB, no Bull/Redis).
 *
 * Usage:
 *   npm run process
 *
 * Reads every *.zip from <project>/input/, extracts PAN numbers from all
 * contained PDFs, copies each PDF into <project>/output/<panNumber>/,
 * writes <project>/output/results.json, then moves the ZIP to
 * <project>/input/processed/.
 */

import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { v4 as uuidv4 } from 'uuid';

import { ZipHandler } from '../pan-extractor/utils/zip-handler.util';
import { PdfExtractorUtil, PAN_NOT_FOUND, UNREADABLE } from '../pan-extractor/utils/pdf-extractor.util';

// ─── Directory constants ──────────────────────────────────────────────────────

const PROJECT_ROOT = process.cwd();
const INPUT_DIR = path.resolve(PROJECT_ROOT, 'input');
const PROCESSED_DIR = path.resolve(INPUT_DIR, 'processed');
const OUTPUT_DIR = path.resolve(PROJECT_ROOT, 'output');
const RESULTS_JSON = path.resolve(OUTPUT_DIR, 'results.json');

// ─── Types ────────────────────────────────────────────────────────────────────

interface PanGroup {
  panNumber: string;
  files: string[];       // filenames as stored in output/<pan>/
}

interface RunResult {
  sourceZip: string;
  totalPdfs: number;
  uniquePans: number;
  sentinels: {
    NO_PAN_FOUND: number;
    UNREADABLE: number;
  };
  groups: PanGroup[];
}

interface ResultsFile {
  processedAt: string;
  runs: RunResult[];
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function log(msg: string): void {
  console.log(`[pan-local] ${msg}`);
}

function warn(msg: string): void {
  console.warn(`[pan-local] WARN  ${msg}`);
}

function err(msg: string): void {
  console.error(`[pan-local] ERROR ${msg}`);
}

/**
 * Ensures a directory exists, creating it (and any parents) if needed.
 */
async function mkdirp(dir: string): Promise<void> {
  await fs.promises.mkdir(dir, { recursive: true });
}

/**
 * Returns all *.zip files in `dir` (non-recursive, alphabetical order).
 */
async function findZips(dir: string): Promise<string[]> {
  const entries = await fs.promises.readdir(dir);
  return entries
    .filter((f) => f.toLowerCase().endsWith('.zip'))
    .sort()
    .map((f) => path.join(dir, f));
}

/**
 * Copies `src` to `dest`, creating parent directories as needed.
 * If `dest` already exists it is overwritten.
 */
async function copyFile(src: string, dest: string): Promise<void> {
  await mkdirp(path.dirname(dest));
  await fs.promises.copyFile(src, dest);
}

// ─── Core processor ───────────────────────────────────────────────────────────

/**
 * Processes a single ZIP file end-to-end.
 * Returns a RunResult summarising what was found.
 */
async function processZip(zipPath: string): Promise<RunResult> {
  const zipBasename = path.basename(zipPath);
  const zipStem = path.basename(zipPath, path.extname(zipPath));

  log(`Processing ZIP: ${zipBasename}`);

  const tempDir = path.join(os.tmpdir(), `pan-local-${uuidv4()}`);

  try {
    // 1. Read ZIP into buffer
    const zipBuffer = await fs.promises.readFile(zipPath);

    // 2. Extract PDFs to temp dir
    const pdfFiles = await ZipHandler.extractPdfsFromBuffer(zipBuffer, tempDir);
    log(`  Found ${pdfFiles.length} PDF(s) in archive`);

    if (pdfFiles.length === 0) {
      warn(`  No PDF files found in ${zipBasename} — skipping`);
      return {
        sourceZip: zipBasename,
        totalPdfs: 0,
        uniquePans: 0,
        sentinels: { NO_PAN_FOUND: 0, UNREADABLE: 0 },
        groups: [],
      };
    }

    // 3. Extract PAN from each PDF in batches of 50
    const BATCH_SIZE = 50;
    const allResults: Array<{ filename: string; panNumber: string }> = [];

    for (let i = 0; i < pdfFiles.length; i += BATCH_SIZE) {
      const batch = pdfFiles.slice(i, i + BATCH_SIZE);
      const results = await Promise.all(
        batch.map((pdf) => PdfExtractorUtil.extractPan(pdf.filePath, pdf.filename)),
      );
      allResults.push(...results);

      const done = Math.min(i + BATCH_SIZE, pdfFiles.length);
      const pct = Math.round((done / pdfFiles.length) * 100);
      log(`  Progress: ${done}/${pdfFiles.length} PDFs (${pct}%)`);
    }

    // 4. Copy PDFs into output/<panNumber>/<zipStem>__<original-filename>
    //    The ZIP stem prefix prevents collisions when multiple ZIPs share filenames.
    for (const result of allResults) {
      const originalBasename = path.basename(result.filename);
      const outputFilename = `${zipStem}__${originalBasename}`;
      const destPath = path.join(OUTPUT_DIR, result.panNumber, outputFilename);

      await copyFile(
        path.join(tempDir, result.filename),  // source: extracted temp location
        destPath,
      );

      log(`  Copied → output/${result.panNumber}/${outputFilename}`);
    }

    // 5. Build grouped summary
    const groupMap = new Map<string, string[]>();
    for (const r of allResults) {
      const outputFilename = `${zipStem}__${path.basename(r.filename)}`;
      const existing = groupMap.get(r.panNumber);
      if (existing) {
        existing.push(outputFilename);
      } else {
        groupMap.set(r.panNumber, [outputFilename]);
      }
    }

    const groups: PanGroup[] = [];
    for (const [panNumber, files] of groupMap) {
      groups.push({ panNumber, files });
    }
    // Sort: real PANs first (alphabetical), then sentinels at the end
    groups.sort((a, b) => {
      const isRealA = PdfExtractorUtil.isValidPan(a.panNumber);
      const isRealB = PdfExtractorUtil.isValidPan(b.panNumber);
      if (isRealA && !isRealB) return -1;
      if (!isRealA && isRealB) return 1;
      return a.panNumber.localeCompare(b.panNumber);
    });

    const noPanCount = allResults.filter((r) => r.panNumber === PAN_NOT_FOUND).length;
    const unreadableCount = allResults.filter((r) => r.panNumber === UNREADABLE).length;
    const realPanCount = groupMap.size - (noPanCount > 0 ? 1 : 0) - (unreadableCount > 0 ? 1 : 0);

    const run: RunResult = {
      sourceZip: zipBasename,
      totalPdfs: pdfFiles.length,
      uniquePans: realPanCount,
      sentinels: {
        NO_PAN_FOUND: noPanCount,
        UNREADABLE: unreadableCount,
      },
      groups,
    };

    log(`  Done: ${pdfFiles.length} PDFs | ${realPanCount} unique PANs | ` +
        `NO_PAN_FOUND: ${noPanCount} | UNREADABLE: ${unreadableCount}`);

    return run;

  } finally {
    // Always clean up temp extraction directory
    await ZipHandler.cleanup(tempDir);
  }
}

/**
 * Moves a ZIP file to input/processed/ after successful processing.
 */
async function archiveZip(zipPath: string): Promise<void> {
  const dest = path.join(PROCESSED_DIR, path.basename(zipPath));
  await mkdirp(PROCESSED_DIR);
  await fs.promises.rename(zipPath, dest);
  log(`  Archived → input/processed/${path.basename(zipPath)}`);
}

// ─── Entry point ─────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  log('='.repeat(60));
  log('PAN Extractor — Local ZIP Processor');
  log('='.repeat(60));

  // Ensure all required directories exist
  await mkdirp(INPUT_DIR);
  await mkdirp(PROCESSED_DIR);
  await mkdirp(OUTPUT_DIR);

  // Find ZIPs in input/
  const zipFiles = await findZips(INPUT_DIR);

  if (zipFiles.length === 0) {
    warn('No ZIP files found in input/. Place one or more *.zip files there and re-run.');
    process.exit(0);
  }

  log(`Found ${zipFiles.length} ZIP file(s): ${zipFiles.map((z) => path.basename(z)).join(', ')}`);

  const runs: RunResult[] = [];
  let hasError = false;

  // Process each ZIP sequentially
  for (const zipPath of zipFiles) {
    try {
      const result = await processZip(zipPath);
      runs.push(result);
      await archiveZip(zipPath);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      err(`Failed to process ${path.basename(zipPath)}: ${msg}`);
      hasError = true;
      // Continue with remaining ZIPs rather than aborting everything
    }
  }

  // Write output/results.json — overwrite on each run
  const output: ResultsFile = {
    processedAt: new Date().toISOString(),
    runs,
  };

  await fs.promises.writeFile(RESULTS_JSON, JSON.stringify(output, null, 2), 'utf8');
  log(`Results written to output/results.json`);

  log('='.repeat(60));
  log(`Finished. ${runs.length} ZIP(s) processed successfully.`);
  if (hasError) {
    warn('One or more ZIPs encountered errors. Check output above.');
    process.exit(1);
  }
  log('='.repeat(60));
}

main().catch((e) => {
  err(`Unexpected fatal error: ${e instanceof Error ? e.stack : String(e)}`);
  process.exit(1);
});

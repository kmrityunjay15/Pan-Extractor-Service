import * as fs from 'fs';
import { Logger } from '@nestjs/common';

// pdfjs-dist: official Mozilla PDF.js, actively maintained, Node 18+ including Node 24.
// The package "main" field points to build/pdf.js which is a standard CJS bundle —
// no legacy polyfills needed for a Node.js server context.
// This replaces the abandoned pdf-parse@1.x which bundled a 2018-era pdf.js that
// fails with "bad XRef entry" on Node 24's V8 engine.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const pdfjsLib = require('pdfjs-dist');

// Disable the web worker — in a Node.js server context there is no DOM/Worker
// environment, so all work runs synchronously on the main thread.
pdfjsLib.GlobalWorkerOptions.workerSrc = '';

export const PAN_NOT_FOUND = 'NO_PAN_FOUND';
export const UNREADABLE = 'UNREADABLE';

/**
 * Standard Indian PAN format: 5 uppercase letters, 4 digits, 1 uppercase letter.
 * Examples: ABCDE1234F, BNZAA2318J
 *
 * Breakdown:
 *  - [A-Z]{3}  : First 3 chars represent entity type categories
 *  - [A-Z]     : 4th char represents status of the PAN holder (P=Person, C=Company, etc.)
 *  - [A-Z]     : 5th char is the first letter of the surname/name
 *  - [0-9]{4}  : Sequential 4-digit number
 *  - [A-Z]     : Alphabetic check digit
 */
const PAN_REGEX = /\b[A-Z]{5}[0-9]{4}[A-Z]\b/g;

export interface PanExtractionResult {
  filename: string;
  panNumber: string;
}

/**
 * Extracts plain text from a PDF buffer using pdfjs-dist.
 * Iterates every page and concatenates text items, inserting a newline
 * between lines that differ in vertical position.
 */
async function extractTextFromBuffer(buffer: Buffer): Promise<string> {
  // pdfjs-dist expects a Uint8Array, not a Node Buffer
  const uint8 = new Uint8Array(buffer);
  const loadingTask = pdfjsLib.getDocument({ data: uint8, useWorkerFetch: false, isEvalSupported: false, useSystemFonts: true });
  const pdfDocument = await loadingTask.promise;

  let fullText = '';

  for (let pageNum = 1; pageNum <= pdfDocument.numPages; pageNum++) {
    const page = await pdfDocument.getPage(pageNum);
    const textContent = await page.getTextContent();

    let lastY: number | undefined;
    let pageText = '';

    for (const item of textContent.items as Array<{ str: string; transform: number[] }>) {
      const y = item.transform[5];
      if (lastY === undefined || lastY === y) {
        pageText += item.str;
      } else {
        pageText += '\n' + item.str;
      }
      lastY = y;
    }

    if (pageText) {
      fullText += (fullText ? '\n\n' : '') + pageText;
    }

    page.cleanup();
  }

  pdfDocument.destroy();
  return fullText;
}

export class PdfExtractorUtil {
  private static readonly logger = new Logger(PdfExtractorUtil.name);

  /**
   * Extracts PAN number from a PDF file.
   *
   * @param filePath - Absolute path to the PDF file on disk
   * @param filename - Original filename (for record-keeping)
   * @returns The extraction result with detected PAN or a sentinel value
   */
  static async extractPan(
    filePath: string,
    filename: string,
  ): Promise<PanExtractionResult> {
    try {
      const dataBuffer = await fs.promises.readFile(filePath);
      const text = await extractTextFromBuffer(dataBuffer);

      if (!text || text.trim().length === 0) {
        this.logger.warn(
          `PDF has no extractable text (possibly scanned image): ${filename}`,
        );
        return { filename, panNumber: UNREADABLE };
      }

      // Find all PAN matches in the document text
      const matches = text.match(PAN_REGEX);

      if (!matches || matches.length === 0) {
        this.logger.debug(`No PAN found in: ${filename}`);
        return { filename, panNumber: PAN_NOT_FOUND };
      }

      // Use the first PAN match found in the document.
      // If multiple distinct PANs exist, take the first occurrence
      // (assumption: the primary PAN on the document appears first).
      const pan = matches[0];

      if (matches.length > 1) {
        const uniquePans = [...new Set(matches)];
        if (uniquePans.length > 1) {
          this.logger.warn(
            `Multiple distinct PANs found in ${filename}: ${uniquePans.join(', ')}. Using first: ${pan}`,
          );
        }
      }

      this.logger.debug(`Extracted PAN ${pan} from ${filename}`);
      return { filename, panNumber: pan };
    } catch (error) {
      const errMsg =
        error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to parse PDF ${filename}: ${errMsg}`);
      return { filename, panNumber: UNREADABLE };
    }
  }

  /**
   * Validates whether a string is a valid PAN format.
   */
  static isValidPan(pan: string): boolean {
    return /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan);
  }
}

import * as fs from 'fs';
import * as path from 'path';
import * as unzipper from 'unzipper';
import { Logger } from '@nestjs/common';

export interface ExtractedFile {
  /** Original filename (including nested path inside the ZIP) */
  filename: string;
  /** Absolute path to the extracted file on disk */
  filePath: string;
}

/**
 * Extracts a ZIP buffer to a temporary directory and returns
 * paths to all PDF files found (at any nesting depth).
 */
export class ZipHandler {
  private static readonly logger = new Logger(ZipHandler.name);

  /**
   * Extracts a ZIP file from a buffer into `destDir`.
   * Returns only `.pdf` files found inside the archive.
   */
  static async extractPdfsFromBuffer(
    zipBuffer: Buffer,
    destDir: string,
  ): Promise<ExtractedFile[]> {
    // Ensure destination exists
    await fs.promises.mkdir(destDir, { recursive: true });

    const pdfFiles: ExtractedFile[] = [];

    const directory = await unzipper.Open.buffer(zipBuffer);

    for (const entry of directory.files) {
      // Skip directories and non-PDF files
      if (entry.type === 'Directory') {
        continue;
      }

      const entryPath = entry.path;

      // Skip hidden files / macOS resource forks
      if (
        entryPath.startsWith('__MACOSX') ||
        path.basename(entryPath).startsWith('.')
      ) {
        continue;
      }

      // Only process PDFs
      if (!entryPath.toLowerCase().endsWith('.pdf')) {
        this.logger.debug(`Skipping non-PDF file: ${entryPath}`);
        continue;
      }

      // Sanitize path to prevent zip-slip attacks
      const sanitizedName = entryPath.replace(/\.\.\//g, '').replace(/^\//, '');
      const outputPath = path.join(destDir, sanitizedName);

      // Ensure parent directory exists
      await fs.promises.mkdir(path.dirname(outputPath), { recursive: true });

      // Extract file
      const content = await entry.buffer();
      await fs.promises.writeFile(outputPath, content);

      pdfFiles.push({
        filename: sanitizedName,
        filePath: outputPath,
      });
    }

    this.logger.log(
      `Extracted ${pdfFiles.length} PDF files from ZIP to ${destDir}`,
    );

    return pdfFiles;
  }

  /**
   * Removes the temporary extraction directory and all contents.
   */
  static async cleanup(dirPath: string): Promise<void> {
    try {
      await fs.promises.rm(dirPath, { recursive: true, force: true });
      this.logger.log(`Cleaned up temp directory: ${dirPath}`);
    } catch (error) {
      this.logger.warn(`Failed to cleanup temp directory ${dirPath}: ${error}`);
    }
  }
}

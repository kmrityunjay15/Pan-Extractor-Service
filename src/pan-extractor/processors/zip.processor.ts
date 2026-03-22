import { Process, Processor } from '@nestjs/bull';
import { Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Job } from 'bull';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { v4 as uuidv4 } from 'uuid';

import { ExtractionJob, JobStatus, PanRecord } from '../entities';
import { ZipHandler, PdfExtractorUtil } from '../utils';

export const QUEUE_NAME = 'pan-extraction';
export const PROCESS_ZIP_JOB = 'process-zip';

export interface ProcessZipPayload {
  jobId: string;
  zipFilePath: string; // Absolute path to uploaded ZIP on disk
  originalFilename: string;
}

@Processor(QUEUE_NAME)
export class ZipProcessor {
  private readonly logger = new Logger(ZipProcessor.name);

  constructor(
    @InjectRepository(ExtractionJob)
    private readonly jobRepository: Repository<ExtractionJob>,

    @InjectRepository(PanRecord)
    private readonly panRecordRepository: Repository<PanRecord>,
  ) {}

  @Process({ name: PROCESS_ZIP_JOB, concurrency: 2 })
  async handleProcessZip(job: Job<ProcessZipPayload>): Promise<void> {
    const { jobId, zipFilePath, originalFilename } = job.data;
    const tempDir = path.join(os.tmpdir(), `pan-extract-${uuidv4()}`);

    this.logger.log(
      `Starting ZIP processing for job ${jobId} (${originalFilename})`,
    );

    try {
      // 1. Mark job as processing
      await this.jobRepository.update(jobId, { status: JobStatus.PROCESSING });

      // 2. Read ZIP from disk
      const zipBuffer = await fs.promises.readFile(zipFilePath);

      // 3. Extract PDFs from ZIP
      const pdfFiles = await ZipHandler.extractPdfsFromBuffer(
        zipBuffer,
        tempDir,
      );

      // 4. Update total PDF count
      await this.jobRepository.update(jobId, { totalPdfs: pdfFiles.length });

      if (pdfFiles.length === 0) {
        this.logger.warn(`No PDF files found in ZIP for job ${jobId}`);
        await this.jobRepository.update(jobId, {
          status: JobStatus.COMPLETED,
          totalPdfs: 0,
          processedPdfs: 0,
        });
        return;
      }

      this.logger.log(
        `Found ${pdfFiles.length} PDFs in ZIP for job ${jobId}`,
      );

      // 5. Process PDFs in batches to avoid overwhelming memory
      const BATCH_SIZE = 50;
      let processedCount = 0;
      const allRecords: Partial<PanRecord>[] = [];

      for (let i = 0; i < pdfFiles.length; i += BATCH_SIZE) {
        const batch = pdfFiles.slice(i, i + BATCH_SIZE);

        const results = await Promise.all(
          batch.map((pdf) =>
            PdfExtractorUtil.extractPan(pdf.filePath, pdf.filename),
          ),
        );

        for (const result of results) {
          allRecords.push({
            jobId,
            panNumber: result.panNumber,
            pdfFilename: result.filename,
          });
        }

        processedCount += batch.length;

        // Update progress
        await this.jobRepository.update(jobId, {
          processedPdfs: processedCount,
        });

        // Report Bull job progress
        const progress = Math.round((processedCount / pdfFiles.length) * 100);
        await job.progress(progress);

        this.logger.debug(
          `Job ${jobId}: Processed ${processedCount}/${pdfFiles.length} PDFs (${progress}%)`,
        );
      }

      // 6. Bulk insert PAN records in chunks (avoid exceeding PG parameter limit)
      const INSERT_CHUNK = 500;
      for (let i = 0; i < allRecords.length; i += INSERT_CHUNK) {
        const chunk = allRecords.slice(i, i + INSERT_CHUNK);
        await this.panRecordRepository
          .createQueryBuilder()
          .insert()
          .into(PanRecord)
          .values(chunk)
          .execute();
      }

      // 7. Mark job as completed
      await this.jobRepository.update(jobId, {
        status: JobStatus.COMPLETED,
        processedPdfs: pdfFiles.length,
      });

      // Log summary
      const uniquePans = new Set(allRecords.map((r) => r.panNumber));
      this.logger.log(
        `Job ${jobId} completed: ${pdfFiles.length} PDFs processed, ${uniquePans.size} unique PAN groups`,
      );
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Job ${jobId} failed: ${errMsg}`,
        error instanceof Error ? error.stack : undefined,
      );

      await this.jobRepository.update(jobId, {
        status: JobStatus.FAILED,
        errorMessage: errMsg,
      });
    } finally {
      // 8. Cleanup: temp extraction directory + uploaded ZIP file
      await ZipHandler.cleanup(tempDir);

      // Remove the uploaded ZIP file from disk
      try {
        await fs.promises.unlink(zipFilePath);
        this.logger.debug(`Removed uploaded ZIP: ${zipFilePath}`);
      } catch {
        this.logger.warn(`Failed to remove uploaded ZIP: ${zipFilePath}`);
      }
    }
  }
}

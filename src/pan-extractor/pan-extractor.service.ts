import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { InjectQueue } from '@nestjs/bull';
import { Queue } from 'bull';

import { ExtractionJob, JobStatus, PanRecord } from './entities';
import { JobStatusDto, PanGroupDto, UploadResponseDto } from './dto';
import {
  QUEUE_NAME,
  PROCESS_ZIP_JOB,
  ProcessZipPayload,
} from './processors/zip.processor';

@Injectable()
export class PanExtractorService {
  private readonly logger = new Logger(PanExtractorService.name);

  constructor(
    @InjectRepository(ExtractionJob)
    private readonly jobRepository: Repository<ExtractionJob>,

    @InjectRepository(PanRecord)
    private readonly panRecordRepository: Repository<PanRecord>,

    @InjectQueue(QUEUE_NAME)
    private readonly extractionQueue: Queue<ProcessZipPayload>,
  ) {}

  /**
   * Accepts a ZIP file (saved to disk by Multer) and enqueues it for async processing.
   */
  async uploadZip(file: Express.Multer.File): Promise<UploadResponseDto> {
    if (!file) {
      throw new BadRequestException('No file uploaded');
    }

    // Validate MIME type (double-check after Multer filter)
    const validTypes = [
      'application/zip',
      'application/x-zip-compressed',
      'application/x-zip',
      'multipart/x-zip',
      'application/octet-stream',
    ];
    if (!validTypes.includes(file.mimetype)) {
      throw new BadRequestException(
        `Invalid file type: ${file.mimetype}. Only ZIP files are accepted.`,
      );
    }

    // 1. Create job record in DB
    const job = this.jobRepository.create({
      originalFilename: file.originalname,
      status: JobStatus.PENDING,
    });
    const savedJob = await this.jobRepository.save(job);

    this.logger.log(
      `Created extraction job ${savedJob.id} for file: ${file.originalname} (${(file.size / 1024 / 1024).toFixed(2)} MB)`,
    );

    // 2. Enqueue processing job with file path (NOT base64 buffer)
    // Multer diskStorage saves the file to tmp/uploads/<uuid>.zip
    const payload: ProcessZipPayload = {
      jobId: savedJob.id,
      zipFilePath: file.path,
      originalFilename: file.originalname,
    };

    await this.extractionQueue.add(PROCESS_ZIP_JOB, payload, {
      attempts: 2,
      backoff: {
        type: 'exponential',
        delay: 5000,
      },
      removeOnComplete: 100,
      removeOnFail: 50,
    });

    this.logger.log(`Enqueued processing job for ${savedJob.id}`);

    return {
      jobId: savedJob.id,
      message: 'ZIP file uploaded successfully. Processing has been queued.',
    };
  }

  /**
   * Returns the current status and results of an extraction job.
   */
  async getJobStatus(jobId: string): Promise<JobStatusDto> {
    const job = await this.jobRepository.findOne({
      where: { id: jobId },
    });

    if (!job) {
      throw new NotFoundException(`Job with ID ${jobId} not found`);
    }

    const result: JobStatusDto = {
      jobId: job.id,
      status: job.status,
      originalFilename: job.originalFilename,
      totalPdfs: job.totalPdfs,
      processedPdfs: job.processedPdfs,
      errorMessage: job.errorMessage,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
    };

    // Only include grouped results if job is completed
    if (job.status === JobStatus.COMPLETED) {
      result.groups = await this.getGroupedResults(jobId);
    }

    return result;
  }

  /**
   * Queries PAN records for a completed job and groups them by PAN number.
   */
  private async getGroupedResults(jobId: string): Promise<PanGroupDto[]> {
    const records = await this.panRecordRepository.find({
      where: { jobId },
      order: { panNumber: 'ASC', pdfFilename: 'ASC' },
    });

    // Group records by PAN number
    const groupMap = new Map<string, string[]>();

    for (const record of records) {
      const existing = groupMap.get(record.panNumber);
      if (existing) {
        existing.push(record.pdfFilename);
      } else {
        groupMap.set(record.panNumber, [record.pdfFilename]);
      }
    }

    // Convert to DTO array
    const groups: PanGroupDto[] = [];
    for (const [panNumber, files] of groupMap) {
      groups.push({ panNumber, files });
    }

    return groups;
  }

  /**
   * Lists all jobs with optional status filter.
   */
  async listJobs(status?: JobStatus): Promise<JobStatusDto[]> {
    const where = status ? { status } : {};
    const jobs = await this.jobRepository.find({
      where,
      order: { createdAt: 'DESC' },
      take: 50,
    });

    return jobs.map((job) => ({
      jobId: job.id,
      status: job.status,
      originalFilename: job.originalFilename,
      totalPdfs: job.totalPdfs,
      processedPdfs: job.processedPdfs,
      errorMessage: job.errorMessage,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
    }));
  }
}

import {
  Controller,
  Post,
  Get,
  Param,
  Query,
  UploadedFile,
  UseInterceptors,
  ParseUUIDPipe,
  HttpStatus,
  HttpCode,
  BadRequestException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import {
  ApiTags,
  ApiOperation,
  ApiConsumes,
  ApiBody,
  ApiResponse,
  ApiParam,
  ApiQuery,
} from '@nestjs/swagger';
import { v4 as uuidv4 } from 'uuid';
import * as path from 'path';

import { PanExtractorService } from './pan-extractor.service';
import { UploadResponseDto, JobStatusDto } from './dto';
import { JobStatus } from './entities';

const UPLOAD_DIR = path.resolve(process.cwd(), 'tmp', 'uploads');

@ApiTags('PAN Extractor')
@Controller('pan-extractor')
export class PanExtractorController {
  constructor(private readonly panExtractorService: PanExtractorService) {}

  @Post('upload')
  @HttpCode(HttpStatus.ACCEPTED)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: diskStorage({
        destination: (_req, _file, cb) => {
          // multer requires the directory to exist; we ensure it at bootstrap
          cb(null, UPLOAD_DIR);
        },
        filename: (_req, file, cb) => {
          const uniqueName = `${uuidv4()}${path.extname(file.originalname)}`;
          cb(null, uniqueName);
        },
      }),
      limits: {
        fileSize: 500 * 1024 * 1024, // 500 MB
      },
      fileFilter: (_req, file, callback) => {
        const validTypes = [
          'application/zip',
          'application/x-zip-compressed',
          'application/x-zip',
          'multipart/x-zip',
          'application/octet-stream', // Some clients send ZIP as octet-stream
        ];
        if (!validTypes.includes(file.mimetype)) {
          return callback(
            new BadRequestException(
              `Invalid file type: ${file.mimetype}. Only ZIP files are accepted.`,
            ),
            false,
          );
        }
        callback(null, true);
      },
    }),
  )
  @ApiOperation({
    summary: 'Upload a ZIP containing PDF files for PAN extraction',
    description:
      'Uploads a ZIP file containing PDF documents. The service will asynchronously extract PAN numbers from each PDF and group them. Returns a job ID for tracking progress.',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: {
          type: 'string',
          format: 'binary',
          description: 'ZIP file containing PDF documents',
        },
      },
      required: ['file'],
    },
  })
  @ApiResponse({
    status: HttpStatus.ACCEPTED,
    description: 'ZIP file accepted and queued for processing',
    type: UploadResponseDto,
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Invalid file type or no file uploaded',
  })
  async uploadZip(
    @UploadedFile() file: Express.Multer.File,
  ): Promise<UploadResponseDto> {
    return this.panExtractorService.uploadZip(file);
  }

  @Get('jobs/:jobId')
  @ApiOperation({
    summary: 'Get extraction job status and results',
    description:
      'Returns the current status of an extraction job. When the job is completed, includes the grouped PAN-to-PDF mapping results.',
  })
  @ApiParam({
    name: 'jobId',
    description: 'UUID of the extraction job',
    example: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Job status and results',
    type: JobStatusDto,
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Job not found',
  })
  async getJobStatus(
    @Param('jobId', new ParseUUIDPipe()) jobId: string,
  ): Promise<JobStatusDto> {
    return this.panExtractorService.getJobStatus(jobId);
  }

  @Get('jobs')
  @ApiOperation({
    summary: 'List all extraction jobs',
    description:
      'Returns a list of recent extraction jobs, optionally filtered by status.',
  })
  @ApiQuery({
    name: 'status',
    required: false,
    enum: JobStatus,
    description: 'Filter jobs by status',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'List of extraction jobs',
    type: [JobStatusDto],
  })
  async listJobs(
    @Query('status') status?: JobStatus,
  ): Promise<JobStatusDto[]> {
    return this.panExtractorService.listJobs(status);
  }
}

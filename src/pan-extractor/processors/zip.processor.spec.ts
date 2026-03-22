import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Job } from 'bull';

import {
  ZipProcessor,
  ProcessZipPayload,
} from './zip.processor';
import {
  ExtractionJob,
  JobStatus,
  PanRecord,
} from '../entities';
import { ZipHandler } from '../utils/zip-handler.util';
import { PdfExtractorUtil } from '../utils/pdf-extractor.util';

// Mock utilities
jest.mock('../utils/zip-handler.util');
jest.mock('../utils/pdf-extractor.util');

// Mock fs.promises for readFile + unlink
jest.mock('fs', () => ({
  ...jest.requireActual('fs'),
  promises: {
    readFile: jest.fn().mockResolvedValue(Buffer.from('fake zip')),
    unlink: jest.fn().mockResolvedValue(undefined),
    mkdir: jest.fn().mockResolvedValue(undefined),
    rm: jest.fn().mockResolvedValue(undefined),
  },
}));

describe('ZipProcessor', () => {
  let processor: ZipProcessor;
  let jobRepository: jest.Mocked<Partial<Repository<ExtractionJob>>>;
  let panRecordRepository: jest.Mocked<Partial<Repository<PanRecord>>>;

  beforeEach(async () => {
    jobRepository = {
      update: jest.fn().mockResolvedValue(undefined),
    };

    const mockQueryBuilder = {
      insert: jest.fn().mockReturnThis(),
      into: jest.fn().mockReturnThis(),
      values: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue(undefined),
    };

    panRecordRepository = {
      createQueryBuilder: jest.fn().mockReturnValue(mockQueryBuilder) as any,
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ZipProcessor,
        {
          provide: getRepositoryToken(ExtractionJob),
          useValue: jobRepository,
        },
        {
          provide: getRepositoryToken(PanRecord),
          useValue: panRecordRepository,
        },
      ],
    }).compile();

    processor = module.get<ZipProcessor>(ZipProcessor);
    jest.clearAllMocks();
  });

  it('should process a ZIP and extract PANs successfully', async () => {
    const payload: ProcessZipPayload = {
      jobId: 'job-123',
      zipFilePath: '/tmp/uploads/test.zip',
      originalFilename: 'test.zip',
    };

    const mockJob = {
      data: payload,
      progress: jest.fn().mockResolvedValue(undefined),
    } as unknown as Job<ProcessZipPayload>;

    // Mock fs.readFile for ZIP
    const fsMock = require('fs');
    fsMock.promises.readFile.mockResolvedValue(Buffer.from('fake zip data'));

    // Mock ZIP extraction
    (ZipHandler.extractPdfsFromBuffer as jest.Mock).mockResolvedValue([
      { filename: 'doc1.pdf', filePath: '/tmp/doc1.pdf' },
      { filename: 'doc2.pdf', filePath: '/tmp/doc2.pdf' },
      { filename: 'doc3.pdf', filePath: '/tmp/doc3.pdf' },
    ]);

    // Mock PDF extraction
    (PdfExtractorUtil.extractPan as jest.Mock)
      .mockResolvedValueOnce({ filename: 'doc1.pdf', panNumber: 'ABCDE1234F' })
      .mockResolvedValueOnce({ filename: 'doc2.pdf', panNumber: 'ABCDE1234F' })
      .mockResolvedValueOnce({
        filename: 'doc3.pdf',
        panNumber: 'XYZAB9876C',
      });

    // Mock cleanup
    (ZipHandler.cleanup as jest.Mock).mockResolvedValue(undefined);

    await processor.handleProcessZip(mockJob);

    // Should have marked job as processing
    expect(jobRepository.update).toHaveBeenCalledWith('job-123', {
      status: JobStatus.PROCESSING,
    });

    // Should have updated total PDFs
    expect(jobRepository.update).toHaveBeenCalledWith('job-123', {
      totalPdfs: 3,
    });

    // Should have marked job as completed
    expect(jobRepository.update).toHaveBeenCalledWith('job-123', {
      status: JobStatus.COMPLETED,
      processedPdfs: 3,
    });

    // Should have inserted PAN records
    expect(panRecordRepository.createQueryBuilder).toHaveBeenCalled();

    // Should have cleaned up temp dir and uploaded ZIP
    expect(ZipHandler.cleanup).toHaveBeenCalled();
    expect(fsMock.promises.unlink).toHaveBeenCalledWith(
      '/tmp/uploads/test.zip',
    );
  });

  it('should handle empty ZIP gracefully', async () => {
    const payload: ProcessZipPayload = {
      jobId: 'job-empty',
      zipFilePath: '/tmp/uploads/empty.zip',
      originalFilename: 'empty.zip',
    };

    const mockJob = {
      data: payload,
      progress: jest.fn().mockResolvedValue(undefined),
    } as unknown as Job<ProcessZipPayload>;

    const fsMock = require('fs');
    fsMock.promises.readFile.mockResolvedValue(Buffer.from('fake'));

    (ZipHandler.extractPdfsFromBuffer as jest.Mock).mockResolvedValue([]);
    (ZipHandler.cleanup as jest.Mock).mockResolvedValue(undefined);

    await processor.handleProcessZip(mockJob);

    expect(jobRepository.update).toHaveBeenCalledWith('job-empty', {
      status: JobStatus.COMPLETED,
      totalPdfs: 0,
      processedPdfs: 0,
    });
  });

  it('should mark job as failed when an error occurs', async () => {
    const payload: ProcessZipPayload = {
      jobId: 'job-fail',
      zipFilePath: '/tmp/uploads/corrupt.zip',
      originalFilename: 'corrupt.zip',
    };

    const mockJob = {
      data: payload,
      progress: jest.fn().mockResolvedValue(undefined),
    } as unknown as Job<ProcessZipPayload>;

    const fsMock = require('fs');
    fsMock.promises.readFile.mockResolvedValue(Buffer.from('corrupt'));

    (ZipHandler.extractPdfsFromBuffer as jest.Mock).mockRejectedValue(
      new Error('Invalid ZIP format'),
    );
    (ZipHandler.cleanup as jest.Mock).mockResolvedValue(undefined);

    await processor.handleProcessZip(mockJob);

    expect(jobRepository.update).toHaveBeenCalledWith('job-fail', {
      status: JobStatus.FAILED,
      errorMessage: 'Invalid ZIP format',
    });

    // Should still cleanup
    expect(ZipHandler.cleanup).toHaveBeenCalled();
  });
});

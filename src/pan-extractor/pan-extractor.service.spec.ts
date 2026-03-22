import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { getQueueToken } from '@nestjs/bull';

import { PanExtractorService } from '../pan-extractor/pan-extractor.service';
import { ExtractionJob, JobStatus, PanRecord } from '../pan-extractor/entities';
import { QUEUE_NAME } from '../pan-extractor/processors/zip.processor';
import { BadRequestException, NotFoundException } from '@nestjs/common';

describe('PanExtractorService', () => {
  let service: PanExtractorService;

  const mockJobRepository = {
    create: jest.fn(),
    save: jest.fn(),
    findOne: jest.fn(),
    find: jest.fn(),
    update: jest.fn(),
  };

  const mockPanRecordRepository = {
    find: jest.fn(),
  };

  const mockQueue = {
    add: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PanExtractorService,
        {
          provide: getRepositoryToken(ExtractionJob),
          useValue: mockJobRepository,
        },
        {
          provide: getRepositoryToken(PanRecord),
          useValue: mockPanRecordRepository,
        },
        {
          provide: getQueueToken(QUEUE_NAME),
          useValue: mockQueue,
        },
      ],
    }).compile();

    service = module.get<PanExtractorService>(PanExtractorService);
    jest.clearAllMocks();
  });

  describe('uploadZip', () => {
    it('should create a job and enqueue processing', async () => {
      const mockFile = {
        path: '/tmp/uploads/abc123.zip',
        originalname: 'documents.zip',
        mimetype: 'application/zip',
        size: 1024,
      } as Express.Multer.File;

      const savedJob = {
        id: 'test-uuid-123',
        originalFilename: 'documents.zip',
        status: JobStatus.PENDING,
      };

      mockJobRepository.create.mockReturnValue(savedJob);
      mockJobRepository.save.mockResolvedValue(savedJob);
      mockQueue.add.mockResolvedValue({});

      const result = await service.uploadZip(mockFile);

      expect(result.jobId).toBe('test-uuid-123');
      expect(result.message).toContain('uploaded successfully');
      expect(mockJobRepository.create).toHaveBeenCalledWith({
        originalFilename: 'documents.zip',
        status: JobStatus.PENDING,
      });
      expect(mockJobRepository.save).toHaveBeenCalled();
      expect(mockQueue.add).toHaveBeenCalledWith(
        'process-zip',
        expect.objectContaining({
          jobId: 'test-uuid-123',
          zipFilePath: '/tmp/uploads/abc123.zip',
          originalFilename: 'documents.zip',
        }),
        expect.any(Object),
      );
    });

    it('should throw BadRequestException when no file is provided', async () => {
      await expect(
        service.uploadZip(null as unknown as Express.Multer.File),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException for invalid MIME type', async () => {
      const mockFile = {
        path: '/tmp/uploads/abc123.pdf',
        originalname: 'document.pdf',
        mimetype: 'application/pdf',
        size: 1024,
      } as Express.Multer.File;

      await expect(service.uploadZip(mockFile)).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  describe('getJobStatus', () => {
    it('should return job status without groups when not completed', async () => {
      const mockJob = {
        id: 'job-1',
        status: JobStatus.PROCESSING,
        originalFilename: 'test.zip',
        totalPdfs: 100,
        processedPdfs: 50,
        errorMessage: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      mockJobRepository.findOne.mockResolvedValue(mockJob);

      const result = await service.getJobStatus('job-1');

      expect(result.jobId).toBe('job-1');
      expect(result.status).toBe(JobStatus.PROCESSING);
      expect(result.processedPdfs).toBe(50);
      expect(result.groups).toBeUndefined();
    });

    it('should return job status with grouped results when completed', async () => {
      const mockJob = {
        id: 'job-2',
        status: JobStatus.COMPLETED,
        originalFilename: 'test.zip',
        totalPdfs: 3,
        processedPdfs: 3,
        errorMessage: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const mockRecords = [
        { panNumber: 'ABCDE1234F', pdfFilename: 'doc1.pdf' },
        { panNumber: 'ABCDE1234F', pdfFilename: 'doc2.pdf' },
        { panNumber: 'XYZAB9876C', pdfFilename: 'doc3.pdf' },
      ];

      mockJobRepository.findOne.mockResolvedValue(mockJob);
      mockPanRecordRepository.find.mockResolvedValue(mockRecords);

      const result = await service.getJobStatus('job-2');

      expect(result.status).toBe(JobStatus.COMPLETED);
      expect(result.groups).toBeDefined();
      expect(result.groups).toHaveLength(2);

      const panGroup1 = result.groups!.find(
        (g) => g.panNumber === 'ABCDE1234F',
      );
      expect(panGroup1).toBeDefined();
      expect(panGroup1!.files).toEqual(['doc1.pdf', 'doc2.pdf']);

      const panGroup2 = result.groups!.find(
        (g) => g.panNumber === 'XYZAB9876C',
      );
      expect(panGroup2).toBeDefined();
      expect(panGroup2!.files).toEqual(['doc3.pdf']);
    });

    it('should throw NotFoundException for unknown job ID', async () => {
      mockJobRepository.findOne.mockResolvedValue(null);

      await expect(service.getJobStatus('nonexistent-id')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('listJobs', () => {
    it('should return all jobs when no status filter', async () => {
      const mockJobs = [
        {
          id: 'job-1',
          status: JobStatus.COMPLETED,
          originalFilename: 'test1.zip',
          totalPdfs: 10,
          processedPdfs: 10,
          errorMessage: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        {
          id: 'job-2',
          status: JobStatus.PROCESSING,
          originalFilename: 'test2.zip',
          totalPdfs: 20,
          processedPdfs: 5,
          errorMessage: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ];

      mockJobRepository.find.mockResolvedValue(mockJobs);

      const result = await service.listJobs();

      expect(result).toHaveLength(2);
      expect(mockJobRepository.find).toHaveBeenCalledWith({
        where: {},
        order: { createdAt: 'DESC' },
        take: 50,
      });
    });

    it('should filter jobs by status', async () => {
      mockJobRepository.find.mockResolvedValue([]);

      await service.listJobs(JobStatus.FAILED);

      expect(mockJobRepository.find).toHaveBeenCalledWith({
        where: { status: JobStatus.FAILED },
        order: { createdAt: 'DESC' },
        take: 50,
      });
    });
  });
});

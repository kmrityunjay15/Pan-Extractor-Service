import { ApiProperty } from '@nestjs/swagger';

export class PanGroupDto {
  @ApiProperty({
    description: 'PAN number extracted from PDFs',
    example: 'ABCDE1234F',
  })
  panNumber: string;

  @ApiProperty({
    description: 'List of PDF filenames associated with this PAN',
    example: ['document1.pdf', 'document2.pdf'],
    type: [String],
  })
  files: string[];
}

export class JobStatusDto {
  @ApiProperty({
    description: 'Job identifier',
    example: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
  })
  jobId: string;

  @ApiProperty({
    description: 'Current status of the extraction job',
    enum: ['pending', 'processing', 'completed', 'failed'],
    example: 'completed',
  })
  status: string;

  @ApiProperty({
    description: 'Original ZIP filename',
    example: 'pan_documents.zip',
  })
  originalFilename: string;

  @ApiProperty({
    description: 'Total number of PDF files found in the ZIP',
    example: 1250,
  })
  totalPdfs: number;

  @ApiProperty({
    description: 'Number of PDFs processed so far',
    example: 1250,
  })
  processedPdfs: number;

  @ApiProperty({
    description: 'Error message if the job failed',
    example: null,
    nullable: true,
  })
  errorMessage: string | null;

  @ApiProperty({
    description: 'Grouped results: PAN number to list of PDF filenames',
    type: [PanGroupDto],
    required: false,
  })
  groups?: PanGroupDto[];

  @ApiProperty({
    description: 'Timestamp when job was created',
    example: '2026-03-18T10:00:00.000Z',
  })
  createdAt: Date;

  @ApiProperty({
    description: 'Timestamp when job was last updated',
    example: '2026-03-18T10:05:00.000Z',
  })
  updatedAt: Date;
}

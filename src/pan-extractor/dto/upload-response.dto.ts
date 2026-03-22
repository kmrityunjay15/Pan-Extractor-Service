import { ApiProperty } from '@nestjs/swagger';

export class UploadResponseDto {
  @ApiProperty({
    description: 'Unique identifier for the extraction job',
    example: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
  })
  jobId: string;

  @ApiProperty({
    description: 'Human-readable message',
    example: 'ZIP file uploaded successfully. Processing has been queued.',
  })
  message: string;
}

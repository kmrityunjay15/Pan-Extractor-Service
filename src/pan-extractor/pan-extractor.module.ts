import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BullModule } from '@nestjs/bull';

import { PanExtractorController } from './pan-extractor.controller';
import { PanExtractorService } from './pan-extractor.service';
import { ZipProcessor, QUEUE_NAME } from './processors/zip.processor';
import { ExtractionJob, PanRecord } from './entities';

@Module({
  imports: [
    TypeOrmModule.forFeature([ExtractionJob, PanRecord]),
    BullModule.registerQueue({
      name: QUEUE_NAME,
      defaultJobOptions: {
        attempts: 2,
        removeOnComplete: 100,
        removeOnFail: 50,
      },
    }),
  ],
  controllers: [PanExtractorController],
  providers: [PanExtractorService, ZipProcessor],
  exports: [PanExtractorService],
})
export class PanExtractorModule {}

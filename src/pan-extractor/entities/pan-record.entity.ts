import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { ExtractionJob } from './extraction-job.entity';

@Entity('pan_records')
@Index(['jobId', 'panNumber'])
export class PanRecord {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'job_id' })
  jobId: string;

  @ManyToOne(() => ExtractionJob, (job) => job.panRecords, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'job_id' })
  job: ExtractionJob;

  @Column({ name: 'pan_number', length: 20 })
  panNumber: string;

  @Column({ name: 'pdf_filename', length: 1024 })
  pdfFilename: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}

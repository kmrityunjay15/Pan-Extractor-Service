import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  OneToMany,
} from 'typeorm';
import { PanRecord } from './pan-record.entity';

export enum JobStatus {
  PENDING = 'pending',
  PROCESSING = 'processing',
  COMPLETED = 'completed',
  FAILED = 'failed',
}

@Entity('extraction_jobs')
export class ExtractionJob {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({
    type: 'varchar',
    length: 20,
    default: JobStatus.PENDING,
  })
  status: JobStatus;

  @Column({ name: 'original_filename', length: 512 })
  originalFilename: string;

  @Column({ name: 'total_pdfs', default: 0 })
  totalPdfs: number;

  @Column({ name: 'processed_pdfs', default: 0 })
  processedPdfs: number;

  @Column({ name: 'error_message', type: 'text', nullable: true })
  errorMessage: string | null;

  @OneToMany(() => PanRecord, (record) => record.job, { cascade: true })
  panRecords: PanRecord[];

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}

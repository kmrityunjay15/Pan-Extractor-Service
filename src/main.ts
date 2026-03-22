import { NestFactory } from '@nestjs/core';
import { ValidationPipe, Logger } from '@nestjs/common';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { WINSTON_MODULE_NEST_PROVIDER } from 'nest-winston';
import * as fs from 'fs';
import * as path from 'path';

import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';

async function ensureDirectories(): Promise<void> {
  const dirs = [
    path.resolve(process.cwd(), 'tmp', 'uploads'),
    path.resolve(process.cwd(), 'logs'),
    path.resolve(process.cwd(), 'input'),
    path.resolve(process.cwd(), 'input', 'processed'),
    path.resolve(process.cwd(), 'output'),
  ];
  for (const dir of dirs) {
    await fs.promises.mkdir(dir, { recursive: true });
  }
}

async function bootstrap() {
  // Ensure required directories exist before NestJS starts
  await ensureDirectories();

  const app = await NestFactory.create(AppModule, {
    bufferLogs: true,
  });

  // Use Winston as the global logger
  app.useLogger(app.get(WINSTON_MODULE_NEST_PROVIDER));

  // Global exception filter (catches Multer errors, etc.)
  app.useGlobalFilters(new AllExceptionsFilter());

  // Global validation pipe
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: {
        enableImplicitConversion: true,
      },
    }),
  );

  // Enable CORS
  app.enableCors();

  // Swagger / OpenAPI documentation
  const config = new DocumentBuilder()
    .setTitle('PAN Extractor Service')
    .setDescription(
      'Service to extract PAN (Permanent Account Number) from PDF documents ' +
        'inside a ZIP archive and group them by PAN number. ' +
        'Upload a ZIP containing thousands of PDFs, and the service will ' +
        'asynchronously process each PDF, extract the PAN, and provide ' +
        'a grouped result via the job status endpoint.',
    )
    .setVersion('1.0.0')
    .addTag(
      'PAN Extractor',
      'Endpoints for uploading ZIPs and retrieving extraction results',
    )
    .build();

  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api/docs', app, document);

  const port = process.env.PORT || 3000;
  await app.listen(port);

  const logger = new Logger('Bootstrap');
  logger.log(`Application running on: http://localhost:${port}`);
  logger.log(`Swagger docs available at: http://localhost:${port}/api/docs`);
}

bootstrap();

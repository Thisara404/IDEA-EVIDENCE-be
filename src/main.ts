import { Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const logger = new Logger('Bootstrap');
  const app = await NestFactory.create(AppModule);

  const configService = app.get(ConfigService);
  const port = configService.get<number>('PORT', 4000);
  const frontendUrl = configService.get<string>('FRONTEND_URL', 'http://localhost:3000');
  const extraOrigins = configService.get<string>('CORS_ORIGINS', '');
  const allowedOrigins = Array.from(
    new Set([
      ...frontendUrl.split(',').map((origin) => origin.trim()),
      ...extraOrigins.split(',').map((origin) => origin.trim()),
      'http://localhost:3000',
      'http://127.0.0.1:3000',
    ].filter(Boolean)),
  );

  app.enableShutdownHooks();
  app.setGlobalPrefix('api/v1');
  app.enableCors({
    origin: allowedOrigins,
    credentials: true,
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: false,
      transform: true,
    }),
  );

  await app.listen(port, '0.0.0.0');
  logger.log(`Idea Evidence NestJS API running on http://0.0.0.0:${port}/api/v1`);
}

bootstrap();

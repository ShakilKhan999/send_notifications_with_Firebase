import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { ValidationPipe } from '@nestjs/common';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableCors();
  app.useGlobalPipes(new ValidationPipe());

  if (process.env.VERCEL === '1') {
    await app.init();
  } else {
    const port = process.env.PORT ?? 3000;
    await app.listen(port);
  }
}

if (process.env.VERCEL !== '1') {
  bootstrap();
}

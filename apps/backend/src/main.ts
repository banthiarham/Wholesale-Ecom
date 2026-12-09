import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { NestExpressApplication } from '@nestjs/platform-express';
import { join } from 'path';
import { AppModule } from './app.module';
import { PrismaExceptionFilter } from './common/filters/prisma-exception.filter';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });
  app.useStaticAssets(join(process.cwd(), 'uploads'), {
    prefix: '/uploads',
    // Express's static file serving (the `send` package) ships an old MIME
    // database that predates `.avif` — a format we save when a bulk-imported
    // product image URL is already AVIF — so it's served as
    // application/octet-stream instead of image/avif otherwise. Left uncorrected,
    // strict consumers (e.g. Next.js Image Optimization in production) can fail
    // to treat these as images even though the bytes on disk are fine.
    setHeaders: (res, filePath) => {
      // Uploaded files are only ever images/PDFs: never let a browser sniff them into something executable.
      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (filePath.toLowerCase().endsWith('.avif')) {
        res.setHeader('Content-Type', 'image/avif');
      }
    },
  });

  // Don't advertise the framework, and add the basic hardening headers to every API response.
  app.disable('x-powered-by');
  app.use((_req: any, res: any, next: () => void) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });
  app.useGlobalFilters(new PrismaExceptionFilter());

  app.setGlobalPrefix('api/v1');
  app.enableCors({
    origin: [
      process.env.FRONTEND_URL || 'http://localhost:3001',
      process.env.ADMIN_URL || 'http://localhost:3002',
    ],
    credentials: true,
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  const config = new DocumentBuilder()
    .setTitle('Wholesale Center API')
    .setDescription(
      '# Wholesale Center — B2B Wholesale E-commerce API\n\n' +
      'This API powers the **Wholesale Center** platform, a full-stack B2B wholesale e-commerce solution built with **NestJS + Prisma + PostgreSQL**.\n\n' +
      '## Phase 1 Modules (Current)\n\n' +
      '- **Authentication** — JWT + Google OAuth, OTP verification, forgot/reset password\n' +
      '- **Users** — CRUD, role/status management, address book\n' +
      '- **Products** — Catalog with search, filters, tier pricing, reviews\n' +
      '- **Categories** — Hierarchical tree with product counts\n' +
      '- **Cart** — Guest session cart + authenticated user cart\n' +
      '- **Orders** — Full lifecycle: Pending → Confirmed → Processing → Shipped → Delivered\n' +
      '- **Payments** — COD payment records and verification\n' +
      '- **Reviews** — Submit, list, delete with auto-calculated product ratings\n' +
      '- **Inventory** — Stock adjustments, reservation, release, logs\n' +
      '- **RFQ** — Request for Quote lifecycle with vendor quotes\n' +
      '- **Vendor Dashboard** — Stats, products, orders, sales analytics\n' +
      '- **Bulk CSV Upload** — Upload orders via CSV\n\n' +
      '## Authentication\n\n' +
      '1. Register → `POST /auth/register`\n' +
      '2. Verify OTP → `POST /auth/verify-otp`\n' +
      '3. Login → `POST /auth/login` (returns JWT token)\n' +
      '4. Use token → `Authorization: Bearer <token>`\n\n' +
      '## Role-Based Access\n\n' +
      '| Role | Permissions |\n' +
      '|------|-------------|\n' +
      '| BUYER | Browse, cart, orders, reviews, addresses |\n' +
      '| VENDOR | Product CRUD (own), order status updates |\n' +
      '| ADMIN | Full access to all resources |\n\n' +
      '## Documentation\n\n' +
      '- **Project README:** See `README.md` in the repository root for full setup, architecture, and roadmap.\n' +
      '- **PRD / Plan:** See `plan.md/plan.md` for detailed requirements and development phases.\n' +
      '- **Docs Index:** See `docs/README.md` for quick navigation.',
    )
    .setVersion('1.0')
    .addBearerAuth()
    .build();
  // Swagger documents every route, including admin ones, and is unauthenticated.
  // That is useful while developing but is not something to publish from a live
  // storefront, so it is served everywhere except production.
  const isProduction = process.env.NODE_ENV === 'production';
  if (!isProduction) {
    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('api/docs', app, document);
  }

  const port = process.env.PORT || 3000;
  await app.listen(port, '0.0.0.0');
  console.log(`Application is running on: http://localhost:${port}/api/v1`);
  if (!isProduction) {
    console.log(`Swagger docs: http://localhost:${port}/api/docs`);
  }
}
bootstrap();

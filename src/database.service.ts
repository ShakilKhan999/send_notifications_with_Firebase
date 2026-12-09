import {
  Injectable,
  OnModuleInit,
  OnModuleDestroy,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Pool } from 'pg';

@Injectable()
export class DatabaseService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DatabaseService.name);
  private pool: Pool;

  constructor(private readonly configService: ConfigService) {
    const connectionString = this.configService.get<string>('DATABASE_URL');
    if (!connectionString) {
      throw new Error('DATABASE_URL environment variable is required');
    }

    const isLocal =
      connectionString.includes('localhost') ||
      connectionString.includes('127.0.0.1');

    this.pool = new Pool({
      connectionString,
      ssl: isLocal ? false : { rejectUnauthorized: false },
    });
  }

  async onModuleInit() {
    try {
      await this.pool.query('SELECT NOW()');
      this.logger.log('Connected to PostgreSQL');
      await this.initializeTables();
    } catch (error) {
      this.logger.error('Failed to connect to PostgreSQL', error);
      throw error;
    }
  }

  async onModuleDestroy() {
    await this.pool.end();
  }

  private async initializeTables() {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS reminders (
        id SERIAL PRIMARY KEY,
        "userId" VARCHAR(255) NOT NULL,
        "appId" VARCHAR(255) NOT NULL,
        "appTitle" VARCHAR(255) NOT NULL,
        token VARCHAR(500) NOT NULL,
        "time" TIMESTAMP NOT NULL,
        "endDate" TIMESTAMP
      );
    `);

    await this.pool.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS reminders_user_app_idx
      ON reminders ("userId", "appId");
    `);

    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS notifications (
        id SERIAL PRIMARY KEY,
        title VARCHAR(255) NOT NULL,
        message TEXT NOT NULL,
        type VARCHAR(50) NOT NULL,
        "isRead" BOOLEAN DEFAULT FALSE,
        "createdAt" TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        "userId" VARCHAR(255),
        data JSONB
      );
    `);

    this.logger.log('PostgreSQL tables verified');
  }

  async query(text: string, params?: unknown[]) {
    return this.pool.query(text, params);
  }
}

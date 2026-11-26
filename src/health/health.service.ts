import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';

export interface HealthResult {
  status: 'up' | 'down';
  components: [
    { name: 'application'; status: 'up' },
    { name: 'database'; status: 'up' | 'down' },
  ];
  timestamp: string;
}

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(private readonly dataSource: DataSource) {}

  async check(): Promise<HealthResult> {
    let databaseStatus: 'up' | 'down' = 'up';
    try {
      await this.dataSource.query('SELECT 1');
    } catch (error: unknown) {
      this.logger.error(
        'Database health check failed',
        error instanceof Error ? error.stack : String(error),
      );
      databaseStatus = 'down';
    }
    return {
      status: databaseStatus,
      components: [
        { name: 'application', status: 'up' },
        { name: 'database', status: databaseStatus },
      ],
      timestamp: new Date().toISOString(),
    };
  }
}

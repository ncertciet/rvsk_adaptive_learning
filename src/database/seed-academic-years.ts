import 'dotenv/config';
import dataSource from './data-source';
import { AcademicYear } from './entities';

async function seedAcademicYears(): Promise<void> {
  const entries = (process.env.ACADEMIC_YEARS ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const separator = entry.indexOf(':');
      const code = separator < 0 ? entry : entry.slice(0, separator).trim();
      const name = separator < 0 ? code : entry.slice(separator + 1).trim();
      if (!/^\d{4}-\d{2}$/.test(code) || !name) {
        throw new Error(
          `Invalid ACADEMIC_YEARS entry "${entry}"; expected code:name`,
        );
      }
      return {
        academic_year_code: code,
        academic_year_name: name,
        is_active: true,
      };
    });

  if (entries.length === 0) {
    throw new Error(
      'Set ACADEMIC_YEARS to comma-separated code:name entries before seeding',
    );
  }

  await dataSource.initialize();
  try {
    await dataSource
      .getRepository(AcademicYear)
      .upsert(entries, ['academic_year_code']);
  } finally {
    await dataSource.destroy();
  }
}

void seedAcademicYears().catch((error: unknown) => {
  console.error(
    error instanceof Error ? error.message : 'Academic-year seed failed',
  );
  process.exitCode = 1;
});

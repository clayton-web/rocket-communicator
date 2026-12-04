import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const migrationPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../prisma/migrations/20260814015900_core_ms_a_tables/migration.sql',
);

describe('Core migration is one additive directory', () => {
  const sql = fs.readFileSync(migrationPath, 'utf8');

  it('creates only the four core tables and does not alter or drop anything', () => {
    expect(sql).not.toMatch(/ALTER\s+TABLE/i);
    expect(sql).not.toMatch(/DROP\s+/i);
    expect(sql).toContain('CREATE TABLE "core_request"');
    expect(sql).toContain('CREATE TABLE "core_execution"');
    expect(sql).toContain('CREATE TABLE "core_usage_record"');
    expect(sql).toContain('CREATE TABLE "core_audit_event"');
    expect(sql).not.toContain('REFERENCES');
  });
});

import { DATABASE_URL_ENV, assertNoCredentialArgs } from './env.js';

export interface HostArgs {
  readonly mode: 'fixture' | 'live';
  readonly once: boolean;
  readonly slots: 1 | 2 | 3;
  readonly workerId: string;
  readonly organizationId: string;
  readonly databaseUrlEnv: string;
  readonly fixtureFile: string | null;
  readonly root: string;
}

export function parseArgs(argv: readonly string[], env: NodeJS.ProcessEnv = process.env): HostArgs {
  assertNoCredentialArgs(argv);
  let mode: 'fixture' | 'live' = 'fixture';
  let once = false;
  let slots: 1 | 2 | 3 = 2;
  let workerId = 'rocket-execution';
  let organizationId = 'org_fixture';
  let workerSet = false;
  let organizationSet = false;
  let databaseUrlEnv = DATABASE_URL_ENV;
  let fixtureFile: string | null = null;
  let root = '';
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = argv[index + 1];
    if (arg === '--fixture') mode = 'fixture';
    else if (arg === '--live') mode = 'live';
    else if (arg === '--once') once = true;
    else if (arg === '--slots') {
      if (next !== '1' && next !== '2' && next !== '3') throw new Error('slot_count');
      slots = Number(next) as 1 | 2 | 3;
      index += 1;
    } else if (arg === '--worker-id' && next) {
      workerId = next;
      workerSet = true;
      index += 1;
    } else if ((arg === '--organization-id' || arg === '--org') && next) {
      organizationId = next;
      organizationSet = true;
      index += 1;
    } else if (arg === '--database-url-env' && next) {
      databaseUrlEnv = next;
      index += 1;
    } else if (arg === '--fixture-file' && next) {
      fixtureFile = next;
      index += 1;
    } else if (arg === '--root' && next) {
      root = next;
      index += 1;
    } else if (arg?.startsWith('--')) {
      throw new Error('execution_host_failed');
    }
  }
  if (!root && env.ROCKET_EXECUTION_ROOT) root = env.ROCKET_EXECUTION_ROOT;
  if (mode === 'live' && !workerSet) throw new Error('worker_id_required');
  if (mode === 'live' && !organizationSet) throw new Error('organization_id_required');
  return { mode, once, slots, workerId, organizationId, databaseUrlEnv, fixtureFile, root };
}

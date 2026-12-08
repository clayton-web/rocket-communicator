/**
 * Expected decision-record identity, read from heading lines only.
 *
 * The parser under test is not used. A heading is `##`…`######` whose title
 * starts with `D` and three digits. The live register must be exactly
 * D001..D<N> with no gap and no duplicate, and N must be at least
 * `EXPECTED_FLOOR_ID`. Raising that floor is a deliberate edit of this constant.
 */
import { readFileSync } from 'node:fs';

/** Highest id on the pinned base. Do not raise this except by an owner-approved edit. */
export const EXPECTED_FLOOR_ID = 'D184';

const RECORD_HEADING = /^(#{2,6})\s+(D\d{3})\b/;

export function formatDecisionId(numeric) {
  return `D${String(numeric).padStart(3, '0')}`;
}

function idNumber(id) {
  return Number(id.slice(1));
}

export function readRegisterHeadingIds(source) {
  const ids = [];
  for (const line of source.split('\n')) {
    const match = RECORD_HEADING.exec(line);
    if (match) ids.push(match[2]);
  }
  return ids;
}

/**
 * @param {string} source
 * @param {string} [floorId]
 * @returns {{
 *   found: string[],
 *   expected: string[],
 *   duplicates: string[],
 *   missing: string[],
 *   unexpected: string[],
 *   highestId: string | null,
 *   ok: boolean,
 *   message: string,
 * }}
 */
export function describeRegisterIdentity(source, floorId = EXPECTED_FLOOR_ID) {
  const found = readRegisterHeadingIds(source);
  const counts = new Map();
  for (const id of found) counts.set(id, (counts.get(id) ?? 0) + 1);
  const duplicates = [...counts.entries()].filter(([, count]) => count > 1).map(([id]) => id);

  const numbers = [...counts.keys()].map(idNumber);
  const highest = numbers.length === 0 ? 0 : Math.max(...numbers);
  const floor = idNumber(floorId);
  const end = Math.max(highest, floor);
  const expected = [];
  for (let number = 1; number <= end; number += 1) expected.push(formatDecisionId(number));
  const expectedSet = new Set(expected);
  const missing = expected.filter((id) => !counts.has(id));
  const unexpected = [...counts.keys()].filter((id) => !expectedSet.has(id));

  const problems = [];
  if (duplicates.length > 0) problems.push(`duplicate ids: ${duplicates.join(', ')}`);
  if (missing.length > 0) problems.push(`missing ids: ${missing.join(', ')}`);
  if (unexpected.length > 0) problems.push(`unexpected ids: ${unexpected.join(', ')}`);
  if (highest < floor) {
    problems.push(`highest id ${formatDecisionId(highest)} is below floor ${floorId}`);
  }

  return {
    found,
    expected,
    duplicates,
    missing,
    unexpected,
    highestId: highest === 0 ? null : formatDecisionId(highest),
    ok: problems.length === 0,
    message: problems.join('; '),
  };
}

/** @param {string} source @param {string} [floorId] */
export function assertRegisterIdentity(source, floorId = EXPECTED_FLOOR_ID) {
  const identity = describeRegisterIdentity(source, floorId);
  if (!identity.ok) {
    throw new Error(`register identity failed: ${identity.message}`);
  }
  return identity;
}

export function assertRegisterIdentityFile(filePath, floorId = EXPECTED_FLOOR_ID) {
  return assertRegisterIdentity(readFileSync(filePath, 'utf8'), floorId);
}

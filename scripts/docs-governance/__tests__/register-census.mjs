/**
 * Counts decision headings in a register file without using the parser under test.
 *
 * A heading is a line `##`…`######` whose title starts with `D` and three digits.
 * The live register's expected size and highest id are this census, so the count
 * tests keep checking that property as records are added.
 */
import { readFileSync } from 'node:fs';

const RECORD_HEADING = /^(#{2,6})\s+(D\d{3})\b/;

export function censusRegisterSource(source) {
  const ids = [];
  for (const line of source.split('\n')) {
    const match = RECORD_HEADING.exec(line);
    if (match) ids.push(match[2]);
  }

  let highestId = null;
  let highestNumber = -1;
  for (const id of ids) {
    const number = Number(id.slice(1));
    if (number > highestNumber) {
      highestNumber = number;
      highestId = id;
    }
  }

  return {
    headingCount: ids.length,
    uniqueCount: new Set(ids).size,
    highestId,
  };
}

export function censusRegisterFile(filePath) {
  return censusRegisterSource(readFileSync(filePath, 'utf8'));
}

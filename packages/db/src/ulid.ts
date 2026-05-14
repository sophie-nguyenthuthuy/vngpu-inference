/**
 * Lightweight ULID (Crockford's base32, 48-bit ms time + 80-bit random).
 *
 * We don't pull in a dependency for a 30-line function. ULIDs are sortable in
 * time order which makes them very pleasant in logs and as primary keys.
 */
import { randomBytes } from 'node:crypto';

const ENCODING = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const ENCODING_LEN = ENCODING.length;
const TIME_LEN = 10;
const RANDOM_LEN = 16;

function encodeTime(now: number, len: number): string {
  let mod: number;
  let str = '';
  for (let i = len; i > 0; i--) {
    mod = now % ENCODING_LEN;
    str = ENCODING[mod] + str;
    now = (now - mod) / ENCODING_LEN;
  }
  return str;
}

function encodeRandom(len: number): string {
  const bytes = randomBytes(len);
  let str = '';
  for (let i = 0; i < len; i++) {
    str += ENCODING[bytes[i]! % ENCODING_LEN];
  }
  return str;
}

export function ulid(now: number = Date.now()): string {
  return encodeTime(now, TIME_LEN) + encodeRandom(RANDOM_LEN);
}

/** Prefixed ULID — `ten_01H...`, easy to grep in logs and recognise in UI. */
export function pulid(prefix: string): string {
  return `${prefix}_${ulid()}`;
}

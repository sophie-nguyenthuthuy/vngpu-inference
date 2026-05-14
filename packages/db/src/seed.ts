/**
 * Dev seed: creates one tenant, one owner user, one API key.
 * Prints the plaintext API key — captured exactly once, here only.
 */
import { randomBytes, scryptSync } from 'node:crypto';
import { getDb, closeDb } from './index.js';
import { tenants, users, apiKeys } from './schema.js';
import { pulid } from './ulid.js';

function argon2id_PLACEHOLDER(input: string): string {
  // Production code uses @node-rs/argon2. For seeding only, we use scrypt so
  // we don't pull a heavy native dep into the seed script. The gateway
  // verifies with argon2id; we will re-hash on first use.
  const salt = randomBytes(16);
  const key = scryptSync(input, salt, 32);
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
}

function generateApiKey(): { plaintext: string; prefix: string; hash: string } {
  const random = randomBytes(24).toString('base64url'); // 32 chars
  const plaintext = `vng_live_${random}`;
  const prefix = plaintext.slice(0, 16); // "vng_live_abcdefg"
  const hash = argon2id_PLACEHOLDER(plaintext);
  return { plaintext, prefix, hash };
}

const db = getDb();

const tenantId = pulid('ten');
await db.insert(tenants).values({
  id: tenantId,
  name: 'Demo Co.',
  billingEmail: 'demo@example.vn',
  creditBalanceVnd: 1_000_000n, // 1M VND of free credits
  monthlyLimitVnd: 10_000_000n,
});

await db.insert(users).values({
  id: pulid('usr'),
  tenantId,
  email: 'owner@example.vn',
  passwordHash: argon2id_PLACEHOLDER('changeme'),
  role: 'owner',
});

const key = generateApiKey();
await db.insert(apiKeys).values({
  id: pulid('key'),
  tenantId,
  name: 'Demo key',
  prefix: key.prefix,
  hash: key.hash,
});

console.log('━'.repeat(72));
console.log('Tenant       :', tenantId);
console.log('Dashboard    : owner@example.vn / changeme');
console.log('API key      :', key.plaintext);
console.log('━'.repeat(72));
console.log('Save the API key now — it will not be shown again.');

await closeDb();

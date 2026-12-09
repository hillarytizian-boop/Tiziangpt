import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';

function migrate(databaseUrl) {
 return spawnSync(process.execPath, ['server/migrate.js'], {encoding:'utf8', env:{...process.env, DATABASE_URL:databaseUrl}, timeout:10000});
}
test('migration reports a missing database URL instead of an empty error', () => {
 const result = migrate('');
 assert.equal(result.status, 1);
 assert.match(result.stderr, /DATABASE_URL is not set/);
});
test('migration rejects malformed URLs without printing credentials', () => {
 const secret = 'do-not-print-this-secret';
 const result = migrate(`invalid-${secret}`);
 assert.equal(result.status, 1);
 assert.match(result.stderr, /not a valid PostgreSQL connection URL/);
 assert.ok(!result.stderr.includes(secret));
});
test('migration gives a useful redacted connection error', () => {
 const secret = 'do-not-print-this-secret';
 const result = migrate(`postgresql://user:${secret}@127.0.0.1:1/db`);
 assert.equal(result.status, 1);
 assert.match(result.stderr, /ECONNREFUSED/);
 assert.ok(!result.stderr.includes(secret));
});

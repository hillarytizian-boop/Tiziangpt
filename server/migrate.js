import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import { pool } from './db.js';

// Never log the connection string or raw driver messages, which can contain secrets.
const safeCodes = new Set(['ECONNREFUSED','ENOTFOUND','ETIMEDOUT','EHOSTUNREACH','ENETUNREACH','ECONNRESET','CERT_HAS_EXPIRED','SELF_SIGNED_CERT_IN_CHAIN','UNABLE_TO_VERIFY_LEAF_SIGNATURE','28P01','28000','3D000','42501','42601','57P03']);
function diagnosticCode(error) {
 const codes = [error?.code, ...(Array.isArray(error?.errors) ? error.errors.map(item => item.code) : [])];
 return codes.find(code => safeCodes.has(code));
}
try {
 if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL_MISSING');
 let url;
 try { url = new URL(process.env.DATABASE_URL); } catch { throw new Error('DATABASE_URL_INVALID'); }
 if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname) throw new Error('DATABASE_URL_INVALID');
 const schema = process.env.DB_SCHEMA;
 if (schema && schema !== 'breymar') throw new Error('DB_SCHEMA_INVALID');
 const sql = await readFile(new URL('../migrations/001_initial.sql', import.meta.url), 'utf8');
 await pool.query(schema === 'breymar' ? `BEGIN; CREATE SCHEMA IF NOT EXISTS breymar; REVOKE ALL ON SCHEMA breymar FROM PUBLIC; SET LOCAL search_path TO breymar, pg_catalog; ${sql} COMMIT;` : sql);
 console.log('Database schema is up to date.');
} catch (error) {
 if (error.message === 'DB_SCHEMA_INVALID') console.error('Migration failed: unsupported DB_SCHEMA.');
 else if (error.message === 'DATABASE_URL_MISSING') console.error('Migration failed: DATABASE_URL is not set. Add the PostgreSQL connection URL to the web service environment.');
 else if (error.message === 'DATABASE_URL_INVALID') console.error('Migration failed: DATABASE_URL is not a valid PostgreSQL connection URL.');
 else {
  const code = diagnosticCode(error);
  console.error(`Migration failed${code ? ` (${code})` : ''}: check PostgreSQL connectivity, credentials, TLS settings and migration permissions. Do not share your database URL.`);
 }
 process.exitCode = 1;
} finally { await pool.end(); }

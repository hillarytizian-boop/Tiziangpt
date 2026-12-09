import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import { pool } from './db.js';
try { await pool.query(await readFile(new URL('../migrations/001_initial.sql', import.meta.url), 'utf8')); console.log('Database schema is up to date.'); } catch (e) { console.error('Migration failed:', e.message); process.exitCode = 1; } finally { await pool.end(); }

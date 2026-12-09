import 'dotenv/config';
import bcrypt from 'bcryptjs';
import {pool, query} from './db.js';
try {
 const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
 const password = process.env.ADMIN_PASSWORD;
 if (!process.env.DATABASE_URL || !email || !password || password.length < 12) throw new Error('Set DATABASE_URL, ADMIN_EMAIL and an ADMIN_PASSWORD of at least 12 characters.');
 const hash = await bcrypt.hash(password,12);
 const result = await query('INSERT INTO admins(email,password_hash) VALUES($1,$2) ON CONFLICT(email) DO NOTHING RETURNING id',[email,hash]);
 console.log(result.rowCount ? 'Administrator created.' : 'Administrator already exists; password was not changed.');
} catch (e) { console.error('Administrator setup failed. Check configuration and database access.'); process.exitCode = 1; } finally { await pool.end(); }

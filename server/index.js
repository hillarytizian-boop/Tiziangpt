import 'dotenv/config';
import jwt from 'jsonwebtoken';
import {Server} from 'socket.io';
import {query} from './db.js';
import {processCallbacks} from './callbacks.js';
import {createApp} from './app.js';
import http from 'node:http';
import bcrypt from 'bcryptjs';

// The long-running callback worker uses a pool directly and is not schema-aware.
if (process.env.DB_SCHEMA) { console.error('DB_SCHEMA is not supported by the standalone callback worker.'); process.exit(1); }
if (!process.env.DATABASE_URL || !process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32 || !process.env.CALLBACK_SECRET || process.env.CALLBACK_SECRET.length < 24) { console.error('DATABASE_URL, a JWT_SECRET of at least 32 characters, and a CALLBACK_SECRET of at least 24 characters are required.'); process.exit(1); }
let io;
const app = createApp({io:{emit:(...args)=>io.emit(...args)}});
const server = http.createServer(app);
io = new Server(server);
io.use((socket,next)=>{try {const origin=socket.handshake.headers.origin; const host=socket.handshake.headers['x-forwarded-host'] || socket.handshake.headers.host; if(origin && new URL(origin).host !== host) throw new Error('Invalid origin'); const cookie=socket.handshake.headers.cookie || ''; const token=cookie.split(';').map(x=>x.trim()).find(x=>x.startsWith('session='))?.slice(8); socket.admin=jwt.verify(decodeURIComponent(token || ''),process.env.JWT_SECRET); const remaining=socket.admin.exp * 1000 - Date.now(); if(remaining <= 0) throw new Error('Expired'); const timer=setTimeout(()=>socket.disconnect(true),remaining); socket.on('disconnect',()=>clearTimeout(timer)); next();} catch {next(new Error('Unauthorized'));}});
async function start(){
 if(process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD) { if(process.env.ADMIN_PASSWORD.length<12) throw new Error('ADMIN_PASSWORD must be at least 12 characters'); const hash=await bcrypt.hash(process.env.ADMIN_PASSWORD,12); await query('INSERT INTO admins(email,password_hash) VALUES($1,$2) ON CONFLICT(email) DO NOTHING',[process.env.ADMIN_EMAIL.trim().toLowerCase(),hash]); }
 server.listen(process.env.PORT||3000,'0.0.0.0',()=>console.log('Breymar listening'));
 processCallbacks(io).catch(e=>console.error('Callback worker error:',e.message)); setInterval(()=>processCallbacks(io).catch(e=>console.error('Callback worker error:',e.message)),30000).unref();
}
start().catch(e=>{console.error('Startup failed:',e.message);process.exit(1)});

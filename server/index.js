import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import {randomUUID, timingSafeEqual} from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import {Server} from 'socket.io';
import {pool, query} from './db.js';
import {validatePayment, callbackFields} from './validation.js';
import {initiate} from './daraja.js';
import {saveCallback, processCallbacks} from './callbacks.js';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

if (!process.env.DATABASE_URL || !process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32 || !process.env.CALLBACK_SECRET || process.env.CALLBACK_SECRET.length < 24) { console.error('DATABASE_URL, a JWT_SECRET of at least 32 characters, and a CALLBACK_SECRET of at least 24 characters are required.'); process.exit(1); }
const app = express(), server = http.createServer(app), io = new Server(server);
if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY));
app.disable('x-powered-by'); app.use(helmet({contentSecurityPolicy:{directives:{defaultSrc:["'self'"],scriptSrc:["'self'"],styleSrc:["'self'","'unsafe-inline'",'https://fonts.googleapis.com'],fontSrc:["'self'",'https://fonts.gstatic.com'],imgSrc:["'self'",'data:'],connectSrc:["'self'",'wss:',...(process.env.NODE_ENV === 'production' ? [] : ['ws:'])],upgradeInsecureRequests:process.env.NODE_ENV === 'production' ? [] : null}}})); app.use(express.json({limit:'32kb'})); app.use(cookieParser());
const cookieOptions = {httpOnly:true, secure:process.env.NODE_ENV === 'production', sameSite:'strict', path:'/', maxAge:8*60*60*1000};
function auth(req,res,next) { try { req.admin = jwt.verify(req.cookies.session, process.env.JWT_SECRET); next(); } catch { res.status(401).json({error:'Please sign in.'}); } }
function asyncRoute(fn) { return (req,res,next) => Promise.resolve(fn(req,res,next)).catch(next); }
const limiter = rateLimit({windowMs:15*60*1000, limit:10, standardHeaders:true, legacyHeaders:false, message:{error:'Too many attempts. Try again later.'}});
app.get('/api/health', asyncRoute(async (_req,res) => { await query('SELECT 1'); res.json({status:'ok'}); }));
app.post('/api/login', limiter, (req,res,next)=>req.get('X-Requested-With') === 'TizianPay' ? next() : res.status(403).json({error:'Invalid request.'}), asyncRoute(async (req,res) => {
 const email = String(req.body.email || '').trim().toLowerCase(); const password = String(req.body.password || '');
 const {rows} = await query('SELECT * FROM admins WHERE email=$1',[email]);
 const valid = rows[0] && await bcrypt.compare(password, rows[0].password_hash);
 if (!valid) return res.status(401).json({error:'Invalid email or password.'});
 const token = jwt.sign({id:rows[0].id,email:rows[0].email},process.env.JWT_SECRET,{expiresIn:'8h'});
 res.cookie('session',token,cookieOptions); await query("INSERT INTO audit_logs(admin_id,action) VALUES($1,'login')",[rows[0].id]); res.json({email:rows[0].email});
}));
app.post('/api/callbacks/mpesa/:secret', rateLimit({windowMs:60000,limit:300,standardHeaders:true,legacyHeaders:false}), asyncRoute(async (req,res) => {
 const actual = Buffer.from(req.params.secret); const expected = Buffer.from(process.env.CALLBACK_SECRET);
 if (actual.length !== expected.length || !timingSafeEqual(actual,expected)) return res.sendStatus(404);
 const allowed = (process.env.CALLBACK_ALLOWED_IPS || '').split(',').map(x=>x.trim()).filter(Boolean);
 if (allowed.length && !allowed.includes(req.ip.replace(/^::ffff:/,''))) return res.sendStatus(403);
 try { callbackFields(req.body); } catch { return res.status(400).json({ResultCode:1,ResultDesc:'Invalid callback'}); }
 await saveCallback(req.body); res.json({ResultCode:0,ResultDesc:'Accepted'}); processCallbacks(io).catch(e=>console.error('Callback worker error:',e.message));
}));
// Browser requests use a custom header; cross-origin scripts cannot set it without an approved preflight.
app.use('/api', auth, (req,res,next) => { if (!['GET','HEAD'].includes(req.method) && req.get('X-Requested-With') !== 'TizianPay') return res.status(403).json({error:'Invalid request.'}); next(); });
app.get('/api/me',(req,res)=>res.json({email:req.admin.email}));
app.post('/api/logout', asyncRoute(async(req,res)=>{ await query("INSERT INTO audit_logs(admin_id,action) VALUES($1,'logout')",[req.admin.id]); res.clearCookie('session',cookieOptions); res.json({ok:true}); }));
app.post('/api/payments', rateLimit({windowMs:60000,limit:20}), asyncRoute(async(req,res)=>{
 let p; try { p=validatePayment(req.body); } catch(e) { return res.status(400).json({error:e.message}); }
 const id=randomUUID();
 const inserted=await query(`INSERT INTO transactions(id,idempotency_key,phone,amount,account_reference,description) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(idempotency_key) DO NOTHING RETURNING *`,[id,p.idempotencyKey,p.phone,p.amount,p.accountReference,p.description]);
 if (!inserted.rowCount) { const existing=await query('SELECT * FROM transactions WHERE idempotency_key=$1',[p.idempotencyKey]); const tx=existing.rows[0]; if (tx.phone!==p.phone || tx.amount!==p.amount || tx.account_reference!==p.accountReference || tx.description!==p.description) return res.status(409).json({error:'Idempotency key already used for a different payment.'}); return res.json({transaction:tx, message:'Existing request. No new prompt was sent.'}); }
 await query("INSERT INTO audit_logs(admin_id,action,details) VALUES($1,'payment_initiated',$2)",[req.admin.id,{transactionId:id}]);
 try {
  const result=await initiate(p);
  if (String(result.ResponseCode) !== '0' || !result.CheckoutRequestID || !result.MerchantRequestID) {
   const updated=await query("UPDATE transactions SET status='failed', result_description=$1, updated_at=now() WHERE id=$2 RETURNING *",[String(result.ResponseDescription || 'Request rejected by Daraja').slice(0,300),id]); io.emit('transaction',updated.rows[0]); return res.status(422).json({transaction:updated.rows[0],error:'Daraja rejected the request.'});
  }
  const updated=await query('UPDATE transactions SET checkout_request_id=$1,merchant_request_id=$2,result_description=$3,updated_at=now() WHERE id=$4 RETURNING *',[result.CheckoutRequestID,result.MerchantRequestID,'Request accepted. Waiting for customer payment.',id]);
  io.emit('transaction',updated.rows[0]); processCallbacks(io).catch(e=>console.error('Callback worker error:',e.message)); return res.status(202).json({transaction:updated.rows[0],message:'STK request accepted. Waiting for payment confirmation.'});
 } catch(e) {
  // The upstream request may have reached Safaricom despite a timeout. Do not retry it or claim failure.
  console.error('Daraja initiation error:', e.message);
  const updated=await query("UPDATE transactions SET result_description='Request outcome unknown. Check Daraja before sending another prompt.',updated_at=now() WHERE id=$1 RETURNING *",[id]); io.emit('transaction',updated.rows[0]); return res.status(502).json({transaction:updated.rows[0],error:'Could not confirm whether Daraja accepted the request. Check Daraja before retrying.'});
 }
}));
app.get('/api/transactions', asyncRoute(async(req,res)=>{
 const values=[], where=[]; const add=(sql,value)=>{values.push(value);where.push(sql.replace('?',`$${values.length}`));};
 if(req.query.search) add('(phone ILIKE ? OR receipt ILIKE ?)',`%${String(req.query.search).slice(0,100)}%`); // replace both placeholders below
 if(where.length && where[0].includes('?')) where[0]=where[0].replace('?',`$${values.length}`);
 if(['pending','success','failed','cancelled'].includes(req.query.status)) add('status = ?',req.query.status);
 if(/^\d{4}-\d{2}-\d{2}$/.test(req.query.from || '')) add("(created_at AT TIME ZONE 'Africa/Nairobi')::date >= ?::date",req.query.from);
 if(/^\d{4}-\d{2}-\d{2}$/.test(req.query.to || '')) add("(created_at AT TIME ZONE 'Africa/Nairobi')::date <= ?::date",req.query.to);
 if(req.query.min && /^\d+$/.test(req.query.min)) add('amount >= ?',Number(req.query.min));
 if(req.query.max && /^\d+$/.test(req.query.max)) add('amount <= ?',Number(req.query.max));
 const clause=where.length ? 'WHERE '+where.join(' AND ') : '';
 const limit=Math.min(Math.max(Number(req.query.limit)||100,1),1000), offset=Math.max(Number(req.query.offset)||0,0);
 const count=await query(`SELECT count(*)::int AS count FROM transactions ${clause}`,values);
 const rows=await query(`SELECT * FROM transactions ${clause} ORDER BY created_at DESC LIMIT $${values.length+1} OFFSET $${values.length+2}`,[...values,limit,offset]); res.json({transactions:rows.rows,total:count.rows[0].count});
}));
app.get('/api/overview', asyncRoute(async(_req,res)=>{
 const stats=await query(`SELECT count(*)::int total, count(*) FILTER(WHERE status='success')::int successful, count(*) FILTER(WHERE status='pending')::int pending, count(*) FILTER(WHERE status='failed')::int failed, count(*) FILTER(WHERE status='cancelled')::int cancelled, coalesce(sum(amount) FILTER(WHERE status='success'),0)::bigint collected, coalesce(sum(amount) FILTER(WHERE status='success' AND (paid_at AT TIME ZONE 'Africa/Nairobi')::date = (now() AT TIME ZONE 'Africa/Nairobi')::date),0)::bigint today, coalesce(sum(amount) FILTER(WHERE status='success' AND (paid_at AT TIME ZONE 'Africa/Nairobi') >= date_trunc('week',now() AT TIME ZONE 'Africa/Nairobi')),0)::bigint week, coalesce(sum(amount) FILTER(WHERE status='success' AND (paid_at AT TIME ZONE 'Africa/Nairobi') >= date_trunc('month',now() AT TIME ZONE 'Africa/Nairobi')),0)::bigint month FROM transactions`);
 const chart=await query(`SELECT to_char(d::date,'YYYY-MM-DD') date, coalesce(sum(t.amount),0)::int amount FROM generate_series((now() AT TIME ZONE 'Africa/Nairobi')::date - 13,(now() AT TIME ZONE 'Africa/Nairobi')::date,'1 day'::interval) d LEFT JOIN transactions t ON (t.paid_at AT TIME ZONE 'Africa/Nairobi')::date=d::date AND t.status='success' GROUP BY d ORDER BY d`);
 res.json({stats:stats.rows[0],chart:chart.rows});
}));
app.get('/api/customers',asyncRoute(async(req,res)=>{ const term=`%${String(req.query.search||'').slice(0,30)}%`; const {rows}=await query(`SELECT phone,count(*)::int attempts,count(*) FILTER(WHERE status='success')::int successful,coalesce(sum(amount) FILTER(WHERE status='success'),0)::bigint total, max(paid_at) FILTER(WHERE status='success') last_payment FROM transactions WHERE phone ILIKE $1 GROUP BY phone ORDER BY max(created_at) DESC LIMIT 500`,[term]); res.json({customers:rows}); }));
app.get('/api/settings',(_req,res)=>res.json({environment:process.env.DARAJA_ENVIRONMENT||'sandbox',configured:!!(process.env.DARAJA_CONSUMER_KEY&&process.env.DARAJA_CONSUMER_SECRET&&process.env.DARAJA_SHORTCODE&&process.env.DARAJA_PASSKEY&&process.env.DARAJA_CALLBACK_URL)}));
app.use('/api',(_req,res)=>res.status(404).json({error:'Not found'}));
app.use(express.static(path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../dist')));
app.get('*',(_req,res)=>res.sendFile(path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../dist/index.html')));
app.use((err,req,res,_next)=>{ console.error('Request error:',err.message); if(!res.headersSent) res.status(500).json({error:'Something went wrong. Please try again.'}); });
io.use((socket,next)=>{try {const origin=socket.handshake.headers.origin; const host=socket.handshake.headers['x-forwarded-host'] || socket.handshake.headers.host; if(origin && new URL(origin).host !== host) throw new Error('Invalid origin'); const cookie=socket.handshake.headers.cookie || ''; const token=cookie.split(';').map(x=>x.trim()).find(x=>x.startsWith('session='))?.slice(8); socket.admin=jwt.verify(decodeURIComponent(token || ''),process.env.JWT_SECRET); const remaining=socket.admin.exp * 1000 - Date.now(); if(remaining <= 0) throw new Error('Expired'); const timer=setTimeout(()=>socket.disconnect(true),remaining); socket.on('disconnect',()=>clearTimeout(timer)); next();} catch {next(new Error('Unauthorized'));}});
async function start(){
 if(process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD) { if(process.env.ADMIN_PASSWORD.length<12) throw new Error('ADMIN_PASSWORD must be at least 12 characters'); const hash=await bcrypt.hash(process.env.ADMIN_PASSWORD,12); await query('INSERT INTO admins(email,password_hash) VALUES($1,$2) ON CONFLICT(email) DO NOTHING',[process.env.ADMIN_EMAIL.trim().toLowerCase(),hash]); }
 server.listen(process.env.PORT||3000,'0.0.0.0',()=>console.log('Tizian Pay listening'));
 processCallbacks(io).catch(e=>console.error('Callback worker error:',e.message)); setInterval(()=>processCallbacks(io).catch(e=>console.error('Callback worker error:',e.message)),30000).unref();
}
start().catch(e=>{console.error('Startup failed:',e.message);process.exit(1)});

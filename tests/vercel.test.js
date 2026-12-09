import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import jwt from 'jsonwebtoken';
import {createApp} from '../server/app.js';

test('serverless mode refuses sign-in, STK, and callback requests', async () => {
 const old = {...process.env};
 process.env.JWT_SECRET = 'a'.repeat(32); process.env.CALLBACK_SECRET = 'b'.repeat(32);
 const server = http.createServer(createApp({serverless:true}));
 await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
 try {
  const base=`http://127.0.0.1:${server.address().port}`;
  const token=jwt.sign({id:1,email:'admin@example.com'},process.env.JWT_SECRET,{expiresIn:'1h'});
  const login=await fetch(`${base}/api/login`,{method:'POST',headers:{'x-requested-with':'Breymar','content-type':'application/json'},body:'{}'});
  assert.equal(login.status,503);
  const payment=await fetch(`${base}/api/payments`,{method:'POST',headers:{cookie:`session=${token}`,'x-requested-with':'Breymar','content-type':'application/json'},body:'{}'});
  assert.equal(payment.status,503); assert.match((await payment.json()).error,/disabled/);
  const callback=await fetch(`${base}/api/callbacks/mpesa/${process.env.CALLBACK_SECRET}`,{method:'POST',headers:{'content-type':'application/json'},body:'{}'});
  assert.equal(callback.status,503);
 } finally { await new Promise(resolve=>server.close(resolve)); process.env.JWT_SECRET=old.JWT_SECRET; process.env.CALLBACK_SECRET=old.CALLBACK_SECRET; }
});

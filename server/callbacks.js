import {createHash} from 'node:crypto';
import {pool} from './db.js';
import {callbackFields, parseMpesaDate} from './validation.js';
import {queryStk} from './daraja.js';
export async function saveCallback(body) {
 const c = callbackFields(body);
 // Persist only expected Daraja fields, never arbitrary callback properties.
 const clean = {Body:{stkCallback:{CheckoutRequestID:c.checkoutId, MerchantRequestID:c.merchantId, ResultCode:c.code, ResultDesc:c.description, CallbackMetadata:{Item:['Amount','MpesaReceiptNumber','PhoneNumber','TransactionDate'].filter(name=>c.metadata[name] !== undefined).map(name=>({Name:name,Value:c.metadata[name]}))}}}};
 const hash = createHash('sha256').update(JSON.stringify(clean)).digest('hex');
 await pool.query('INSERT INTO callback_events(checkout_request_id,payload,payload_hash) VALUES($1,$2,$3) ON CONFLICT(payload_hash) DO NOTHING', [c.checkoutId, clean, hash]);
}
export function verifiedResult(c, tx, verified) {
 if (c.checkoutId !== tx.checkout_request_id || c.merchantId !== tx.merchant_request_id) throw new Error('Request identifier mismatch');
 if (verified.ResultCode === undefined || Number(verified.ResultCode) !== c.code) throw new Error('Daraja result not yet verified');
 const status = c.code === 0 ? 'success' : c.code === 1032 ? 'cancelled' : 'failed';
 let receipt = null, paidAt = null;
 if (status === 'success') {
  receipt = String(c.metadata.MpesaReceiptNumber || ''); paidAt = parseMpesaDate(c.metadata.TransactionDate);
  if (!/^[A-Za-z0-9]{6,30}$/.test(receipt) || Number(c.metadata.Amount) !== tx.amount || String(c.metadata.PhoneNumber) !== tx.phone || !paidAt) throw new Error('Success metadata does not match the original request');
 }
 return {status, receipt, paidAt};
}
let working = false;
export async function processCallbacks(io) {
 if (working) return; working = true;
 try {
  const {rows} = await pool.query('SELECT * FROM callback_events WHERE processed_at IS NULL AND next_attempt_at <= now() ORDER BY id LIMIT 30');
  for (const event of rows) {
   try {
    const c = callbackFields(event.payload);
    const found = await pool.query('SELECT * FROM transactions WHERE checkout_request_id=$1', [c.checkoutId]);
    const tx = found.rows[0];
    if (!tx) throw new Error('Transaction not available yet');
    if (tx.status !== 'pending') { await pool.query('UPDATE callback_events SET processed_at=now() WHERE id=$1',[event.id]); continue; }
    // A secret callback URL is not a signature. Independently verify the result with Daraja before changing status.
    const verified = await queryStk(c.checkoutId);
    const {status, receipt, paidAt} = verifiedResult(c, tx, verified);
    const client = await pool.connect(); let updated;
    try {
     await client.query('BEGIN');
     updated = await client.query(`UPDATE transactions SET status=$1, receipt=$2, paid_at=$3, result_code=$4, result_description=$5, updated_at=now() WHERE id=$6 AND status='pending' RETURNING *`, [status,receipt,paidAt,c.code,c.description.slice(0,300),tx.id]);
     await client.query('UPDATE callback_events SET processed_at=now() WHERE id=$1',[event.id]);
     if (updated.rowCount) await client.query("INSERT INTO audit_logs(action,details) VALUES('payment_result',$1)", [{transactionId:tx.id,status,code:c.code}]);
     await client.query('COMMIT');
    } catch(e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
    if (updated.rowCount) io.emit('transaction', updated.rows[0]);
   } catch (e) {
    // Retry with a bounded delay. Never print callback payloads or secrets.
    console.warn('Callback processing deferred:', e.message);
    await pool.query("UPDATE callback_events SET attempts=attempts+1, next_attempt_at=now() + interval '2 minutes' WHERE id=$1",[event.id]);
   }
  }
 } finally { working = false; }
}

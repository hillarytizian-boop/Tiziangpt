const bases = {sandbox:'https://sandbox.safaricom.co.ke', production:'https://api.safaricom.co.ke'};
let tokenCache;
export function timestamp(date = new Date()) {
 const parts = new Intl.DateTimeFormat('en-GB', {timeZone:'Africa/Nairobi',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(date);
 const get = key => parts.find(p => p.type === key).value;
 return `${get('year')}${get('month')}${get('day')}${get('hour')}${get('minute')}${get('second')}`;
}
function config() {
 const environment = process.env.DARAJA_ENVIRONMENT || 'sandbox';
 if (!bases[environment]) throw new Error('Invalid Daraja environment');
 for (const key of ['DARAJA_CONSUMER_KEY','DARAJA_CONSUMER_SECRET','DARAJA_SHORTCODE','DARAJA_PASSKEY','DARAJA_CALLBACK_URL']) if (!process.env[key]) throw new Error(`Missing ${key}`);
 if (!['CustomerPayBillOnline','CustomerBuyGoodsOnline'].includes(process.env.DARAJA_TRANSACTION_TYPE || 'CustomerPayBillOnline')) throw new Error('Invalid Daraja transaction type');
 const callback = new URL(process.env.DARAJA_CALLBACK_URL);
 if (callback.protocol !== 'https:' || !process.env.CALLBACK_SECRET || callback.pathname !== `/api/callbacks/mpesa/${process.env.CALLBACK_SECRET}`) throw new Error('Daraja callback must be an HTTPS URL ending in the configured secret path');
 return {base:bases[environment], shortcode:process.env.DARAJA_SHORTCODE, passkey:process.env.DARAJA_PASSKEY, callback:callback.toString()};
}
async function jsonFetch(url, options) {
 const response = await fetch(url, {...options, signal: AbortSignal.timeout(15000)});
 const data = await response.json().catch(() => ({}));
 if (!response.ok) { const error = new Error(`Daraja request failed (HTTP ${response.status})`); error.status = response.status; error.darajaCode = data.errorCode; throw error; }
 return data;
}
export async function getToken() {
 const c = config();
 if (tokenCache && tokenCache.until > Date.now()) return tokenCache.token;
 const credentials = Buffer.from(`${process.env.DARAJA_CONSUMER_KEY}:${process.env.DARAJA_CONSUMER_SECRET}`).toString('base64');
 const data = await jsonFetch(`${c.base}/oauth/v1/generate?grant_type=client_credentials`, {headers:{Authorization:`Basic ${credentials}`}});
 if (!data.access_token) throw new Error('Daraja did not return an access token');
 tokenCache = {token:data.access_token, until:Date.now()+Math.max(0, Number(data.expires_in || 3600)-60)*1000};
 return tokenCache.token;
}
async function post(path, body) {
 const c = config();
 const send = async () => jsonFetch(`${c.base}${path}`, {method:'POST', headers:{Authorization:`Bearer ${await getToken()}`, 'Content-Type':'application/json'}, body:JSON.stringify(body)});
 try { return await send(); } catch (error) { if (error.status !== 401) throw error; tokenCache = undefined; return send(); }
}
function authFields(c) { const t = timestamp(); return {BusinessShortCode:c.shortcode, Password:Buffer.from(`${c.shortcode}${c.passkey}${t}`).toString('base64'), Timestamp:t}; }
export async function initiate(payment) {
 const c = config();
 return post('/mpesa/stkpush/v1/processrequest', {...authFields(c), TransactionType:process.env.DARAJA_TRANSACTION_TYPE || 'CustomerPayBillOnline', Amount:payment.amount, PartyA:payment.phone, PartyB:c.shortcode, PhoneNumber:payment.phone, CallBackURL:c.callback, AccountReference:payment.accountReference, TransactionDesc:payment.description});
}
export async function queryStk(checkoutId) { const c = config(); return post('/mpesa/stkpushquery/v1/query', {...authFields(c), CheckoutRequestID:checkoutId}); }

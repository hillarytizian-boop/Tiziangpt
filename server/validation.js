export function normalizePhone(input) {
 const value = String(input ?? '').trim().replace(/[\s()-]/g, '');
 const match = value.match(/^(?:\+?254|0)([17]\d{8})$/);
 if (!match) throw new Error('Enter a valid Kenyan mobile number, for example 0712 345 678.');
 return `254${match[1]}`;
}
export function validatePayment(input) {
 const phone = normalizePhone(input.phone);
 const amount = Number(input.amount);
 if (!Number.isInteger(amount) || amount < 1 || amount > 150000) throw new Error('Amount must be a whole number between KES 1 and KES 150,000.');
 const accountReference = String(input.accountReference || '').trim();
 const description = String(input.description || '').trim();
 if (!/^[A-Za-z0-9 _.-]{1,12}$/.test(accountReference)) throw new Error('Account reference must be 1–12 letters, numbers, spaces or ._-');
 if (!/^[A-Za-z0-9 _.-]{1,13}$/.test(description)) throw new Error('Description must be 1–13 letters, numbers, spaces or ._-');
 if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(input.idempotencyKey || ''))) throw new Error('A valid idempotency key is required.');
 return {phone, amount, accountReference, description, idempotencyKey: input.idempotencyKey};
}
export function callbackFields(body) {
 const cb = body?.Body?.stkCallback;
 if (!cb || typeof cb.CheckoutRequestID !== 'string' || !cb.CheckoutRequestID || cb.CheckoutRequestID.length > 200 || typeof cb.MerchantRequestID !== 'string' || !cb.MerchantRequestID || cb.MerchantRequestID.length > 200 || !Number.isInteger(cb.ResultCode) || typeof cb.ResultDesc !== 'string' || cb.ResultDesc.length > 500) throw new Error('Invalid callback');
 const items = cb.CallbackMetadata?.Item;
 const metadata = {};
 if (Array.isArray(items)) for (const item of items) if (item && ['Amount','MpesaReceiptNumber','PhoneNumber','TransactionDate'].includes(item.Name) && ['string','number'].includes(typeof item.Value)) metadata[item.Name] = item.Value;
 return { checkoutId: cb.CheckoutRequestID, merchantId: cb.MerchantRequestID, code: cb.ResultCode, description: cb.ResultDesc, metadata };
}
export function parseMpesaDate(value) {
 const s = String(value || '');
 if (!/^\d{14}$/.test(s)) return null;
 // Daraja timestamps use East Africa Time (UTC+03:00).
 const iso = `${s.slice(0,4)}-${s.slice(4,6)}-${s.slice(6,8)}T${s.slice(8,10)}:${s.slice(10,12)}:${s.slice(12,14)}+03:00`;
 const d = new Date(iso);
 return Number.isNaN(d.getTime()) ? null : d;
}

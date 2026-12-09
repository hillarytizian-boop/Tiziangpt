CREATE TABLE IF NOT EXISTS admins (id SERIAL PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS transactions (
 id UUID PRIMARY KEY, idempotency_key UUID NOT NULL UNIQUE, phone TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount > 0), account_reference VARCHAR(12) NOT NULL, description VARCHAR(13) NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','success','failed','cancelled')),
 merchant_request_id TEXT, checkout_request_id TEXT UNIQUE, receipt TEXT UNIQUE, result_code INTEGER, result_description TEXT, paid_at TIMESTAMPTZ,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS transactions_created_idx ON transactions(created_at DESC);
CREATE INDEX IF NOT EXISTS transactions_phone_idx ON transactions(phone);
CREATE TABLE IF NOT EXISTS callback_events (id BIGSERIAL PRIMARY KEY, checkout_request_id TEXT NOT NULL, payload JSONB NOT NULL, payload_hash TEXT NOT NULL UNIQUE, processed_at TIMESTAMPTZ, attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(), created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS callback_pending_idx ON callback_events(next_attempt_at) WHERE processed_at IS NULL;
CREATE TABLE IF NOT EXISTS audit_logs (id BIGSERIAL PRIMARY KEY, admin_id INTEGER REFERENCES admins(id), action TEXT NOT NULL, details JSONB NOT NULL DEFAULT '{}', created_at TIMESTAMPTZ NOT NULL DEFAULT now());
-- Keep payment records inaccessible to generic public database roles (including Supabase's API roles).
ALTER TABLE admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE callback_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON admins, transactions, callback_events, audit_logs FROM PUBLIC;

import pg from 'pg';
export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: true } : undefined });

// A transaction-local search path is safe with transaction poolers. Never fall back
// to public if the dedicated schema has not been created or is not accessible.
export async function schemaQuery(database, text, params) {
 const client = await database.connect();
 try {
  await client.query('BEGIN');
  await client.query('SET LOCAL search_path TO breymar, pg_catalog');
  const result = await client.query('SELECT current_schema() AS schema');
  if (result.rows[0]?.schema !== 'breymar') throw new Error('Breymar database schema is unavailable');
  const response = await client.query(text, params);
  await client.query('COMMIT');
  return response;
 } catch (error) {
  await client.query('ROLLBACK').catch(() => {});
  throw error;
 } finally { client.release(); }
}
export const query = (text, params) => {
 if (!process.env.DB_SCHEMA) return pool.query(text, params);
 if (process.env.DB_SCHEMA !== 'breymar') throw new Error('Unsupported DB_SCHEMA');
 return schemaQuery(pool, text, params);
};

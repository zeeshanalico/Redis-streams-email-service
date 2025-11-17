const { Pool } = require('pg');

// Simple Postgres pool wrapper used by the service.
// Keeps the implementation minimal and avoids any non-ASCII characters.
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

pool.on('error', (err) => {
  // Log unexpected errors on idle clients
  // Do not crash the process here; let callers handle query errors.
  // In production you may want to notify/alert on this.
  // Use console to keep this file dependency-free.
  console.error('Unexpected error on idle client', err);
});

async function query(text, params) {
  const start = Date.now();
  try {
    const res = await pool.query(text, params);
    const duration = Date.now() - start;
    console.log('Executed query', { text, duration, rows: res.rowCount });
    return res;
  } catch (error) {
    console.error('Query error', { text, error: error.message });
    throw error;
  }
}

module.exports = { pool, query };

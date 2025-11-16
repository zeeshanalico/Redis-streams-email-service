require('dotenv').config();
const { faker } = require('@faker-js/faker');
const { pool } = require('./db');
const pino = require('pino');
const logger = pino();

async function seed(count = 100) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const text = 'INSERT INTO emails("to", subject, body, status, created_at, updated_at) VALUES ($1, $2, $3, $4, now(), now()) RETURNING id';
    for (let i = 0; i < count; i++) {
      const to = faker.internet.email();
      const subject = faker.lorem.sentence();
      const body = faker.lorem.paragraphs(2);
      const vals = [to, subject, body, 'pending'];
      const res = await client.query(text, vals);
      logger.info({ id: res.rows[0].id, to }, 'inserted email');
    }
    await client.query('COMMIT');
    logger.info({ count }, 'seed complete');
  } catch (err) {
    await client.query('ROLLBACK');
    logger.error({ err }, 'seed failed');
  } finally {
    client.release();
    await pool.end();
  }
}

const n = Number(process.env.SEED_COUNT || 100);
seed(n).catch((e) => {
  logger.error({ e }, 'fatal');
  process.exit(1);
});

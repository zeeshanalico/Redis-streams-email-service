require('dotenv').config();

const { faker } = require('@faker-js/faker');
const { query } = require('./db');

const SEED_COUNT = parseInt(process.env.SEED_COUNT || '100', 10);

async function seed() {
  console.log(`Seeding ${SEED_COUNT} emails...`);

  for (let i = 0; i < SEED_COUNT; i++) {
    const to = faker.internet.email();
    const subject = faker.lorem.sentence();
    const body = faker.lorem.paragraphs(1);

    try {
      await query(
        'INSERT INTO emails ("to", subject, body, status, created_at, updated_at) VALUES ($1, $2, $3, $4, NOW(), NOW())',
        [to, subject, body, 'pending']
      );
    } catch (err) {
      console.error('Insert failed for', to, err.message);
    }

    if ((i + 1) % 20 === 0) process.stdout.write(`.${i + 1}`);
  }

  console.log('\nSeed complete');
  process.exit(0);
}

seed().catch((err) => {
  console.error('Seeding failed:', err);
  process.exit(1);
});

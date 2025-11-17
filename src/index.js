/*
  Email Worker (Express Version)
  - Moves pending rows from Postgres -> Redis Stream
  - Consumes Redis Stream using a Consumer Group
  - Retry using Redis Sorted Set with exponential backoff
  - DLQ after max retries
*/

require("dotenv").config();
const express = require("express");
const Redis = require("ioredis");
const { Pool } = require("pg");
const pino = require("pino");
const { sendEmail } = require("./sendEmail");

const logger = pino({ level: process.env.LOG_LEVEL || "info" });

const app = express();
app.use(express.json());

/* -------------------- Config -------------------- */
const REDIS_STREAM = process.env.REDIS_STREAM || "emails";
const REDIS_RETRY_SET = process.env.REDIS_RETRY_SET || "email_retries";
const REDIS_DLQ = process.env.REDIS_DLQ || "emails:dlq";
const CONSUMER_GROUP = process.env.CONSUMER_GROUP || "email-group";
const CONSUMER_NAME =
  process.env.CONSUMER_NAME ||
  `worker-${Math.random().toString(36).slice(2, 8)}`;

const MAX_RETRIES = Number(process.env.MAX_RETRIES || 5);
const BASE_DELAY_MS = Number(process.env.BASE_DELAY_MS || 5000);

const redis = new Redis(process.env.REDIS_URL);
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

/* -------------------- Create Consumer Group -------------------- */
async function ensureConsumerGroup() {
  try {
    await redis.xgroup(
      "CREATE",
      REDIS_STREAM,
      CONSUMER_GROUP,
      "0",
      "MKSTREAM"
    );
    logger.info("consumer group created");
  } catch (err) {
    if (err.message.includes("BUSYGROUP")) {
      logger.info("consumer group already exists");
    } else {
      logger.error(err, "error creating consumer group");
      throw err;
    }
  }
}

/* -------------------- Move Pending DB Rows -> Redis -------------------- */
async function enqueuePendingEmailsFromDb(limit = 100) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const res = await client.query(
      `
      UPDATE emails 
      SET status='queued', updated_at = NOW()
      WHERE id IN (
        SELECT id FROM emails 
        WHERE status='pending' 
        ORDER BY created_at 
        LIMIT $1 FOR UPDATE SKIP LOCKED
      )
      RETURNING *
      `,
      [limit]
    );

    await client.query("COMMIT");

    const rows = res.rows;
    for (const r of rows) {
      await redis.xadd(
        REDIS_STREAM,
        "*",
        "pg_id",
        String(r.id),
        "to",
        r['to'] || r.to || '',
        "subject",
        r.subject || "",
        "body",
        r.body || "",
        "attempts",
        String(r.attempts || 0)
      );
      logger.info({ id: r.id }, "enqueued into redis stream");
    }

    return rows.length;
  } catch (err) {
    await client.query("ROLLBACK");
    logger.error(err, "enqueue failed");
    return 0;
  } finally {
    client.release();
  }
}

/* -------------------- Helper: Convert Redis Array to Object -------------------- */
function parseFields(array) {
  const obj = {};
  for (let i = 0; i < array.length; i += 2) {
    obj[array[i]] = array[i + 1];
  }
  return obj;
}

/* -------------------- Process One Stream Message -------------------- */
async function processMessage(id, fields) {
  const data = parseFields(fields);
  const pgId = Number(data.pg_id);
  const attempts = Number(data.attempts || 0);

  try {
    await sendEmail({
      to: data.to,
      subject: data.subject,
      text: data.body,
    });

    await pool.query(
      "UPDATE emails SET status=$1, attempts=$2, updated_at=NOW() WHERE id=$3",
      ["sent", attempts + 1, pgId]
    );

    await redis.xack(REDIS_STREAM, CONSUMER_GROUP, id);
    logger.info({ id, pgId }, "email sent & acked");
    return { ok: true };
  } catch (err) {
    logger.error(err, "send failed");

    const nextAttempt = attempts + 1;

    if (nextAttempt >= MAX_RETRIES) {
      // Move to DLQ
      await redis.xadd(
        REDIS_DLQ,
        "*",
        "pg_id",
        String(pgId),
        "to",
        data.to,
        "subject",
        data.subject || "",
        "body",
        data.body || "",
        "attempts",
        String(nextAttempt)
      );

      await pool.query(
        "UPDATE emails SET status=$1, attempts=$2, last_error=$3 WHERE id=$4",
        ["failed", nextAttempt, err.message, pgId]
      );

      await redis.xack(REDIS_STREAM, CONSUMER_GROUP, id);
      logger.info({ pgId }, "moved to DLQ");
      return { ok: false, dlq: true };
    }

    // Retry with exponential backoff
    const delay = Math.pow(2, attempts) * BASE_DELAY_MS;
    const when = Date.now() + delay;

    const payload = JSON.stringify({
      pg_id: pgId,
      to: data.to,
      subject: data.subject,
      body: data.body,
      attempts: nextAttempt,
    });

    await redis.zadd(REDIS_RETRY_SET, when, payload);

    await pool.query(
      "UPDATE emails SET attempts=$1, last_error=$2 WHERE id=$3",
      [nextAttempt, err.message, pgId]
    );

    await redis.xack(REDIS_STREAM, CONSUMER_GROUP, id);
    logger.info({ pgId, delay }, "scheduled retry");
    return { ok: false, retry: true };
  }
}

/* -------------------- Process Stream Until Idle -------------------- */
async function drainAndProcess(timeoutMs = 5000) {
  let idle = 0;
  const idleLimit = 2;

  while (idle < idleLimit) {
    const resp = await redis.xreadgroup(
      "GROUP",
      CONSUMER_GROUP,
      CONSUMER_NAME,
      "BLOCK",
      timeoutMs,
      "COUNT",
      50,
      "STREAMS",
      REDIS_STREAM,
      ">"
    );

    if (!resp) {
      idle++;
      continue;
    }

    idle = 0;

    for (const [, messages] of resp) {
      for (const [id, fields] of messages) {
        await processMessage(id, fields);
      }
    }
  }
}

/* -------------------- Retry Loop -------------------- */
async function retryLoop() {
  while (true) {
    const now = Date.now();
    const items = await redis.zrangebyscore(REDIS_RETRY_SET, 0, now);

    for (const item of items) {
      const obj = JSON.parse(item);
      await redis.xadd(
        REDIS_STREAM,
        "*",
        "pg_id",
        String(obj.pg_id),
        "to",
        obj.to,
        "subject",
        obj.subject || "",
        "body",
        obj.body || "",
        "attempts",
        String(obj.attempts)
      );
      await redis.zrem(REDIS_RETRY_SET, item);
    }

    await new Promise((r) =>
      setTimeout(r, Number(process.env.RETRY_POLL_MS || 5000))
    );
  }
}

/* -------------------- Express Routes -------------------- */
app.get("/health", (req, res) => {
  res.json({ status: "ok" });
});

app.post("/send-now", async (req, res) => {
  try {
    const count = await enqueuePendingEmailsFromDb(
      Number(process.env.ENQUEUE_LIMIT || 100)
    );

    await drainAndProcess(Number(process.env.SEND_NOW_TIMEOUT_MS || 3000));

    res.json({ enqueued: count });
  } catch (err) {
    logger.error(err, "send-now failed");
    res.status(500).json({ error: err.message });
  }
});

/* -------------------- Start Server -------------------- */
async function start() {
  await ensureConsumerGroup();

  retryLoop().catch((err) => logger.error(err, "retry loop crashed"));

  const port = Number(process.env.PORT || 3000);
  app.listen(port, () => logger.info(`server running on port ${port}`));
}

start().catch((err) => {
  logger.error(err, "fatal");
  process.exit(1);
});


require("dotenv").config();

const { Kafka, logLevel } = require("kafkajs");
const pool = require("./db");

const BROKER = process.env.KAFKA_BROKER || "localhost:9092";
const TOPIC = process.env.KAFKA_TOPIC || "users";
const GROUP = process.env.ANALYTICS_READ_GROUP || "analytics-lab8-v1";

const kafka = new Kafka({
  clientId: "analytics-service",
  brokers: [BROKER],
  logLevel: logLevel.ERROR
});

const consumer = kafka.consumer({ groupId: GROUP });

// ---------- Creation du Read Model ----------
async function initReadModel() {
  await pool.query(`
    CREATE SCHEMA IF NOT EXISTS analytics;

    CREATE TABLE IF NOT EXISTS analytics.processed_events (
      event_id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      user_id TEXT NOT NULL,
      occurred_at TIMESTAMPTZ NOT NULL
    );

    CREATE TABLE IF NOT EXISTS analytics.daily_stats (
      day DATE PRIMARY KEY,
      registrations INTEGER NOT NULL DEFAULT 0,
      logins INTEGER NOT NULL DEFAULT 0
    );
  `);

  console.log("Read Model initialise avec succes");
}

// ---------- Traitement des evenements ----------
async function processEvent(event) {
  const result = await pool.query(`
    WITH inserted AS (
      INSERT INTO analytics.processed_events
        (event_id, event_type, user_id, occurred_at)
      VALUES ($1, $2, $3, $4::timestamptz)
      ON CONFLICT (event_id) DO NOTHING
      RETURNING event_type, occurred_at
    )

    INSERT INTO analytics.daily_stats AS stats
      (day, registrations, logins)
    SELECT
      (occurred_at AT TIME ZONE 'UTC')::date,
      CASE WHEN event_type = 'UserRegistered' THEN 1 ELSE 0 END,
      CASE WHEN event_type = 'UserLoggedIn' THEN 1 ELSE 0 END
    FROM inserted

    ON CONFLICT (day) DO UPDATE SET
      registrations = stats.registrations + EXCLUDED.registrations,
      logins = stats.logins + EXCLUDED.logins
  `, [
    event.eventId,
    event.type,
    event.userId,
    event.occurredAt
  ]);

  if (result.rowCount === 0) {
    console.log("Evenement deja traite");
  } else {
    console.log("Evenement traite :", event.type);
  }

  const stats = await pool.query(`
    SELECT * FROM analytics.daily_stats ORDER BY day
  `);

  console.table(stats.rows);
}

// ---------- Consommation Kafka ----------
async function run() {
  await initReadModel();

  await consumer.connect();

  await consumer.subscribe({
    topic: TOPIC,
    fromBeginning: true
  });

  console.log("Consumer Analytics en ecoute sur :", TOPIC);

  await consumer.run({
    eachMessage: async ({ message }) => {
      let event;

      try {
        event = JSON.parse(message.value.toString());
      } catch {
        console.error("Message JSON invalide ignore");
        return;
      }

      if (
        !event ||
        typeof event.eventId !== "string" ||
        typeof event.userId !== "string" ||
        !["UserRegistered", "UserLoggedIn"].includes(event.type) ||
        typeof event.occurredAt !== "string" ||
        !Number.isFinite(Date.parse(event.occurredAt))
      ) {
        console.error("Evenement invalide ou non supporte");
        return;
      }

      await processEvent(event);
    }
  });
}

process.on("SIGINT", async () => {
  await consumer.disconnect();
  await pool.end();
  process.exit(0);
});

run().catch((err) => {
  console.error("Erreur Analytics :", err.message);
  process.exit(1);
});

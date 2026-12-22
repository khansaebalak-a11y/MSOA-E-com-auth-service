
require("dotenv").config();

const express = require("express");
const pool = require("./db");

const app = express();
const PORT = 8090;

app.get("/api/analytics/auth", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        COALESCE(SUM(registrations), 0)::int
          AS total_registrations,
        COALESCE(SUM(logins), 0)::int
          AS total_logins,
        (
          SELECT COUNT(DISTINCT user_id)::int
          FROM analytics.processed_events
        ) AS distinct_users,
        COALESCE(
          json_agg(
            json_build_object(
              'day', day::text,
              'registrations', registrations,
              'logins', logins
            ) ORDER BY day
          ),
          '[]'::json
        ) AS daily
      FROM analytics.daily_stats
    `);

    res.json(result.rows[0]);

  } catch (err) {
    console.error("Erreur Analytics :", err.code);

    res.status(500).json({
      message: "Impossible de recuperer les statistiques"
    });
  }
});

app.listen(PORT, "127.0.0.1", () => {
  console.log(`Analytics API : http://127.0.0.1:${PORT}`);
});

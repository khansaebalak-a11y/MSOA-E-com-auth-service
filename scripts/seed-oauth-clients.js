// LAB9 Problem 4 - OAuth Clients Registration

require("dotenv").config();

const fs = require("fs");
const bcrypt = require("bcryptjs");
const { randomBytes } = require("crypto");

const pool = require("../db");
const { initOAuthTables, SCOPE_RE } = require("../oauth");

// ---------- Clients OAuth : decisions de l'equipe ----------

const CLIENTS = [
  [
    "accounting-client",
    "External accountant",
    "payments:read",
    "payments-service"
  ],
  [
    "inventory-system",
    "Third-party inventory system",
    "inventory:read inventory:write",
    "inventory-service"
  ],
  [
    "supplier-a",
    "Supplier A",
    "catalog:create catalog:update",
    "catalog-service"
  ],
  [
    "supplier-b",
    "Supplier B",
    "catalog:create catalog:update",
    "catalog-service"
  ],
  [
    "partner-noscope",
    "Partner without scopes (tests)",
    "",
    "catalog-service"
  ]
];

// ---------- Noms dans le fichier JSON ----------

const KEYS = {
  "accounting-client": "accounting",
  "inventory-system": "inventory",
  "supplier-a": "supplierA",
  "supplier-b": "supplierB",
  "partner-noscope": "noScope"
};

// ---------- Enregistrement des clients ----------

async function main() {

  await initOAuthTables(pool);

  const out = {
    tokenUrl:
      process.env.OAUTH_TOKEN_URL ||
      "http://localhost:8080/api/auth/oauth/token",

    clients: {},

    wrongSecret: {
      client_id: "supplier-a",
      client_secret: "wrong-secret"
    }
  };

  for (const [clientId, name, scopes, audience] of CLIENTS) {

    // Verification des scopes

    for (const s of scopes.split(" ").filter(Boolean)) {

      if (!SCOPE_RE.test(s)) {
        throw new Error(`Invalid scope name: ${s}`);
      }
    }

    // Generation du secret et hash bcrypt

    const secret = randomBytes(24).toString("base64url");

    const hash = await bcrypt.hash(secret, 10);

    // Enregistrement PostgreSQL

    await pool.query(
      `INSERT INTO oauth_clients
       (client_id, name, secret_hash, allowed_scopes, audience, active)

       VALUES ($1, $2, $3, $4, $5, TRUE)

       ON CONFLICT (client_id) DO UPDATE
       SET name = EXCLUDED.name,
           secret_hash = EXCLUDED.secret_hash,
           allowed_scopes = EXCLUDED.allowed_scopes,
           audience = EXCLUDED.audience,
           active = TRUE`,

      [clientId, name, hash, scopes, audience]
    );

    // Informations pour les tests autorises

    out.clients[KEYS[clientId]] = {
      client_id: clientId,
      client_secret: secret,
      scope: scopes,
      audience
    };
  }

  // ---------- Export JSON ----------

  const json = JSON.stringify(out, null, 2);

  if (process.argv.includes("--stdout")) {

    console.log(json);

  } else {

    fs.writeFileSync(
      "test-clients.json",
      json + "\n",
      { mode: 0o600 }
    );

    console.log(
      `OK: ${CLIENTS.length} clients registered, secrets written to test-clients.json`
    );
  }

  await pool.end();
}

// ---------- Gestion des erreurs ----------

main().catch(async (error) => {

  console.error("Seed failed:", error.message);

  await pool.end().catch(() => {});

  process.exit(1);
});
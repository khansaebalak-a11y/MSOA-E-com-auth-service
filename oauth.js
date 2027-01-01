// LAB9 Problem 4 - OAuth 2.0 Authorization Server
// Grant type: Client Credentials

const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { randomUUID } = require("crypto");

const SCOPE_RE = /^[a-z]+:[a-z]+$/;

// ---------- PostgreSQL : clients OAuth ----------

async function initOAuthTables(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS oauth_clients (
      client_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      secret_hash TEXT NOT NULL,
      allowed_scopes TEXT NOT NULL DEFAULT '',
      audience TEXT NOT NULL,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
}

// ---------- Gestion des scopes ----------

const splitScopes = (value) =>
  String(value || "")
    .split(" ")
    .map((s) => s.trim())
    .filter(Boolean);

// ---------- HTTP Basic Authentication ----------

function readBasicCredentials(header) {
  if (!header || !header.startsWith("Basic ")) {
    return null;
  }

  try {
    const decoded = Buffer.from(
      header.slice(6).trim(),
      "base64"
    ).toString("utf8");

    const i = decoded.indexOf(":");

    if (i <= 0) {
      return null;
    }

    return {
      id: decodeURIComponent(decoded.slice(0, i)),
      secret: decodeURIComponent(decoded.slice(i + 1))
    };

  } catch {
    return null;
  }
}

// ---------- OAuth 2.0 Router ----------

function createOAuthRouter({
  pool,
  privateKey,
  issuer,
  gatewayAudience = "api-gateway",
  expiresIn = 900
}) {
  const router = express.Router();

  // ---------- OAuth Error Format ----------

  const oauthError = (res, status, error, description) => {

    if (status === 401) {
      res.set(
        "WWW-Authenticate",
        'Basic realm="auth-service"'
      );
    }

    return res.status(status).json({
      error,
      error_description: description
    });
  };

  // ---------- Token Endpoint ----------

  router.post(
    "/api/auth/oauth/token",

    express.urlencoded({ extended: false }),

    async (req, res, next) => {

      try {

        res.set("Cache-Control", "no-store");
        res.set("Pragma", "no-cache");

        // 1. Client authentication

        const credentials = readBasicCredentials(
          req.headers.authorization
        );

        if (!credentials) {
          return oauthError(
            res,
            401,
            "invalid_client",
            "Client authentication with HTTP Basic is required"
          );
        }

        // 2. Verify grant type

        const body = req.body || {};

        if (body.grant_type !== "client_credentials") {
          return oauthError(
            res,
            400,
            "unsupported_grant_type",
            "Only client_credentials is supported"
          );
        }

        // 3. Find client in PostgreSQL

        const result = await pool.query(
          `SELECT client_id,
                  secret_hash,
                  allowed_scopes,
                  audience,
                  active
           FROM oauth_clients
           WHERE client_id = $1`,
          [credentials.id]
        );

        const client = result.rows[0];

        const secretOk = client
          ? await bcrypt.compare(
              credentials.secret,
              client.secret_hash
            )
          : false;

        if (!client || !client.active || !secretOk) {
          return oauthError(
            res,
            401,
            "invalid_client",
            "Invalid client credentials"
          );
        }

        // 4. Verify requested scopes

        const allowed = splitScopes(client.allowed_scopes);

        if (
          body.scope !== undefined &&
          typeof body.scope !== "string"
        ) {
          return oauthError(
            res,
            400,
            "invalid_scope",
            "Invalid scope format"
          );
        }

        const requested =
          body.scope === undefined
            ? allowed
            : splitScopes(body.scope);

        const refused = requested.filter(
          (s) => !allowed.includes(s)
        );

        if (refused.length > 0) {
          return oauthError(
            res,
            400,
            "invalid_scope",
            `Scope not allowed for this client: ${refused.join(" ")}`
          );
        }

        const scope = requested.join(" ");

        // 5. Generate RS256 access token

        const accessToken = jwt.sign(
          {
            client_id: client.client_id,
            scope,
            token_use: "client"
          },

          privateKey,

          {
            algorithm: "RS256",
            subject: client.client_id,
            issuer,
            audience: [
              gatewayAudience,
              client.audience
            ],
            expiresIn,
            jwtid: randomUUID()
          }
        );

        console.log(
          `OAuth token issued: client=${client.client_id} scope="${scope}"`
        );

        // 6. OAuth response

        return res.status(200).json({
          access_token: accessToken,
          token_type: "Bearer",
          expires_in: expiresIn,
          scope
        });

      } catch (error) {
        return next(error);
      }
    }
  );

  return router;
}

// ---------- Exports ----------

module.exports = {
  initOAuthTables,
  createOAuthRouter,
  readBasicCredentials,
  splitScopes,
  SCOPE_RE
};
// LAB9 Problem 4 - OAuth 2.0 Unit Tests

const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { generateKeyPairSync } = require("crypto");

const {
  createOAuthRouter,
  readBasicCredentials
} = require("../oauth");

// ---------- RSA keys for tests only ----------

const keys = generateKeyPairSync("rsa", {
  modulusLength: 2048,

  publicKeyEncoding: {
    type: "spki",
    format: "pem"
  },

  privateKeyEncoding: {
    type: "pkcs8",
    format: "pem"
  }
});

// ---------- Fake database ----------

const CLIENTS = {

  "supplier-a": {
    scopes: "catalog:create catalog:update",
    audience: "catalog-service",
    active: true
  },

  "partner-noscope": {
    scopes: "",
    audience: "catalog-service",
    active: true
  },

  "old-partner": {
    scopes: "payments:read",
    audience: "payments-service",
    active: false
  }
};

// ---------- Test server ----------

async function setup(t) {

  const rows = {};

  for (const [id, c] of Object.entries(CLIENTS)) {

    rows[id] = {
      client_id: id,
      secret_hash: await bcrypt.hash(`${id}-secret`, 4),
      allowed_scopes: c.scopes,
      audience: c.audience,
      active: c.active
    };
  }

  const pool = {
    query: async (_sql, [id]) => ({
      rows: rows[id] ? [rows[id]] : []
    })
  };

  const app = express();

  app.use(
    createOAuthRouter({
      pool,
      privateKey: keys.privateKey,
      issuer: "auth-service",
      expiresIn: 900
    })
  );

  const server = app.listen(0);

  t.after(() => server.close());

  const url =
    `http://127.0.0.1:${server.address().port}/api/auth/oauth/token`;

  return async (id, secret, form) => {

    const headers = {
      "Content-Type": "application/x-www-form-urlencoded"
    };

    if (id) {

      headers.Authorization =
        "Basic " +
        Buffer.from(`${id}:${secret}`).toString("base64");
    }

    const r = await fetch(url, {
      method: "POST",
      headers,
      body: new URLSearchParams(form).toString()
    });

    return {
      status: r.status,
      headers: r.headers,
      body: await r.json()
    };
  };
}

// ---------- JWT verification ----------

const verify = (token) =>
  jwt.verify(token, keys.publicKey, {
    algorithms: ["RS256"],
    issuer: "auth-service",
    audience: "catalog-service"
  });

// ---------- Test A : Valid client ----------

test("a. Valid client - RS256 token and 15 minutes lifetime", async (t) => {

  const call = await setup(t);

  const r = await call(
    "supplier-a",
    "supplier-a-secret",
    { grant_type: "client_credentials" }
  );

  assert.equal(r.status, 200);

  assert.equal(
    r.headers.get("cache-control"),
    "no-store"
  );

  assert.equal(r.body.token_type, "Bearer");
  assert.equal(r.body.expires_in, 900);

  assert.equal(
    r.body.scope,
    "catalog:create catalog:update"
  );

  assert.equal(
    jwt.decode(r.body.access_token, {
      complete: true
    }).header.alg,
    "RS256"
  );

  const p = verify(r.body.access_token);

  assert.equal(p.sub, "supplier-a");
  assert.equal(p.client_id, "supplier-a");
  assert.equal(p.token_use, "client");

  assert.deepEqual(
    p.aud,
    ["api-gateway", "catalog-service"]
  );

  assert.equal(p.exp - p.iat, 900);
  assert.equal(p.role, undefined);
  assert.equal(p.email, undefined);

  assert.ok(p.jti);
});

// ---------- Test B : Requested scopes ----------

test("b. Requested subset of scopes is respected", async (t) => {

  const call = await setup(t);

  const r = await call(
    "supplier-a",
    "supplier-a-secret",
    {
      grant_type: "client_credentials",
      scope: "catalog:create"
    }
  );

  assert.equal(r.status, 200);

  assert.equal(
    verify(r.body.access_token).scope,
    "catalog:create"
  );
});

// ---------- Test C : Invalid scope ----------

test("c. Invalid scope - HTTP 400", async (t) => {

  const call = await setup(t);

  const r = await call(
    "supplier-a",
    "supplier-a-secret",
    {
      grant_type: "client_credentials",
      scope: "payments:read"
    }
  );

  assert.equal(r.status, 400);
  assert.equal(r.body.error, "invalid_scope");
});

// ---------- Test D : Invalid client ----------

test("d. Invalid client credentials - HTTP 401", async (t) => {

  const call = await setup(t);

  const invalidClients = [
    ["supplier-a", "wrong"],
    ["nobody", "x"],
    ["old-partner", "old-partner-secret"],
    [null]
  ];

  for (const [id, secret] of invalidClients) {

    const r = await call(
      id,
      secret,
      { grant_type: "client_credentials" }
    );

    assert.equal(r.status, 401);

    assert.equal(
      r.body.error,
      "invalid_client"
    );

    assert.match(
      r.headers.get("www-authenticate"),
      /^Basic/
    );
  }
});

// ---------- Test E : Unsupported grant ----------

test("e. Unsupported grant type - HTTP 400", async (t) => {

  const call = await setup(t);

  const r = await call(
    "supplier-a",
    "supplier-a-secret",
    {
      grant_type: "password",
      username: "a",
      password: "b"
    }
  );

  assert.equal(r.status, 400);

  assert.equal(
    r.body.error,
    "unsupported_grant_type"
  );
});

// ---------- Test F : Client without scope ----------

test("f. Client without scopes gets an empty scope", async (t) => {

  const call = await setup(t);

  const r = await call(
    "partner-noscope",
    "partner-noscope-secret",
    { grant_type: "client_credentials" }
  );

  assert.equal(r.status, 200);

  assert.equal(
    verify(r.body.access_token).scope,
    ""
  );
});

// ---------- Test G : Basic authentication ----------

test("g. Basic header parsing", () => {

  assert.deepEqual(
    readBasicCredentials(
      "Basic " +
      Buffer.from("a:b:c").toString("base64")
    ),
    {
      id: "a",
      secret: "b:c"
    }
  );

  assert.equal(
    readBasicCredentials("Bearer x"),
    null
  );

  assert.equal(
    readBasicCredentials(
      "Basic " +
      Buffer.from("nocolon").toString("base64")
    ),
    null
  );
});
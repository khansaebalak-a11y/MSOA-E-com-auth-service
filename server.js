require("dotenv").config();

const express = require("express");
const cors = require("cors");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const fs = require("fs");

const {
  randomUUID,
  createHash,
  createPrivateKey,
  createPublicKey
} = require("crypto");

const pool = require("./db");
const { publishUserEvent } = require("./events");
const { startRegistryClient } = require("./registry-client");
const { initOAuthTables, createOAuthRouter } = require("./oauth");

// ---------- Configuration ----------

const PORT = process.env.PORT || 8081;

const FRONTEND_URL =
  process.env.FRONTEND_URL || "http://localhost:5173";

const JWT_EXPIRES_IN =
  process.env.JWT_EXPIRES_IN || "1h";

const JWT_ISSUER =
  process.env.JWT_ISSUER || "auth-service";

const JWT_AUDIENCE = (
  process.env.JWT_AUDIENCE ||
  "api-gateway,auth-service,catalog-service,inventory-service,orders-service,payments-service,shipping-service"
)
  .split(",")
  .map((audience) => audience.trim())
  .filter(Boolean);

const JWT_CLOCK_TOLERANCE = Number(
  process.env.JWT_CLOCK_TOLERANCE || "30"
);

const JWT_PRIVATE_KEY_PATH =
  process.env.JWT_PRIVATE_KEY_PATH || "./jwt-private.pem";

const JWT_PUBLIC_KEY_PATH =
  process.env.JWT_PUBLIC_KEY_PATH || "./jwt-public.pem";

const OAUTH_TOKEN_EXPIRES_IN = Number(process.env.OAUTH_TOKEN_EXPIRES_IN || "900");

const LOAD_TEST_ENABLED =
  process.env.LOAD_TEST_ENABLED === "true";

// ---------- LAB9 Problem 2 : RSA Keys ----------

let privateKey;
let publicKey;

try {
  privateKey = createPrivateKey(
    fs.readFileSync(JWT_PRIVATE_KEY_PATH)
  );

  publicKey = createPublicKey(
    fs.readFileSync(JWT_PUBLIC_KEY_PATH)
  );

  if (
    privateKey.asymmetricKeyType !== "rsa" ||
    publicKey.asymmetricKeyType !== "rsa"
  ) {
    throw new Error("Les cles doivent etre de type RSA");
  }

  if (publicKey.asymmetricKeyDetails.modulusLength < 2048) {
    throw new Error("Cle RSA trop courte");
  }

  const derivedPublicKey = createPublicKey(privateKey);

  const derived = derivedPublicKey.export({
    type: "spki",
    format: "der"
  });

  const configured = publicKey.export({
    type: "spki",
    format: "der"
  });

  if (!derived.equals(configured)) {
    throw new Error("Les cles RSA ne correspondent pas");
  }

  if (!JWT_AUDIENCE.includes("auth-service")) {
    throw new Error("Audience auth-service manquante");
  }

  if (
    !Number.isFinite(JWT_CLOCK_TOLERANCE) ||
    JWT_CLOCK_TOLERANCE < 0
  ) {
    throw new Error("Clock tolerance invalide");
  }

  console.log("Cles RSA chargees avec succes");
  console.log("Algorithme JWT : RS256");

} catch (error) {
  console.error(
    "Erreur configuration JWT :",
    error.message
  );

  process.exit(1);
}

// ---------- PostgreSQL ----------

async function initDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'CUSTOMER',
      created_at TEXT NOT NULL
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS revoked_tokens (
      token_hash TEXT PRIMARY KEY,
      expires_at TIMESTAMPTZ NOT NULL
    )
  `);

  await initOAuthTables(pool);

  console.log("PostgreSQL initialise avec succes");
}

// ---------- Helpers ----------

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function findByEmail(email) {
  const result = await pool.query(
    "SELECT * FROM users WHERE lower(email) = lower($1)",
    [email]
  );

  return result.rows[0];
}

async function findById(id) {
  const result = await pool.query(
    "SELECT * FROM users WHERE id = $1",
    [id]
  );

  return result.rows[0];
}

const publicUser = (u) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  role: u.role
});

// ---------- LAB9 Problem 2 : Generation JWT RS256 ----------

const signToken = (u) =>
  jwt.sign(
    {
      sub: String(u.id),
      email: u.email,
      role: u.role,
      token_use: "user"
    },
    privateKey,
    {
      algorithm: "RS256",
      expiresIn: JWT_EXPIRES_IN,
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
      jwtid: randomUUID()
    }
  );

// ---------- LAB9 Problem 2 : Validation JWT RS256 ----------

const verifyToken = (token) => {
  const payload = jwt.verify(token, publicKey, {
    algorithms: ["RS256"],
    issuer: JWT_ISSUER,
    audience: "auth-service",
    clockTolerance: JWT_CLOCK_TOLERANCE
  });

  if (
    !payload ||
    typeof payload.sub !== "string" ||
    !payload.sub ||
    !["CUSTOMER", "ADMIN"].includes(payload.role) ||
    typeof payload.jti !== "string" ||
    !payload.jti ||
    !Number.isFinite(payload.exp)
  ) {
    throw new Error("Claims JWT invalides");
  }

  return payload;
};

// ---------- Extraction du token ----------

const getToken = (req) => {
  const h = req.headers.authorization || "";

  return h.startsWith("Bearer ")
    ? h.slice(7)
    : null;
};

const hashToken = (token) =>
  createHash("sha256")
    .update(token)
    .digest("hex");

const asyncHandler = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

// ---------- Publication Kafka ----------

function emitUserEvent(type, user) {
  Promise.resolve()
    .then(() =>
      publishUserEvent(type, {
        ...publicUser(user),
        created_at: user.created_at
      })
    )
    .catch(() =>
      console.error("Erreur publication Kafka:", type)
    );
}

// ---------- LAB9 Problem 2 (decision 8): standard 401 / 403 responses ----------

const unauthorized = (res, message) =>
  res
    .set("WWW-Authenticate", "Bearer")
    .status(401)
    .json({
      error: "unauthorized",
      message
    });

const forbidden = (res, message) =>
  res.status(403).json({
    error: "forbidden",
    message
  });

// ---------- Middleware authentification ----------

const requireAuth = asyncHandler(async (req, res, next) => {
  const token = getToken(req);

  if (!token) {
    return unauthorized(res, "Non authentifie");
  }

  try {
    req.auth = verifyToken(token);

  } catch {
    return unauthorized(res, "Token invalide ou expire");
  }

  const result = await pool.query(
    "SELECT 1 FROM revoked_tokens WHERE token_hash = $1",
    [hashToken(token)]
  );

  if (result.rowCount > 0) {
    return unauthorized(res, "Token revoque");
  }

  next();
});

// ---------- LAB9 : Autorisation RBAC ----------

const requireRole = (...allowedRoles) =>
  asyncHandler(async (req, res, next) => {
    if (!req.auth) {
      return unauthorized(res, "Non authentifie");
    }

    const user = await findById(req.auth.sub);

    if (!user) {
      return unauthorized(res, "Utilisateur introuvable");
    }

    if (
      !allowedRoles.includes(req.auth.role) ||
      !allowedRoles.includes(user.role)
    ) {
      return forbidden(res, "Permissions insuffisantes");
    }

    next();
  });

// ---------- Application Express ----------

const app = express();

app.use(cors({ origin: FRONTEND_URL }));
app.use(express.json());

// ---------- LAB9 Problem 1 : Health Check ----------

app.get("/health", (req, res) => {
  res.status(200).json({
    status: "UP",
    service: "auth"
  });
});

// ---------- LAB9 Problem 1 : Simulation CPU ----------

function burnCpu(ms) {
  const start = process.cpuUsage();

  let x = 0;

  for (;;) {
    for (let i = 0; i < 10000; i++) {
      x += Math.sqrt(i + (x % 7));
    }

    const used = process.cpuUsage(start);
    const totalCpu = used.user + used.system;

    if (totalCpu >= ms * 1000) {
      return totalCpu / 1000;
    }
  }
}

if (LOAD_TEST_ENABLED) {
  app.get("/internal/load-test/cpu", (req, res) => {
    const ms = Number(req.query.ms);

    if (
      typeof req.query.ms !== "string" ||
      !Number.isFinite(ms) ||
      ms < 1 ||
      ms > 200
    ) {
      return res.status(400).json({
        message: "ms must be between 1 and 200"
      });
    }

    const used = burnCpu(ms);

    res.status(200).json({
      pod: process.env.HOSTNAME || "local",
      cpuMs: Math.round(used)
    });
  });
}

// ---------- LAB9 Problem 4 : OAuth 2.0 ----------
app.use(createOAuthRouter({ pool, privateKey, issuer: JWT_ISSUER, expiresIn: OAUTH_TOKEN_EXPIRES_IN }));

// ---------- Register : Route publique ----------

app.post("/api/auth/register", asyncHandler(async (req, res) => {
  const { name, email, password } = req.body || {};

  if (
    typeof name !== "string" ||
    typeof email !== "string" ||
    typeof password !== "string"
  ) {
    return res.status(400).json({
      message: "Nom, email et mot de passe requis"
    });
  }

  const cleanName = name.trim();
  const cleanEmail = email.trim().toLowerCase();

  if (!cleanName || !cleanEmail || !password) {
    return res.status(400).json({
      message: "Les champs ne doivent pas etre vides"
    });
  }

  if (!EMAIL_REGEX.test(cleanEmail)) {
    return res.status(400).json({
      message: "Format d'email invalide"
    });
  }

  if (
    password.length < 6 ||
    Buffer.byteLength(password, "utf8") > 72
  ) {
    return res.status(400).json({
      message: "Mot de passe invalide"
    });
  }

  if (await findByEmail(cleanEmail)) {
    return res.status(409).json({
      message: "Email deja utilise"
    });
  }

  const user = {
    id: `user-${randomUUID().slice(0, 8)}`,
    name: cleanName,
    email: cleanEmail,
    password_hash: await bcrypt.hash(password, 10),
    role: "CUSTOMER",
    created_at: new Date().toISOString()
  };

  try {
    await pool.query(
      `INSERT INTO users
       (id, name, email, password_hash, role, created_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        user.id,
        user.name,
        user.email,
        user.password_hash,
        user.role,
        user.created_at
      ]
    );

  } catch (error) {
    if (
      error.code === "23505" &&
      error.constraint === "users_email_key"
    ) {
      return res.status(409).json({
        message: "Email deja utilise"
      });
    }

    throw error;
  }

  emitUserEvent("UserRegistered", user);

  res.status(201).json({
    user: publicUser(user)
  });
}));

// ---------- Login : Route publique ----------

app.post("/api/auth/login", asyncHandler(async (req, res) => {
  const { email, password } = req.body || {};

  if (
    typeof email !== "string" ||
    typeof password !== "string" ||
    !email.trim() ||
    !password
  ) {
    return res.status(400).json({
      message: "Email et mot de passe requis"
    });
  }

  const user = await findByEmail(email.trim());

  if (
    !user ||
    !(await bcrypt.compare(password, user.password_hash))
  ) {
    // Login incorrect : reponse conservee selon le leader.
    return res.status(401).json({
      message: "Email ou mot de passe incorrect"
    });
  }

  emitUserEvent("UserLoggedIn", user);

  res.json({
    user: publicUser(user),
    token: signToken(user)
  });
}));

// ---------- Logout protege ----------

app.post(
  "/api/auth/logout",
  requireAuth,
  asyncHandler(async (req, res) => {
    const token = getToken(req);

    await pool.query(
      `INSERT INTO revoked_tokens (token_hash, expires_at)
       VALUES ($1, to_timestamp($2))
       ON CONFLICT (token_hash) DO NOTHING`,
      [hashToken(token), req.auth.exp + JWT_CLOCK_TOLERANCE]
    );

    res.status(200).json({
      success: true
    });
  })
);

// ---------- Profile : Route protegee ----------

app.get(
  "/api/auth/me",
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = await findById(req.auth.sub);

    if (!user) {
      return res.status(404).json({
        message: "Utilisateur introuvable"
      });
    }

    res.json(publicUser(user));
  })
);

// ---------- Route administrateur ----------

app.get(
  "/api/auth/admin/check",
  requireAuth,
  requireRole("ADMIN"),
  (req, res) => {
    res.json({
      message: "Acces administrateur autorise",
      role: req.auth.role
    });
  }
);

// ---------- Gestion des erreurs ----------

app.use((err, req, res, next) => {
  console.error("Erreur Auth:", err.code || err.name);

  if (res.headersSent) {
    return next(err);
  }

  if (err.status === 400) {
    return res.status(400).json({
      message: "Requete invalide"
    });
  }

  res.status(500).json({
    message: "Erreur interne du serveur"
  });
});

// ---------- Demarrage ----------

async function start() {
  await initDatabase();

  app.listen(PORT, () => {
    console.log(`Auth service sur http://localhost:${PORT}`);
    console.log(`JWT issuer : ${JWT_ISSUER}`);
    console.log(`JWT expiration : ${JWT_EXPIRES_IN}`);
    console.log("JWT audiences :", JWT_AUDIENCE);
    console.log("OAuth token endpoint : POST /api/auth/oauth/token (" + OAUTH_TOKEN_EXPIRES_IN + "s)");

    startRegistryClient();
  });
}

start().catch((err) => {
  console.error(
    "Erreur de demarrage:",
    err.message
  );

  process.exit(1);
});
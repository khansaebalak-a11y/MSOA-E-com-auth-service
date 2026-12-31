require("dotenv").config();

const fs = require("fs");
const jwt = require("jsonwebtoken");

const {
  randomUUID,
  generateKeyPairSync
} = require("crypto");

const BASE_URL = "http://localhost:8081/api/auth";

// ---------- Configuration JWT RS256 ----------

const privateKey = fs.readFileSync(
  process.env.JWT_PRIVATE_KEY_PATH || "./jwt-private.pem"
);

const audiences = (
  process.env.JWT_AUDIENCE ||
  "api-gateway,auth-service,catalog-service,inventory-service,orders-service,payments-service,shipping-service"
)
  .split(",")
  .map(a => a.trim())
  .filter(Boolean);

const issuer =
  process.env.JWT_ISSUER || "auth-service";

// ---------- Comptes de test PostgreSQL ----------

const customer = {
  sub: process.env.TEST_CUSTOMER_ID || "user-1",
  email: "demo@msoa.shop",
  role: "CUSTOMER"
};

// ---------- LAB9 P2 fix : decision 14 ----------
// Deuxieme client pour les tests de propriete des commandes.

const otherCustomer = {
  sub: process.env.TEST_OTHER_CUSTOMER_ID,
  email: "other@msoa.shop",
  role: "CUSTOMER"
};

const admin = {
  sub: process.env.TEST_ADMIN_ID || "user-be6e3c9a",
  email: "adminlab9@example.com",
  role: "ADMIN"
};

// Verifier que le deuxieme client possede un ID distinct.

if (
  !otherCustomer.sub ||
  otherCustomer.sub === customer.sub ||
  otherCustomer.sub === admin.sub
) {
  console.error(
    "Configurer un TEST_OTHER_CUSTOMER_ID reel et distinct dans .env"
  );

  process.exit(1);
}

// ---------- Cle RSA non approuvee pour les tests locaux ----------

const wrongKey = generateKeyPairSync("rsa", {
  modulusLength: 2048
}).privateKey;

// ---------- Signature JWT ----------

function sign(
  user,
  key = privateKey,
  audience = audiences,
  expiresIn = "1h"
) {
  return jwt.sign(user, key, {
    algorithm: "RS256",
    issuer,
    audience,
    expiresIn,
    jwtid: randomUUID()
  });
}

// ---------- Generation des six tokens ----------

const tokens = {
  validCustomer: sign(customer),

  otherCustomer: sign(otherCustomer),

  validAdmin: sign(admin),

  expired: sign(
    customer,
    privateKey,
    audiences,
    -120
  ),

  badSignature: sign(
    customer,
    wrongKey
  ),

  wrongAudience: sign(
    customer,
    privateKey,
    "invalid-service"
  )
};

// ---------- Export pour les tests de l'equipe ----------

if (process.argv.includes("--export")) {
  fs.writeFileSync(
    "test-tokens.json",
    JSON.stringify(tokens, null, 2),
    {
      flag: "wx",
      mode: 0o600
    }
  );

  console.log("test-tokens.json generated successfully");

  console.log("Available tokens:");

  console.log(Object.keys(tokens).join(", "));

  console.log("Valid tokens lifetime: 3600 seconds");

  process.exit(0);
}

// ---------- Tests locaux ----------

async function test(name, path, token, expected) {
  const response = await fetch(BASE_URL + path, {
    headers: token
      ? { Authorization: "Bearer " + token }
      : {}
  });

  const body = await response.json();

  let passed = response.status === expected;

  // Decision 8 : verification du format HTTP 401.

  if (expected === 401) {
    passed =
      passed &&
      body.error === "unauthorized" &&
      typeof body.message === "string" &&
      response.headers.get("www-authenticate") === "Bearer";
  }

  // Decision 8 : verification du format HTTP 403.

  if (expected === 403) {
    passed =
      passed &&
      body.error === "forbidden" &&
      typeof body.message === "string";
  }

  console.log(
    name +
    " : HTTP " +
    response.status +
    " | Expected " +
    expected +
    " | " +
    (passed ? "PASS" : "FAIL")
  );

  if (!passed) {
    process.exitCode = 1;
  }
}

// ---------- Execution des tests ----------

async function run() {
  console.log("LAB9 - RS256 Security Tests");
  console.log("---------------------------");

  await test(
    "No token",
    "/me",
    null,
    401
  );

  await test(
    "Bad signature",
    "/me",
    tokens.badSignature,
    401
  );

  await test(
    "Expired token",
    "/me",
    tokens.expired,
    401
  );

  await test(
    "Wrong audience",
    "/me",
    tokens.wrongAudience,
    401
  );

  await test(
    "Valid CUSTOMER",
    "/me",
    tokens.validCustomer,
    200
  );

  await test(
    "Valid other CUSTOMER",
    "/me",
    tokens.otherCustomer,
    200
  );

  await test(
    "Insufficient permissions",
    "/admin/check",
    tokens.validCustomer,
    403
  );

  await test(
    "Other CUSTOMER insufficient permissions",
    "/admin/check",
    tokens.otherCustomer,
    403
  );

  await test(
    "Valid ADMIN",
    "/admin/check",
    tokens.validAdmin,
    200
  );

  console.log("---------------------------");

  if (!process.exitCode) {
    console.log("ALL TESTS PASSED");
  }
}

run().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
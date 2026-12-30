require("dotenv").config();

const fs = require("fs");
const jwt = require("jsonwebtoken");
const {
  randomUUID,
  generateKeyPairSync
} = require("crypto");

const BASE_URL = "http://localhost:8081/api/auth";

const privateKey = fs.readFileSync(
  process.env.JWT_PRIVATE_KEY_PATH || "./jwt-private.pem"
);

const audiences = process.env.JWT_AUDIENCE
  .split(",")
  .map(a => a.trim())
  .filter(Boolean);

const issuer =
  process.env.JWT_ISSUER || "auth-service";

// Comptes de test de la base PostgreSQL locale

const customer = {
  sub: process.env.TEST_CUSTOMER_ID || "user-1",
  email: "demo@msoa.shop",
  role: "CUSTOMER"
};

const admin = {
  sub: process.env.TEST_ADMIN_ID || "user-be6e3c9a",
  email: "adminlab9@example.com",
  role: "ADMIN"
};

// Cle RSA differente pour tester une mauvaise signature

const wrongKey = generateKeyPairSync("rsa", {
  modulusLength: 2048
}).privateKey;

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

// ---------- Generation des tokens ----------

const tokens = {
  validCustomer: sign(customer),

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
if (process.argv.includes("--export")) {
  fs.writeFileSync(
    "test-tokens.json",
    JSON.stringify(tokens, null, 2),
    { flag: "wx", mode: 0o600 }
  );

  console.log("test-tokens.json generated successfully");
  process.exit(0);
}

// ---------- Tests locaux ----------

async function test(name, path, token, expected) {
  const response = await fetch(BASE_URL + path, {
    headers: token
      ? { Authorization: "Bearer " + token }
      : {}
  });

  const passed = response.status === expected;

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
    "Insufficient permissions",
    "/admin/check",
    tokens.validCustomer,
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
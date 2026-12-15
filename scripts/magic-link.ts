import { createMagicToken } from "../worker/lib/crypto";

const authSecret = process.env.AUTH_SECRET;
const baseUrl = (process.env.BASE_URL || "http://localhost:8787").replace(
  /\/+$/,
  "",
);

if (!authSecret) {
  console.error("Missing AUTH_SECRET env var.");
  process.exit(1);
}

const email = (process.env.EMAIL || "").trim().toLowerCase();
if (!email || !email.includes("@")) {
  console.error("Missing EMAIL env var (e.g. EMAIL=you@example.com).");
  process.exit(1);
}

const days = Number(process.env.TTL_DAYS || "30");
const token = await createMagicToken(authSecret, days * 24 * 60 * 60 * 1000, email);
console.log(`${baseUrl}/auth/magic?token=${token}`);

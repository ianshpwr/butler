import bcrypt from "bcryptjs";
import { Pool } from "pg";
import { randomBytes } from "node:crypto";
import { config } from "dotenv";

config({ path: ".env.local" });

const email = process.argv[2];
if (!email) {
  console.error("Usage: node scripts/seed-user.mjs <email>");
  process.exit(1);
}

const password = randomBytes(9).toString("base64url");
const passwordHash = await bcrypt.hash(password, 10);

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
await pool.query(
  `INSERT INTO users (email, password_hash) VALUES ($1, $2)
   ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash`,
  [email, passwordHash]
);
await pool.end();

console.log(`User seeded: ${email}`);
console.log(`Password: ${password}`);

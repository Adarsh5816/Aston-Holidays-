import crypto from "crypto";
import fs from "fs";
import path from "path";
import { createClient } from "@supabase/supabase-js";

function loadEnvLocal() {
  const envPath = path.join(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const idx = line.indexOf("=");
    if (idx <= 0 || line.trim().startsWith("#")) continue;
    const k = line.slice(0, idx).trim();
    const v = line.slice(idx + 1).trim();
    if (!process.env[k]) process.env[k] = v;
  }
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

async function main() {
  loadEnvLocal();
  const [, , emailArg, passwordArg, roleArg = "admin", ...nameParts] = process.argv;
  if (!emailArg || !passwordArg) {
    console.error("Usage: node scripts/create-user.mjs <email> <password> [admin|staff] [Display Name]");
    process.exit(1);
  }

  const email = emailArg.toLowerCase().trim();
  const role = roleArg === "staff" ? "staff" : "admin";
  const name = nameParts.join(" ").trim() || (role === "admin" ? "Aston Admin" : "Aston Staff");
  const id = `usr-${role}-${crypto.createHash("sha256").update(email).digest("hex").slice(0, 8)}`;
  const passwordHash = hashPassword(passwordArg);

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  let syncedSupabase = false;
  if (url && serviceKey) {
    const sb = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
    const { error } = await sb.from("users").upsert(
      {
        id,
        name,
        email,
        role,
        password_hash: passwordHash,
        is_active: true,
        updated_at: new Date().toISOString()
      },
      { onConflict: "email" }
    );
    if (!error) {
      syncedSupabase = true;
      console.log(`Provisioned ${role} user ${email} in Supabase public.users.`);
    } else {
      console.warn("Supabase users upsert warning:", error.message);
    }
  }

  // Also sync hashed user to local data_store.json if present (never plaintext)
  const storePath = path.join(process.cwd(), "data_store.json");
  if (fs.existsSync(storePath)) {
    const data = JSON.parse(fs.readFileSync(storePath, "utf8"));
    if (!Array.isArray(data.users)) data.users = [];
    const idx = data.users.findIndex((u) => String(u.email).toLowerCase() === email);
    const record = { id, name, email, role, passwordHash, isActive: true };
    if (idx >= 0) data.users[idx] = record;
    else data.users.push(record);
    fs.writeFileSync(storePath, JSON.stringify(data, null, 2), "utf8");
    console.log(`Provisioned hashed ${role} user ${email} in local data_store.json.`);
  }

  if (!syncedSupabase) {
    const esc = (s) => s.replace(/'/g, "''");
    console.log("\nTo provision this user in Supabase SQL Editor (after running supabase_schema.sql):");
    console.log(
      `INSERT INTO public.users (id, name, email, role, password_hash, is_active)\nVALUES ('${esc(id)}', '${esc(name)}', '${esc(email)}', '${role}', '${esc(passwordHash)}', true)\nON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name, role = EXCLUDED.role, password_hash = EXCLUDED.password_hash, is_active = true;`
    );
  }
}

main();

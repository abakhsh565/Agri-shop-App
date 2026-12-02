import fs from "node:fs";
import pg from "pg";

const env = {};
for (const line of fs.readFileSync(".env.qa", "utf8").split(/\r?\n/)) {
  const m = /^([A-Z_]+)=(.*)$/.exec(line);
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

const client = new pg.Client({
  host: env.QA_DB_HOST,
  port: Number(env.QA_DB_PORT || 5432),
  user: env.QA_DB_USER,
  password: env.QA_DB_PASS,
  database: "postgres",
  ssl: { rejectUnauthorized: false },
  connectionTimeoutMillis: 15000,
});

await client.connect();
const jobs = await client.query(
  "select jobid, schedule, command, active from cron.job order by jobid",
);
console.log("CRON JOBS");
for (const row of jobs.rows) console.log(row.jobid, row.schedule, row.active, row.command);
const queue = await client.query(
  "select count(*) filter (where sent_at is null and skipped_at is null) as pending, count(*) filter (where skipped_at is not null) as skipped, count(*) filter (where sent_at is not null) as sent, max(created_at) as latest from public.push_deliveries",
);
console.log("QUEUE", queue.rows[0]);
const devices = await client.query(
  "select count(*) as devices, count(distinct user_id) as users from public.push_devices where revoked_at is null",
).catch((e) => ({ rows: [{ error: e.message }] }));
console.log("DEVICES", devices.rows[0]);
await client.end();

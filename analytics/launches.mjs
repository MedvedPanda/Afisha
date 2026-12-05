import {createHash, verify} from 'node:crypto';

export function verifyLaunch(body, botId, now, publicKey) {
  if (!publicKey) return null;
  const params = new URLSearchParams(body);
  if (new Set(params.keys()).size !== params.size) return null;
  const signature = params.get('signature') || '';
  const timestamp = Number(params.get('auth_date'));
  if (!Number.isSafeInteger(timestamp) || timestamp < now - 600 || timestamp > now + 30) return null;
  if (!/^[A-Za-z0-9_-]{86}(?:==)?$/.test(signature)) return null;
  params.delete('hash');
  params.delete('signature');
  params.sort();
  const fields = [...params].map(([key,value])=>key+'='+value);
  const message = Buffer.from([botId+':WebAppData', ...fields].join('\n'));
  if (!verify(null,message,publicKey,Buffer.from(signature,'base64url'))) return null;
  let user;
  try { user=JSON.parse(params.get('user')); } catch { return null; }
  if (!Number.isSafeInteger(user?.id) || user.id<=0 || typeof user.first_name!=='string') return null;
  return {
    key:createHash('sha256').update(message).digest('hex'), id:user.id, time:timestamp,
    name:[user.first_name,user.last_name].filter(x=>typeof x==='string' && x).join(' '),
    username:typeof user.username==='string' ? user.username : null,
  };
}

export function launchStore(db) {
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS launches (
      launch_key TEXT PRIMARY KEY, user_id INTEGER NOT NULL, opened_at INTEGER NOT NULL,
      name TEXT NOT NULL, username TEXT
    );
    CREATE INDEX IF NOT EXISTS launches_user_time ON launches(user_id,opened_at);`);
  const insert=db.prepare('INSERT INTO launches VALUES (?,?,?,?,?) ON CONFLICT(launch_key) DO NOTHING');
  return launch => insert.run(launch.key, launch.id, launch.time, launch.name, launch.username);
}

export function report(db, since) {
  return db.prepare(`SELECT user_id, name, username, openings, datetime(opened_at,'unixepoch') AS last_utc FROM (
    SELECT *, count(*) OVER (PARTITION BY user_id) AS openings,
      row_number() OVER (PARTITION BY user_id ORDER BY opened_at DESC, rowid DESC) AS recency
    FROM launches WHERE opened_at >= ?
  ) WHERE recency=1 ORDER BY opened_at DESC, user_id`).all(since);
}

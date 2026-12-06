import {createPublicKey} from 'node:crypto';
import {createServer} from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {launchStore, report, verifyLaunch} from './launches.mjs';

process.umask(0o077);
const file = process.env.LAUNCH_DB;
if (!file) throw new Error('Set LAUNCH_DB to a private persistent SQLite file');
if (process.argv[2]==='report') {
  const days=Number(process.argv[3] || 7);
  if (!Number.isInteger(days) || days<1) throw new Error('Report period must be a positive number of days');
  const db=new DatabaseSync(file,{readOnly:true});
  const users=report(db, Math.floor(Date.now()/1000)-days*86400);
  console.log(JSON.stringify({days,users:users.length,openings:users.reduce((n,u)=>n+u.openings,0),people:users},null,2));
  db.close();
} else {
  const botId=process.env.TELEGRAM_BOT_ID;
  if (!/^[1-9]\d*$/.test(botId || '')) throw new Error('Set TELEGRAM_BOT_ID to the numeric ID of the bot');
  const publicHex=process.env.TELEGRAM_ED25519_PUBLIC_KEY || '';
  if (!/^[0-9a-f]{64}$/i.test(publicHex)) throw new Error('Set TELEGRAM_ED25519_PUBLIC_KEY to the Telegram production public key');
  const publicKey=createPublicKey({format:'der',type:'spki',key:Buffer.from('302a300506032b6570032100'+publicHex,'hex')});
  const origin=process.env.APP_ORIGIN || 'https://medvedpanda.github.io';
  const db=new DatabaseSync(file);
  const record=launchStore(db);
  const server=createServer({requestTimeout:15000},async (req,res)=>{
    const finish=status=>{res.writeHead(status);res.end();};
    res.setHeader('Cache-Control','no-store');
    if (req.url!=='/launch') return finish(404);
    if (req.headers.origin!==origin) return finish(403);
    res.setHeader('Access-Control-Allow-Origin',origin);
    if (req.method!=='POST') return finish(405);
    if (req.headers['content-type']?.split(';')[0]!=='application/x-www-form-urlencoded') return finish(415);
    const chunks=[];
    let bytes=0;
    try {
      for await (const chunk of req) {
        bytes+=chunk.length;
        if (bytes>16384) return finish(413);
        chunks.push(chunk);
      }
      const launch=verifyLaunch(Buffer.concat(chunks).toString('utf8'),botId,Math.floor(Date.now()/1000),publicKey);
      if (!launch) return finish(401);
      record(launch);
      finish(204);
    } catch {
      finish(503);
    }
  });
  server.listen(Number(process.env.PORT || 8787),'127.0.0.1');
}

import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {launchStore,report,verifyLaunch} from '../analytics/launches.mjs';

test('Only fresh signed launches for this bot are counted, once each',()=>{
  const {publicKey,privateKey}=generateKeyPairSync('ed25519');
  const now=1800000000;
  function launch(query,time=now) {
    const form=new URLSearchParams({auth_date:String(time),query_id:query,user:JSON.stringify({id:123,first_name:'Тест',username:'example'})});
    const message='12345:WebAppData\n'+[...form].map(([k,v])=>k+'='+v).join('\n');
    form.set('signature',sign(null,Buffer.from(message),privateKey).toString('base64url'));
    return form;
  }
  const original=launch('one');
  const validate=form=>verifyLaunch(form,'12345',now,publicKey);
  const first=validate(original);
  assert.equal(first.id,123);
  assert.equal(verifyLaunch(original,'99999',now,publicKey),null);
  assert.equal(verifyLaunch(original,'12345',now),null);
  assert.equal(validate(launch('old',now-601)),null);
  const altered=new URLSearchParams(original);
  altered.set('user','{"id":456,"first_name":"Other"}');
  assert.equal(validate(altered),null);
  const db=new DatabaseSync(':memory:');
  const record=launchStore(db);
  record(first);
  original.set('hash','ignored');
  record(validate(original));
  assert.equal(report(db,now)[0].openings,1);
  record(validate(launch('two')));
  const people=report(db,now);
  assert.equal(people.length,1);
  assert.equal(people[0].openings,2);
  assert.equal(people[0].name,'Тест');
  assert.equal(report(db,now+1).length,0);
  db.close();
});

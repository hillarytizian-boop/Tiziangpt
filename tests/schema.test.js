import test from 'node:test';
import assert from 'node:assert/strict';
import {schemaQuery} from '../server/db.js';

function fake(schema) {
 const calls=[]; let released=false;
 const client={async query(text) {calls.push(text); if(text.startsWith('SELECT current_schema')) return {rows:[{schema}]}; return {rows:[]};},release(){released=true;}};
 return {calls, get released(){return released}, async connect(){return client}};
}
test('dedicated schema is transaction-local and checked before accessing data',async()=>{
 const db=fake('breymar'); await schemaQuery(db,'SELECT * FROM transactions');
 assert.deepEqual(db.calls,['BEGIN','SET LOCAL search_path TO breymar, pg_catalog','SELECT current_schema() AS schema','SELECT * FROM transactions','COMMIT']); assert.ok(db.released);
});
test('missing dedicated schema fails closed and rolls back',async()=>{
 const db=fake('pg_catalog'); await assert.rejects(schemaQuery(db,'SELECT * FROM transactions'),/schema is unavailable/);
 assert.ok(!db.calls.includes('SELECT * FROM transactions')); assert.equal(db.calls.at(-1),'ROLLBACK'); assert.ok(db.released);
});

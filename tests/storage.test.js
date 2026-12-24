import test from 'node:test';
import assert from 'node:assert/strict';
import {Store} from '../js/storage.js';
import {initialState,makeBackup,newGroup} from '../js/model.js';

// Minimal transactional mock. Actual IndexedDB is exercised by browser.mjs in CI.
function mockDB(){
  const db={data:new Map(),fail:false,transaction(name,mode){
    const staged=new Map([...db.data].map(([k,v])=>[k,structuredClone(v)]));let ended=false,pending=0,scheduled=false;
    const t={error:null,abort(){if(ended)throw Error('ended');ended=true;queueMicrotask(()=>t.onabort?.())},objectStore(){return {get(k){const r={};pending++;queueMicrotask(()=>{if(!ended){r.result=structuredClone(staged.get(k));r.onsuccess?.()}pending--;schedule()});return r},put(v,k){if(ended)throw Error('ended');staged.set(k,structuredClone(v));schedule()}}}};
    function schedule(){if(scheduled)return;scheduled=true;setImmediate(()=>{scheduled=false;if(ended||pending)return;if(db.fail&&mode==='readwrite'){t.error=Error('QuotaExceededError');t.abort();return}ended=true;if(mode==='readwrite')db.data=staged;t.oncomplete?.()})}
    return t;
  }};return db;
}
const legacy={getItem:()=>null,length:0};
async function setup(){const db=mockDB(),store=new Store(db);await store.init(legacy);return {db,store}}
test('atomic init creates current and recovery',async()=>{const {db}=await setup();assert.equal(db.data.get('current').groups.length,6);assert.equal(db.data.get('recovery').groups.length,6)});
test('quota failure leaves current database and in-memory state unchanged',async()=>{const {db,store}=await setup();db.fail=true;await assert.rejects(store.mutate(s=>s.groups.push(newGroup('New'))),/QuotaExceeded/);assert.equal(store.state.groups.length,6);assert.equal(db.data.get('current').groups.length,6)});
test('invalid import cannot erase persisted records',async()=>{const {db,store}=await setup();await store.mutate(s=>s.groups.push(newGroup('Custom')));await assert.rejects(store.replace({unrelated:true}));assert.equal(db.data.get('current').groups.length,7)});
test('replacement captures prior snapshot and recover swaps it',async()=>{const {store}=await setup();await store.mutate(s=>s.groups.push(newGroup('Custom')));await store.replace(makeBackup(initialState()));assert.equal(store.state.groups.length,6);await store.recover();assert.equal(store.state.groups.length,7);await store.recover();assert.equal(store.state.groups.length,6)});
test('recovery can restore corrupted current and quarantine it',async()=>{const {db,store}=await setup();db.data.set('current',{bad:true});await store.recover();assert.equal(store.state.groups.length,6);assert.deepEqual(db.data.get('quarantine'),{bad:true})});
test('queued writes do not lose previously committed edits',async()=>{const {store}=await setup();await Promise.all([store.mutate(s=>s.groups.push(newGroup('First'))),store.mutate(s=>s.groups.push(newGroup('Second')))]);assert.equal(store.state.groups.length,8)});
test('validation failure rolls back state and recovery',async()=>{const {db,store}=await setup();const before=structuredClone(db.data.get('current'));await assert.rejects(store.mutate(s=>{s.groups[0].name='';},{snapshot:true}));assert.deepEqual(db.data.get('current'),before);assert.deepEqual(db.data.get('recovery'),before)});

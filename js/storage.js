import {clone,validateState,initialState,readLegacy,parseBackup} from './model.js';
export const DB_NAME='BodySculpt-v2';
const request=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});
const completed=t=>new Promise((resolve,reject)=>{t.oncomplete=resolve;t.onabort=()=>reject(t.error||new Error('Storage transaction aborted'));t.onerror=()=>{}});
export function openDatabase(factory=globalThis.indexedDB,name=DB_NAME){return new Promise((resolve,reject)=>{if(!factory)return reject(new Error('IndexedDB is unavailable.'));const r=factory.open(name,1);r.onupgradeneeded=()=>r.result.createObjectStore('data');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);r.onblocked=()=>reject(new Error('Close other Body Sculpt tabs and reload.'))})}
export class Store {
  constructor(db){this.db=db;this.state=null;this.queue=Promise.resolve()}
  async read(key){const t=this.db.transaction('data','readonly');return request(t.objectStore('data').get(key))}
  async init(legacyStorage){
    let current=await this.read('current');
    if(current){this.state=validateState(current);return this.state}
    const initial=readLegacy(legacyStorage)??initialState();
    const t=this.db.transaction('data','readwrite'),done=completed(t),os=t.objectStore('data');
    current=await request(os.get('current'));
    if(!current){os.put(initial,'current');os.put(initial,'recovery');current=initial}
    await done;this.state=validateState(current);return this.state;
  }
  run(fn){const p=this.queue.then(fn);this.queue=p.catch(()=>{});return p}
  async bundle(){
    const t=this.db.transaction('data','readonly'),os=t.objectStore('data');
    const [current,sync]=await Promise.all([request(os.get('current')),request(os.get('sync'))]);
    if(sync!==undefined&&sync!==null&&(typeof sync.dirty!=='boolean'||(sync.base!==null&&(typeof sync.base!=='string'||!Number.isFinite(Date.parse(sync.base))))))throw new Error('Invalid account sync metadata.');
    return {current:current?validateState(current):null,sync:sync??null};
  }
  async installCloud(incoming,stamp,expectedRevision=null,{dirty=false,replace=false,databaseBase=undefined}={}){
    const next=validateState(incoming);
    return this.run(async()=>{const t=this.db.transaction('data','readwrite'),done=completed(t),os=t.objectStore('data');
      try{const raw=await request(os.get('current')),meta=await request(os.get('sync')),old=raw?validateState(raw):null;
        if((old?.revision??null)!==expectedRevision)throw new Error('Local changes arrived; sync again.');
        if(databaseBase!==undefined&&(meta?.base??null)!==databaseBase)throw new Error('Another tab synchronized; sync again.');
        if(old&&!replace&&meta?.dirty)throw new Error('Unsynced local changes must be resolved.');
        if(old){os.put(old,'recovery');os.put({date:new Date().toISOString()},'recoveryMeta');}
        else os.put(next,'recovery');
        next.revision=old?old.revision+1:next.revision;
        os.put(next,'current');os.put({base:stamp,dirty},'sync');await done;this.state=next;return next;
      }catch(e){try{t.abort()}catch{}await done.catch(()=>{});throw e}
    });
  }
  async ackCloud(revision,base,stamp){
    return this.run(async()=>{const t=this.db.transaction('data','readwrite'),done=completed(t),os=t.objectStore('data');
      try{const current=validateState(await request(os.get('current'))),meta=await request(os.get('sync'));
        if((meta?.base??null)!==base)throw new Error('Cloud version changed in another tab; resync.');
        os.put({base:stamp,dirty:current.revision!==revision},'sync');await done;return current;
      }catch(e){try{t.abort()}catch{}await done.catch(()=>{});throw e}
    });
  }
  async mutate(change,{snapshot=false}={}){
    return this.run(async()=>{
      const t=this.db.transaction('data','readwrite'),done=completed(t),os=t.objectStore('data');
      try{
        const existing=validateState(await request(os.get('current')));
        const draft=clone(existing);change(draft);draft.revision=existing.revision+1;
        const sync=await request(os.get('sync'));if(sync)os.put({...sync,dirty:true},'sync');
        const next=validateState(draft);
        if(snapshot){os.put(existing,'recovery');os.put({date:new Date().toISOString()},'recoveryMeta')}
        os.put(next,'current');await done;this.state=next;return next;
      }catch(e){try{t.abort()}catch{};await done.catch(()=>{});throw e}
    })
  }
  async replace(backup){const validated=parseBackup(backup);return this.mutate(d=>{Object.assign(d,validated)},{snapshot:true})}
  async recover(){
    return this.run(async()=>{
      const t=this.db.transaction('data','readwrite'),done=completed(t),os=t.objectStore('data');
      try{const previous=validateState(await request(os.get('recovery'))),raw=await request(os.get('current'));
        let current;try{current=validateState(raw)}catch{if(raw!==undefined)os.put(raw,'quarantine')}
        previous.revision=(current?.revision??previous.revision)+1;
        if(current){os.put(current,'recovery');os.put({date:new Date().toISOString()},'recoveryMeta')}
        const sync=await request(os.get('sync'));if(sync)os.put({...sync,dirty:true},'sync');os.put(previous,'current');await done;this.state=previous;return previous;
      }catch(e){try{t.abort()}catch{};await done.catch(()=>{});throw e}
    })
  }
}

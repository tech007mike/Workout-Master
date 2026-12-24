import {initialState,makeBackup,parseBackup,validateState,migrateV4} from './model.js';
import {Store,openDatabase} from './storage.js';
export const TABLE='body_sculpt_profiles';
export const accountDatabaseName=id=>{
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))throw new Error('Invalid account identifier.');
  return 'WorkoutMaster-v2:'+id.toLowerCase();
};
export function decodeProfile(payload){
  if(payload?.schemaVersion===2)return validateState(payload.state);
  if(payload?.schemaVersion===1&&payload.appData)return migrateV4({appData:payload.appData,workouts:payload.workouts,gridCols:payload.settings?.gridCols,sort:payload.settings?.groupSortMode});
  throw new Error('Cloud profile format is unrecognized. Existing cloud data was not changed.');
}
export function encodeProfile(state){return {schemaVersion:2,state:validateState(state),savedAt:new Date().toISOString()}}
export async function fetchProfile(client,userId){
  const {data,error}=await client.from(TABLE).select('data, updated_at').eq('user_id',userId).maybeSingle();if(error)throw error;
  if(data&&(!data.updated_at||!Number.isFinite(Date.parse(data.updated_at))))throw new Error('Cloud version is invalid.');return data??null;
}
export async function writeProfile(client,userId,state,base){
  const updated_at=new Date(Math.max(Date.now(),base?Date.parse(base)+1:0)).toISOString(),data=encodeProfile(state);
  const query=base===null?client.from(TABLE).insert({user_id:userId,data,updated_at}):client.from(TABLE).update({data,updated_at}).eq('user_id',userId).eq('updated_at',base);
  const result=await query.select('updated_at').maybeSingle();
  if(result.error){if(result.error.code==='23505')return null;throw result.error}
  return result.data?.updated_at??null;
}
// Cloud operations are independently scoped to the authenticated UUID. No unowned
// legacy browser data is imported automatically; explicit account-owner action only.
export class CloudSync {
  constructor(client,userId,store,{status=()=>{},changed=()=>{},online=()=>true}={}){
    this.client=client;this.userId=userId;this.store=store;this.status=status;this.changed=changed;this.online=online;this.pending=Promise.resolve();this.conflict=null;this.closed=false;this.timer=null;
  }
  static async open(client,userId,options={}){
    const db=await openDatabase(globalThis.indexedDB,accountDatabaseName(userId)),store=new Store(db),sync=new CloudSync(client,userId,store,options);
    try{
      const local=await store.bundle();let remote;
      try{if(!sync.online())throw new Error('Offline');remote=await fetchProfile(client,userId)}catch(e){
        if(!local.current||!local.sync)throw new Error('Cannot open this account without its cloud profile. Connect to the internet and retry.');
        store.state=local.current;sync.status('Offline / cloud unavailable — local account data retained.');return sync
      }
      if(!local.current){
        const current=remote?decodeProfile(remote.data):initialState();await store.installCloud(current,remote?.updated_at??null,null,{dirty:!remote});sync.status(remote?'Cloud profile loaded.':'New account — ready to sync.');
      }else{
        if(!local.sync)throw new Error('Local account sync metadata is missing. Data was not overwritten.');
        store.state=local.current;await sync.reconcile(local,remote);
      }
      return sync;
    }catch(e){db.close();throw e}
  }
  run(fn){const p=this.pending.then(()=>{if(this.closed)throw new Error('Account is closed.');return fn()});this.pending=p.catch(()=>{});return p}
  async reconcile(local,remote){
    const stamp=remote?.updated_at??null,base=local.sync.base;
    if((local.sync.dirty||remote?.data?.schemaVersion===1)&&stamp!==base){this.conflict={remote,local};this.status('Sync conflict — choose how to resolve.');return false}
    if(!local.sync.dirty&&stamp!==base){
      if(!remote){this.conflict={remote,local};this.status('Cloud profile missing — choose how to resolve.');return false}
      const decoded=decodeProfile(remote.data);
      await this.store.installCloud(decoded,stamp,local.current.revision,{databaseBase:base});this.changed(this.store.state);
    }
    return true;
  }
  schedule(){if(this.closed)return;clearTimeout(this.timer);this.status('Saved on this device — sync pending.');this.timer=setTimeout(()=>this.sync().catch(()=>{}),1000)}
  async sync(){
    clearTimeout(this.timer);
    return this.run(async()=>{
      try{
        if(!this.online())throw new Error('Offline');
        let local=await this.store.bundle();const remote=await fetchProfile(this.client,this.userId);
        if(!await this.reconcile(local,remote))return false;
        this.conflict=null;local=await this.store.bundle();
        if(!local.sync.dirty){this.status('Synced');return true}
        this.status('Syncing…');const stamp=await writeProfile(this.client,this.userId,local.current,local.sync.base);
        if(!stamp){this.conflict={remote:await fetchProfile(this.client,this.userId),local:await this.store.bundle()};this.status('Cloud changed — choose how to resolve.');return false}
        await this.store.ackCloud(local.current.revision,local.sync.base,stamp);
        const latest=await this.store.bundle();this.status(latest.sync.dirty?'Local changes pending sync.':'Synced');if(latest.sync.dirty)this.schedule();return !latest.sync.dirty;
      }catch(e){this.status('Sync unavailable — your local account data is retained.');return false}
    })
  }
  async resolve(choice){
    return this.run(async()=>{
      if(!this.conflict)throw new Error('No sync conflict.');
      const local=await this.store.bundle(),remote=await fetchProfile(this.client,this.userId),stamp=remote?.updated_at??null;
      if(stamp!==(this.conflict.remote?.updated_at??null)){this.conflict={remote,local};this.status('Cloud changed again — review conflict.');return false}
      if(choice==='remote'){
        if(!remote)throw new Error('No cloud profile is available.');
        await this.store.installCloud(decodeProfile(remote.data),stamp,local.current.revision,{replace:true,databaseBase:local.sync.base});this.changed(this.store.state);
      }else if(choice==='local'){
        // Explicit user choice to keep local; UI offers cloud backup first.
        // CAS prevents an unnoticed write by another device during resolution.
        const saved=await writeProfile(this.client,this.userId,local.current,stamp);if(!saved){this.conflict={remote:await fetchProfile(this.client,this.userId),local};this.status('Cloud changed again — review conflict.');return false}
        await this.store.ackCloud(local.current.revision,local.sync.base,saved);
      }else throw new Error('Choose a resolution.');
      this.conflict=null;const latest=await this.store.bundle();this.status(latest.sync.dirty?'Local changes pending sync.':'Synced');if(latest.sync.dirty)this.schedule();return true;
    })
  }
  close(){this.closed=true;clearTimeout(this.timer);this.store.db.close();}
}

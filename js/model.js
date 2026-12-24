import {number,calculate,DEFAULT_CALC,DEFAULT_EQUIPMENT,plateBreakdown} from './calculator.js';
export const VERSION=2, LEGACY_PREFIX='BSCULPT::', LEGACY_APP='BSCULPT::APPDATA::v1';
export const DEFAULT_LABELS=['Warm Up','1','2','3'];
export const uid=()=>globalThis.crypto.randomUUID();
export const clone=x=>structuredClone(x);
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const arr=(x,name,max=10000)=>{if(!Array.isArray(x)||x.length>max)throw new Error('Invalid '+name);return x;};
const str=(x,name,max=200)=>{if(typeof x!=='string'||!x.trim()||x.length>max)throw new Error('Invalid '+name);return x.trim()};
const id=x=>str(x,'ID',200);
const date=x=>{if(typeof x!=='string'||!Number.isFinite(Date.parse(x)))throw new Error('Invalid date');return x};
const bool=x=>{if(typeof x!=='boolean')throw new Error('Invalid completion flag');return x};
export const norm=x=>String(x).trim().replace(/\s+/g,' ');
export const legacyKey=(g,e,s)=>LEGACY_PREFIX+[g,e,s].map(norm).join('::');
export function safeImage(value){
  if(value==null||value==='')return '';
  if(typeof value!=='string'||value.length>8_000_000)throw new Error('Invalid or oversized image.');
  if(/^data:image\/(png|jpeg|webp|gif|avif);base64,[A-Za-z0-9+/=]+$/i.test(value))return value;
  let u;try{u=new URL(value)}catch{throw new Error('Use a valid HTTPS image URL or an image upload.')}
  if(u.protocol!=='https:'||u.username||u.password)throw new Error('Only HTTPS image URLs are supported.');
  return u.href;
}
export const newSet=(label)=>({id:uid(),label,weight:null,reps:null,completed:false});
export const newExercise=(name,img='',labels=DEFAULT_LABELS)=>({id:uid(),name,img,sets:labels.map(newSet),calculator:{...DEFAULT_CALC},equipment:clone(DEFAULT_EQUIPMENT)});
export const newGroup=(name,img='')=>({id:uid(),name,img,exercises:[]});
export function initialState(){return {version:VERSION,revision:0,groups:['Legs','Back','Biceps','Chest','Shoulders','Triceps'].map(x=>newGroup(x)),defaultLabels:[...DEFAULT_LABELS],gridCols:3,sort:'user',history:[],routines:[],session:null,migrationNotes:[]}}
function labels(value){const a=arr(value,'labels',20).map(x=>str(x,'set label',100));if(!a.length||new Set(a.map(x=>norm(x).toLowerCase())).size!==a.length)throw new Error('Set labels must be non-empty and unique.');return a}
function nullable(v,min,max,name,int=false){return v===null?null:number(v,min,max,name,int)}
function equipment(x){
  if(!obj(x)||!['machine','barbell','dumbbell'].includes(x.type))throw new Error('Invalid equipment');
  const result={type:x.type,barWeight:number(x.barWeight,0,1000,'Bar weight'),plates:arr(x.plates,'plates',12).map(p=>number(p,.25,1000,'Plate'))};
  if(!result.plates.length||new Set(result.plates).size!==result.plates.length)throw new Error('Plates must be unique and non-empty.');
  plateBreakdown(100,result);return result;
}
export function validateState(s){
  if(!obj(s)||s.version!==VERSION)throw new Error('Unsupported Body Sculpt backup version.');
  const unique=new Set(), take=x=>{const v=id(x);if(unique.has(v))throw new Error('Duplicate ID');unique.add(v);return v};
  const groups=arr(s.groups,'groups',500).map(g=>{
    if(!obj(g))throw new Error('Invalid group');
    return {id:take(g.id),name:str(g.name,'group name'),img:safeImage(g.img),exercises:arr(g.exercises,'exercises',1000).map(e=>{
      if(!obj(e))throw new Error('Invalid exercise');
      const sets=arr(e.sets,'sets',20).map(t=>{if(!obj(t))throw new Error('Invalid set');const r={id:take(t.id),label:str(t.label,'set label',100),weight:nullable(t.weight,0,10000,'Weight'),reps:nullable(t.reps,0,1000,'Reps',true),completed:bool(t.completed)};if(r.completed&&(r.weight===null||r.reps===null||r.reps<1))throw new Error('Completed set requires weight and reps.');return r});
      labels(sets.map(t=>t.label));
      return {id:take(e.id),name:str(e.name,'exercise name'),img:safeImage(e.img),sets,calculator:calculate(e.calculator).preferences,equipment:equipment(e.equipment)};
    })};
  });
  const history=arr(s.history,'history',100000).map(h=>{
    if(!obj(h))throw new Error('Invalid session');
    const sets=arr(h.sets,'historical sets',10000).map(t=>({groupId:id(t.groupId),exerciseId:id(t.exerciseId),setId:id(t.setId),groupName:str(t.groupName,'group name'),exerciseName:str(t.exerciseName,'exercise name'),label:str(t.label,'set label',100),weight:number(t.weight,0,10000,'Weight'),reps:number(t.reps,1,1000,'Reps',true)}));
    if(!sets.length)throw new Error('Empty historical session');
    return {id:take(h.id),name:str(h.name,'session name'),startedAt:date(h.startedAt),finishedAt:date(h.finishedAt),sets};
  });
  const routines=arr(s.routines,'routines',500).map(r=>({id:take(r.id),name:str(r.name,'routine name'),exerciseIds:[...new Set(arr(r.exerciseIds,'routine exercises',10000).map(id))]}));
  const session=s.session===null?null:{id:take(s.session.id),name:str(s.session.name,'session name'),startedAt:date(s.session.startedAt),exerciseIds:s.session.exerciseIds===null?null:[...new Set(arr(s.session.exerciseIds,'session exercises',10000).map(id))]};
  return {version:VERSION,revision:number(s.revision,0,Number.MAX_SAFE_INTEGER,'revision',true),groups,defaultLabels:labels(s.defaultLabels),gridCols:number(s.gridCols,1,3,'Grid columns',true),sort:s.sort==='alpha'?'alpha':'user',history,routines,session,migrationNotes:arr(s.migrationNotes??[],'migration notes',10000).map(x=>str(x,'migration note',500))};
}
function legacyImage(v,notes){try{return safeImage(v)}catch{notes.push('An unsupported legacy image was omitted; the original backup is unchanged.');return ''}}
function legacyValue(raw,notes){
  if(raw==null)return {weight:null,reps:null};
  if(typeof raw==='string'){try{raw=JSON.parse(raw)}catch{notes.push('A damaged legacy workout entry was skipped.');return {weight:null,reps:null}}}
  if(!obj(raw)){notes.push('A damaged legacy workout entry was skipped.');return {weight:null,reps:null}}
  try{return {weight:raw.weight==null?null:number(raw.weight,0,10000,'Weight'),reps:raw.set==null?null:number(raw.set,0,1000,'Reps',true)}}catch{notes.push('An invalid legacy workout entry was skipped.');return {weight:null,reps:null}}
}
function oldLabels(list){return labels(list??DEFAULT_LABELS)}
export function migrateV4(backup){
  if(!obj(backup.appData))throw new Error('Invalid legacy backup');
  const s=initialState(), a=backup.appData, notes=[], used=new Set(), originalIds=new Set();
  const oldId=x=>{if(typeof x==='string'&&x.trim()&&x.length<=200&&!originalIds.has(x)){originalIds.add(x);return x}return uid()};
  s.defaultLabels=oldLabels(a.setLabels?.length?a.setLabels:DEFAULT_LABELS);
  if(backup.workouts!=null&&!obj(backup.workouts))throw new Error('Invalid legacy workouts');
  s.groups=arr(a.groups,'legacy groups',500).map(g=>{
    if(!obj(g))throw new Error('Invalid legacy group');
    const group={...newGroup(str(g.name,'group name'),legacyImage(g.img,notes)),id:oldId(g.id)};
    group.exercises=arr(g.exercises??[],'legacy exercises',1000).map(e=>{
      if(!obj(e))throw new Error('Invalid legacy exercise');
      const ex={...newExercise(str(e.name,'exercise name'),legacyImage(e.img,notes),oldLabels(e.setLabels?.length?e.setLabels:s.defaultLabels)),id:oldId(e.id)};
      for(const t of ex.sets){const key=legacyKey(g.name,e.name,t.label);if(used.has(key)&&backup.workouts?.[key]!=null)notes.push('Legacy names shared a workout key; copied the shared value into separate sets for review.');used.add(key);Object.assign(t,legacyValue(backup.workouts?.[key],notes))}
      if(e.percentageConfig?.enabled)notes.push('Legacy percentage settings were retired; saved set loads were preserved.');
      return ex;
    });return group;
  });
  s.gridCols=[1,2,3].includes(backup.gridCols)?backup.gridCols:3;
  let sort=backup.workouts?.['BSCULPT::GROUPSORTMODE::v1']??backup.sort;
  if(sort==='"alpha"')sort='alpha';s.sort=sort==='alpha'?'alpha':'user';
  s.migrationNotes=[...new Set(notes)];return validateState(s);
}
export function migrateV2(backup){
  const s=initialState(),notes=[];
  s.groups=arr(backup.groups,'legacy groups',500).map(g=>{
    if(!obj(g))throw new Error('Invalid legacy group');const group=newGroup(str(g.group,'group name'));
    group.exercises=arr(g.exercises??[],'legacy exercises',1000).map(e=>{
      if(!obj(e))throw new Error('Invalid legacy exercise');const charts=arr(e.charts??[],'legacy charts',20);
      const ex=newExercise(str(e.name,'exercise name'),'',charts.length?charts.map(c=>str(c.label,'label',100)):DEFAULT_LABELS);
      charts.forEach((c,i)=>Object.assign(ex.sets[i],legacyValue(c,notes)));return ex;
    });return group
  });
  s.gridCols=[1,2,3].includes(backup.gridCols)?backup.gridCols:3;s.migrationNotes=[...new Set(notes)];return validateState(s)
}
export function parseBackup(value){
  if(!obj(value))throw new Error('Unrecognized backup format.');
  if(value.meta?.app==='Body Sculpt'&&value.meta?.version===5)return validateState(value.state);
  if(value.version===VERSION&&Array.isArray(value.history))return validateState(value);
  if(value.appData)return migrateV4(value);
  if(Array.isArray(value.groups)&&value.groups.length)return migrateV2(value);
  throw new Error('Unrecognized backup format.');
}
export function makeBackup(s){return {meta:{app:'Body Sculpt',version:5,exportedAt:new Date().toISOString()},state:validateState(s)}}
export function readLegacy(storage){
  const raw=storage.getItem(LEGACY_APP);if(raw===null)return null;
  const workouts={};for(let i=0;i<storage.length;i++){const k=storage.key(i);if(k?.startsWith(LEGACY_PREFIX)&&k!==LEGACY_APP)workouts[k]=storage.getItem(k)}
  return migrateV4({appData:JSON.parse(raw),workouts,gridCols:Number(storage.getItem('BSCULPT::GRIDCOLS::v1'))});
}
export function exercise(s,gid,eid){const g=s.groups.find(x=>x.id===gid),e=g?.exercises.find(x=>x.id===eid);if(!e)throw new Error('Exercise no longer exists.');return e}
export function updateSetLabels(e,newLabels){const clean=labels(newLabels);e.sets=clean.map((label,i)=>e.sets[i]?{...e.sets[i],label}:newSet(label));return e}
export function applyCalculation(e,input){const result=calculate(input);updateSetLabels(e,result.rows.map(r=>r.label));e.sets.forEach((t,i)=>Object.assign(t,{weight:result.rows[i].weight,reps:result.rows[i].reps,completed:false}));e.calculator=result.preferences;return result}
export function startSession(s,name,exerciseIds=null,now=new Date().toISOString()){
  if(s.session)throw new Error('Finish or discard the active session first.');
  if(exerciseIds!==null&&(!exerciseIds.length||!s.groups.some(g=>g.exercises.some(e=>exerciseIds.includes(e.id)))))throw new Error('This routine has no available exercises.');
  s.session={id:uid(),name:str(name,'session name'),startedAt:now,exerciseIds};
  for(const g of s.groups)for(const e of g.exercises)for(const t of e.sets)t.completed=false;
}
export function finishSession(s,now=new Date().toISOString()){
  if(!s.session)throw new Error('Start a session first.');
  const sets=[];for(const g of s.groups)for(const e of g.exercises){if(s.session.exerciseIds&&!s.session.exerciseIds.includes(e.id))continue;for(const t of e.sets)if(t.completed)sets.push({groupId:g.id,exerciseId:e.id,setId:t.id,groupName:g.name,exerciseName:e.name,label:t.label,weight:t.weight,reps:t.reps})}
  if(!sets.length)throw new Error('Mark at least one set complete before finishing.');
  s.history.push({...s.session,finishedAt:now,sets});s.session=null;for(const g of s.groups)for(const e of g.exercises)for(const t of e.sets)t.completed=false;
}
export function progress(s,eid){
  return s.history.map(h=>{const sets=h.sets.filter(t=>t.exerciseId===eid);return sets.length?{date:h.finishedAt,weight:Math.max(...sets.map(t=>t.weight)),volume:sets.reduce((a,t)=>a+t.weight*t.reps,0)}:null}).filter(Boolean).sort((a,b)=>Date.parse(a.date)-Date.parse(b.date));
}

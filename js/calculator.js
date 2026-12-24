// One calculation engine for preview, application and tests.
export const PERCENT = Object.freeze([0,1,.95,.93,.90,.87,.85,.83,.80,.77,.75,.72,.70,.68,.66,.65]);
export function number(value, min, max, name, integer=false) {
  if (value === '' || value == null || (typeof value !== 'number' && typeof value !== 'string')) throw new Error(name+' is required.');
  const n=Number(value);
  if (!Number.isFinite(n)||n<min||n>max||(integer&&!Number.isInteger(n))) throw new Error(name+' is invalid.');
  return n;
}
export const DEFAULT_CALC=Object.freeze({doneWeight:140,doneReps:12,targetReps:12,workingSets:4,drop:20,rest:60,increment:1,rounding:'nearest'});
export function calculate(input){
  const doneWeight=number(input.doneWeight,.01,10000,'Weight'),doneReps=number(input.doneReps,1,15,'Completed reps',true),
  targetReps=number(input.targetReps,1,15,'Target reps',true),workingSets=number(input.workingSets,1,19,'Working sets',true),
  drop=number(input.drop,0,100,'Drop'),rest=number(input.rest,0,3600,'Rest',true),
  increment=number(input.increment,.25,100,'Increment');
  const rounding=input.rounding==='down'?'down':'nearest';
  const round=n=>Number(((rounding==='down'?Math.floor(n/increment+1e-9):Math.round(n/increment))*increment).toFixed(4));
  const estimate=doneWeight/PERCENT[doneReps],base=estimate*PERCENT[targetReps];
  const rows=[{label:'Warm Up',weight:round(base*.5),reps:targetReps}];
  for(let i=0;i<workingSets;i++) rows.push({label:'Set '+(i+1),weight:round(base*(1-drop/100)**i),reps:targetReps});
  if(rows.some(r=>r.weight>10000)) throw new Error('Calculated load exceeds the supported range.');
  return {estimate,rows,volume:rows.reduce((s,r)=>s+r.weight*r.reps,0),workingReps:workingSets*targetReps,preferences:{doneWeight,doneReps,targetReps,workingSets,drop,rest,increment,rounding}};
}
export const DEFAULT_EQUIPMENT=Object.freeze({type:'machine',barWeight:45,plates:[45,25,10,5,2.5]});
export function plateBreakdown(weight, equipment=DEFAULT_EQUIPMENT){
  let load=number(weight,0,10000,'Weight');
  const {type,barWeight,plates}=equipment;
  if(type==='dumbbell')return {counts:[],remainder:0,label:'Weight per dumbbell'};
  if(type==='barbell' && load<barWeight)return {counts:[],remainder:0,label:'Below unloaded bar weight'};
  if(type==='barbell')load=(load-barWeight)/2;
  const ordered=[...new Set(plates)].sort((a,b)=>b-a);
  const counts=ordered.map(p=>{const plate=number(p,.25,1000,'Plate');const count=Math.floor((load+1e-8)/plate);load-=plate*count;return {plate,count}});
  return {counts,remainder:Number(load.toFixed(4)),label:type==='barbell'?'Per side (bar included)':'Total plate load'};
}

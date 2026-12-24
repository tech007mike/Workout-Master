import {CloudSync,decodeProfile,accountDatabaseName} from './cloud.js';
import {Store,openDatabase} from './storage.js';
import {SUPABASE_URL,SUPABASE_PUBLISHABLE_KEY} from './cloud-config.js';
import {initialState,newGroup,newExercise,exercise,updateSetLabels,applyCalculation,safeImage,makeBackup,parseBackup,startSession,finishSession,progress,uid,clone} from './model.js';
import {calculate,number,plateBreakdown,DEFAULT_EQUIPMENT} from './calculator.js';
const $=id=>document.getElementById(id), main=$('mainContent'),header=$('homeHeader'),panel=$('panel'),modal=$('modal');
let client,cloud,account,accountEpoch=0,accountLoading=false;
let store,state,activeGroup=null,modalReturn=null,panelReturn=null,installPrompt=null,channel=null;
let busy=false,tileRevealed=null,noticeTimer=null;
function showHome(){hideTileActions();$('plateCalculatorPage').hidden=true;$('settingsPage').hidden=true;$('workoutPage').hidden=false;$('settingsBtn').setAttribute('aria-expanded','false');$('addGroup').hidden=false;}
function showSettings(){hideTileActions();$('plateCalculatorPage').hidden=true;$('workoutPage').hidden=true;$('settingsPage').hidden=false;$('settingsBtn').setAttribute('aria-expanded','true');$('addGroup').hidden=true;$('settingsBack').focus();}
function showPlateCalculator(){hideTileActions();$('workoutPage').hidden=true;$('settingsPage').hidden=true;$('plateCalculatorPage').hidden=false;$('addGroup').hidden=true;$('settingsBtn').setAttribute('aria-expanded','false');if(!$('plateCalculatorRoot').children.length)buildPlateCalculator();$('calculatorBack').focus({preventScroll:true});window.scrollTo(0,0);}
function bindPageSwipes(){
  let start=null,suppressUntil=0;
  const current=()=>!$('workoutPage').hidden?'home':!$('plateCalculatorPage').hidden?'calculator':null;
  main.addEventListener('pointerdown',e=>{
    start=null;suppressUntil=0;const page=current();
    if(e.pointerType!=='touch'||!e.isPrimary||!page||main.inert||main.hidden||tileRevealed||e.target.closest('input,select,textarea,summary,.tile-actions,button:not(.tile-open)'))return;
    // Avoid competing with the browser's edge-back gesture.
    if(e.clientX<20||e.clientX>window.innerWidth-20)return;
    start={id:e.pointerId,x:e.clientX,y:e.clientY,page,time:performance.now()};
  });
  main.addEventListener('pointercancel',()=>{start=null});
  main.addEventListener('pointerup',e=>{
    const p=start;start=null;if(!p||p.id!==e.pointerId||p.page!==current()||main.inert||tileRevealed)return;
    const dx=e.clientX-p.x,dy=e.clientY-p.y;
    if(performance.now()-p.time>900||Math.abs(dx)<65||Math.abs(dx)<Math.abs(dy)*1.65)return;
    if((p.page==='home'&&dx<0)||(p.page==='calculator'&&dx>0)){
      suppressUntil=performance.now()+400;
      if(p.page==='home')showPlateCalculator();else{showHome();$('plateCalculatorBtn').focus({preventScroll:true});window.scrollTo(0,0);}
    }
  });
  main.addEventListener('click',e=>{if(performance.now()<suppressUntil&&e.detail!==0){e.preventDefault();e.stopImmediatePropagation();suppressUntil=0}},true);
}
function hideTileActions(){if(tileRevealed){tileRevealed.querySelector('.tile-actions').hidden=true;tileRevealed.classList.remove('show-actions');tileRevealed=null;}}
function revealTile(tile){hideTileActions();tileRevealed=tile;tile.querySelector('.tile-actions').hidden=false;tile.classList.add('show-actions');}
// Long-press a tile without opening it on release. Movement cancels the gesture.
function hold(target,onHold){let timer=null,origin=null,triggered=false,reset=null;const cancel=()=>{clearTimeout(timer);timer=null;origin=null};const fire=()=>{cancel();triggered=true;onHold();clearTimeout(reset);reset=setTimeout(()=>triggered=false,1200)};target.addEventListener('pointerdown',e=>{if(!e.isPrimary||e.button!==0)return;cancel();triggered=false;origin={x:e.clientX,y:e.clientY};timer=setTimeout(fire,550)});target.addEventListener('pointermove',e=>{if(origin&&Math.hypot(e.clientX-origin.x,e.clientY-origin.y)>10)cancel()});for(const event of ['pointerup','pointercancel','pointerleave'])target.addEventListener(event,cancel);target.addEventListener('contextmenu',e=>{e.preventDefault();if(!triggered)fire()});target.addEventListener('keydown',e=>{if(e.key==='ContextMenu'||(e.shiftKey&&e.key==='F10')){e.preventDefault();fire()}});target.addEventListener('click',e=>{if(triggered){e.preventDefault();e.stopImmediatePropagation();triggered=false;clearTimeout(reset)}},true);}
function el(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n}
function button(text,fn,cls=''){const b=el('button',cls,text);b.type='button';b.addEventListener('click',fn);return b}
function field(label,type,value='',attrs={}){const wrap=el('label','field',label),input=document.createElement('input');input.type=type;if(type!=='file')input.value=value??'';for(const [k,v] of Object.entries(attrs))input.setAttribute(k,v);wrap.append(input);return {wrap,input}}
function selectField(label,options,value){const wrap=el('label','field',label),input=document.createElement('select');for(const [v,t] of options){const o=el('option','',t);o.value=v;input.append(o)}input.value=value;wrap.append(input);return {wrap,input}}
function say(message,error=false){const s=$('status');s.textContent=message;s.classList.toggle('error',error);clearTimeout(noticeTimer);const quiet=/^(Ready\.|Saved\.|Set saved\.|Workout started\.)/.test(message);s.classList.toggle('notice',error||!quiet);if(!error)noticeTimer=setTimeout(()=>s.classList.remove('notice'),2500);if(error&&!modal.hidden){const node=modal.querySelector('.form-error');if(node)node.textContent=message}}
function fail(e){console.error(e);say(e?.message||'Something went wrong. Your previous saved data is unchanged.',true)}
function byId(gid){const g=state.groups.find(g=>g.id===gid);if(!g)throw new Error('Group no longer exists.');return g}
function draftGroup(s,gid){const g=s.groups.find(g=>g.id===gid);if(!g)throw new Error('Group no longer exists.');return g}
async function commit(change,opts={},refresh=true){if(!store||!account)throw new Error('Sign in first.');const currentStore=store,currentCloud=cloud;const next=await currentStore.mutate(change,opts);if(currentStore!==store)throw new Error('Account changed.');state=next;currentCloud?.schedule();channel?.postMessage('update');if(refresh)render();return state}
async function guarded(fn){if(busy)return;busy=true;try{await fn()}catch(e){fail(e)}finally{busy=false}}
function visibleGroups(){let g=state.groups;if(state.session?.exerciseIds)g=g.filter(x=>x.exercises.some(e=>state.session.exerciseIds.includes(e.id)));return state.sort==='alpha'?[...g].sort((a,b)=>a.name.localeCompare(b.name)):g}
function image(url,alt=''){if(!url)return null;const im=el('img');im.alt=alt;im.loading='lazy';im.decoding='async';im.referrerPolicy='no-referrer';im.src=safeImage(url);im.addEventListener('error',()=>im.remove());return im}
function setLayers(){
  const m=!modal.hidden,p=!panel.hidden;
  main.inert=m||p;header.inert=m||p;panel.inert=m;
  document.documentElement.classList.toggle('modal-open',m||p);
}
function showModal(title,contents,actions=[]){
  if(modal.hidden)modalReturn=document.activeElement;
  modal.replaceChildren();const h=el('h3','',title);h.id='modalTitle';modal.append(h,...contents);
  const err=el('p','form-error');err.setAttribute('role','alert');modal.append(err);
  const a=el('div','actions');a.append(...actions,button('Close',closeModal));modal.append(a);
  modal.hidden=false;$('modalOverlay').hidden=false;setLayers();modal.scrollTop=0;modal.focus();
}
function closeModal(){modal.hidden=true;$('modalOverlay').hidden=true;setLayers();if(modalReturn?.isConnected)modalReturn.focus();else if(!panel.hidden)panel.querySelector('button')?.focus();modalReturn=null}
function closePanel(){hideTileActions();if(!modal.hidden)closeModal();panel.hidden=true;$('panelOverlay').hidden=true;activeGroup=null;setLayers();if(panelReturn?.isConnected)panelReturn.focus();else $('addGroup').focus();panelReturn=null}
function openPanel(gid){hideTileActions();showHome();if(panel.hidden)panelReturn=document.activeElement;activeGroup=gid;panel.hidden=false;$('panelOverlay').hidden=false;renderPanel();setLayers();panel.querySelector('button')?.focus()}
function render(){
  if(!state)return;hideTileActions();document.documentElement.style.setProperty('--cols',String(state.gridCols));$('gridToggleBtn').textContent='Grid: '+state.gridCols+' Across';
  const root=$('groupsRoot');root.replaceChildren();
  for(const g of visibleGroups()){
    const tile=el('article','thumbnail-container');const open=button('',()=>{if(tileRevealed===tile){hideTileActions();return}openPanel(g.id)},'tile-open');
    open.setAttribute('aria-label','Open '+g.name);open.setAttribute('aria-description','Press and hold for group options.');
    const im=image(g.img);if(im){open.classList.add('has-image');open.append(im);im.addEventListener('error',()=>open.classList.remove('has-image'))}
    open.append(el('div','label',g.name));
    const actions=el('div','tile-actions');actions.hidden=true;
    const edit=button('Edit',()=>{hideTileActions();editEntity(g.id)},'icon-btn');edit.setAttribute('aria-label','Edit '+g.name);
    const del=button('Delete',()=>{hideTileActions();deleteEntity(g.id)},'icon-btn danger');del.setAttribute('aria-label','Delete '+g.name);
    actions.append(edit,del);tile.append(open,actions);hold(open,()=>revealTile(tile));root.append(tile);
  }
  if(!root.children.length)root.append(el('p','empty-state','No muscle groups yet.'));
  renderSessionBar();if(activeGroup){if(state.groups.some(g=>g.id===activeGroup))renderPanel();else closePanel()}
}
function renderSessionBar(){
  const bar=$('sessionBar');bar.replaceChildren();
  if(state.session){
    const discard=button('⋯',()=>showModal('Workout options',[el('p','muted','Discard this session without removing your saved weights and reps?')],[button('Discard workout',()=>guarded(async()=>{await commit(s=>{s.session=null;for(const g of s.groups)for(const e of g.exercises)for(const t of e.sets)t.completed=false},{snapshot:true});closeModal()}),'danger')]),'icon-control');discard.setAttribute('aria-label','Workout options');
    bar.append(el('span','session-title',state.session.name),button('Finish',()=>guarded(async()=>{await commit(s=>finishSession(s),{snapshot:true});say('Workout saved to history.')}),'primary'),discard);
  }else bar.append(button('Start workout',()=>newSession(),'primary start-workout'));
}
function exerciseMenu(gid,eid){
  const e=exercise(state,gid,eid),list=el('div','menu-list');
  list.append(button('Edit exercise',()=>editEntity(gid,eid),'menu-row'),button('Edit Sets',()=>editSets(gid,eid),'menu-row'),button('Calculator',()=>calculator(gid,eid),'menu-row'),button('Equipment',()=>equipmentForm(gid,eid),'menu-row'),button('Delete exercise',()=>deleteEntity(gid,eid),'menu-row danger'));
  showModal(e.name,[list]);
}
function renderPanel(){
  const g=byId(activeGroup),scroll=panel.scrollTop;panel.replaceChildren();
  const head=el('div','panel-header'),title=el('h2','panel-title',g.name);title.id='panelTitle';
  const back=button('‹',closePanel,'icon-control');back.setAttribute('aria-label','Close');const add=button('+',()=>editEntity(g.id,null,true),'icon-control');add.setAttribute('aria-label','Add Exercise');head.append(back,title,add);panel.append(head);
  const list=state.session?.exerciseIds?g.exercises.filter(e=>state.session.exerciseIds.includes(e.id)):g.exercises;
  if(!list.length){const empty=el('div','empty-state');empty.append(el('p','','No exercises yet.'),button('+ Add Exercise',()=>editEntity(g.id,null,true),'primary'));panel.append(empty)}
  for(const e of list){
    const card=el('article','exercise-card'),top=el('div','exercise-head'),im=image(e.img,e.name);
    if(im)top.append(im);
    const title=el('h3','exercise-title',e.name),actions=el('div','exercise-actions'),more=button('⋯',()=>exerciseMenu(g.id,e.id),'icon-control exercise-more');more.setAttribute('aria-label','Options for '+e.name);
    actions.append(button('Sets',()=>editSets(g.id,e.id),'sets-button'),more);top.append(title,actions);hold(title,()=>exerciseMenu(g.id,e.id));card.append(top);
    const labels=el('div','chart-head');labels.append(el('span','','SET'),el('span','','REPS'),el('span','','LB'));if(state.session)labels.append(el('span','','✓'));card.append(labels);
    for(const t of e.sets)card.append(setChart(g,e,t));panel.append(card);
  }panel.scrollTop=scroll;
}
function setChart(g,e,t){
  const wrap=el('div','chart-wrapper'),chart=el('div','chart'+(state.session?' active-session':'')),label=el('div','cell chart-label',t.label);
  const rep=el('input','rep-input'),weight=el('input','weight-input');for(const [i,name,value,max,step] of [[rep,'Reps',t.reps,1000,1],[weight,'Weight (lb)',t.weight,10000,'any']]){i.type='number';i.min=0;i.max=max;i.step=step;i.value=value??'';i.placeholder=name;i.setAttribute('aria-label',e.name+' '+t.label+' '+name);i.inputMode=name==='Reps'?'numeric':'decimal'}
  const r=el('div','cell editable'),w=el('div','cell editable');r.classList.add('reps-cell');w.classList.add('weight-cell');r.append(rep);w.append(weight);chart.append(label,r,w);
  const done=button(t.completed?'✓':'○',()=>guarded(async()=>{
    if(!state.session)throw new Error('Start a workout before marking sets complete.');if(state.session.exerciseIds&&!state.session.exerciseIds.includes(e.id))throw new Error('This exercise is not in the active routine.');
    const values=read();const next=!exercise(state,g.id,e.id).sets.find(x=>x.id===t.id)?.completed;
    if(next&&(values.weight===null||values.reps===null||values.reps<1))throw new Error('Enter valid weight and at least one rep before marking complete.');
    await commit(s=>{if(!s.session||s.session.exerciseIds&&!s.session.exerciseIds.includes(e.id))throw new Error('The active workout has changed.');const row=exercise(s,g.id,e.id).sets.find(x=>x.id===t.id);if(!row)throw new Error('Set no longer exists.');Object.assign(row,values,{completed:next})},{},false);
    done.textContent=next?'✓':'○';done.setAttribute('aria-label',next?'✓ Complete':'Mark complete');done.classList.toggle('done',next);done.setAttribute('aria-pressed',String(next));if(next&&e.calculator.rest>0)startTimer(e.calculator.rest);say('Set saved.');
  }),t.completed?'complete-button done':'complete-button');done.setAttribute('aria-pressed',String(t.completed));done.setAttribute('aria-label',t.completed?'✓ Complete':'Mark complete');
  function read(){if(rep.validity.badInput||weight.validity.badInput)throw new Error('Enter valid numbers.');return {reps:rep.value===''?null:number(rep.value,0,1000,'Reps',true),weight:weight.value===''?null:number(weight.value,0,10000,'Weight')}}
  function save(input){return async()=>{try{const values=read();const old=exercise(state,g.id,e.id).sets.find(x=>x.id===t.id);if(!old)throw new Error('Set removed.');
    await commit(s=>{const row=exercise(s,g.id,e.id).sets.find(x=>x.id===t.id);if(!row)throw new Error('Set removed.');Object.assign(row,values,{completed:false})},{},false);
    done.textContent='○';done.setAttribute('aria-label','Mark complete');done.classList.remove('done');done.setAttribute('aria-pressed','false');say('Saved.');
  }catch(err){fail(err);const row=exercise(state,g.id,e.id).sets.find(x=>x.id===t.id);if(row){rep.value=row.reps??'';weight.value=row.weight??''}}}}
  rep.addEventListener('change',save(rep));weight.addEventListener('change',save(weight));
  if(state.session)chart.append(done);wrap.append(chart);return wrap;
}
async function compress(file){
  if(!file||!/^image\/(jpeg|png|webp|gif|avif|heic|heif)$/.test(file.type)||file.size>30_000_000)throw new Error('Choose a supported image under 30 MB.');
  const url=URL.createObjectURL(file);try{const img=new Image();img.src=url;await img.decode();const scale=Math.min(1,900/Math.max(img.naturalWidth,img.naturalHeight));const canvas=el('canvas');canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0,canvas.width,canvas.height);const data=canvas.toDataURL('image/webp',.78);return safeImage(data)}finally{URL.revokeObjectURL(url)}
}
function editEntity(gid=null,eid=null,addExercise=false){
  const isExercise=!!eid||addExercise,old=eid?exercise(state,gid,eid):gid&&!addExercise?byId(gid):null;
  const name=field(isExercise?'Exercise name':'Group name','text',old?.name,{maxlength:200,required:''});
  const url=field('HTTPS image URL (optional)','url',old?.img?.startsWith('https:')?old.img:'');
  const file=field('Upload image (optional)','file','',{accept:'image/*'}),remove=field('Remove existing image','checkbox');const note=el('p','muted','Uploads are resized and stored on this device. An upload overrides the URL.');
  const save=button(old?'Save':'Add',()=>guarded(async()=>{const n=name.input.value.trim();if(!n)throw new Error('Enter a name.');
    let img=remove.input.checked?'':old?.img||'';if(!remove.input.checked&&url.input.value.trim())img=safeImage(url.input.value.trim());else if(old?.img?.startsWith('https:'))img='';if(file.input.files[0])img=await compress(file.input.files[0]);
    await commit(s=>{if(isExercise){const g=draftGroup(s,gid);if(eid)Object.assign(exercise(s,gid,eid),{name:n,img});else g.exercises.push(newExercise(n,img,s.defaultLabels))}else if(gid)Object.assign(draftGroup(s,gid),{name:n,img});else s.groups.push(newGroup(n,img))},{snapshot:!!old});closeModal();say('Saved.');
  }));
  showModal((old?'Edit ':'Add ')+(isExercise?'Exercise':'Muscle Group'),[name.wrap,url.wrap,file.wrap,...(old?[remove.wrap]:[]),note],[save]);
}
function deleteEntity(gid,eid=null){
  const name=eid?exercise(state,gid,eid).name:byId(gid).name;
  showModal('Delete '+name,[el('p','','Remove this '+(eid?'exercise':'group and its exercises')+'? Saved workout history is retained.')],[button('Delete',()=>guarded(async()=>{
    await commit(s=>{const ids=eid?[eid]:draftGroup(s,gid).exercises.map(e=>e.id);
      if(eid){const g=draftGroup(s,gid);g.exercises=g.exercises.filter(e=>e.id!==eid)}else s.groups=s.groups.filter(g=>g.id!==gid);
      for(const r of s.routines)r.exerciseIds=r.exerciseIds.filter(id=>!ids.includes(id));if(s.session?.exerciseIds)s.session.exerciseIds=s.session.exerciseIds.filter(id=>!ids.includes(id))
    },{snapshot:true});closeModal();say('Deleted. Recovery snapshot saved.');
  }),'danger')]);
}
function editSets(gid,eid){
  const e=exercise(state,gid,eid),count=field('Number of sets','number',e.sets.length,{min:1,max:20,step:1}),list=el('div');let values=e.sets.map(t=>t.label);
  function draw(){list.replaceChildren();values.forEach((v,i)=>{const f=field('Set '+(i+1)+' label','text',v,{maxlength:100});f.input.addEventListener('input',()=>values[i]=f.input.value);list.append(f.wrap)})}
  count.input.addEventListener('change',()=>{try{const n=number(count.input.value,1,20,'Set count',true);values=Array.from({length:n},(_,i)=>values[i]??'Set '+(i+1));draw()}catch(e){fail(e);count.input.value=values.length}});draw();
  showModal('Edit Sets — '+e.name,[count.wrap,list,el('p','muted','Set values stay attached to their original rows. Removing rows removes their draft values.')],[button('Save',()=>guarded(async()=>{if(values.length<e.sets.length&&!confirm('Remove the extra sets? A recovery snapshot will be saved.'))return;await commit(s=>updateSetLabels(exercise(s,gid,eid),values),{snapshot:true});closeModal();say('Sets saved.')})),button('Calculator',()=>calculator(gid,eid))]);
}
// Standalone plate math; inputs are temporary and never change workout data.
function buildPlateCalculator(){
  const root=$('plateCalculatorRoot'),card=el('div','plate-calculator-card');
  const target=field('Target weight (lb)','number',135,{min:0,max:10000,step:'any',inputmode:'decimal'});
  const type=selectField('Equipment',[['barbell','Barbell'],['machine','Plate-loaded machine']],'barbell');type.input.setAttribute('aria-label','Equipment');
  const bar=field('Empty bar weight (lb)','number',DEFAULT_EQUIPMENT.barWeight,{min:0,max:1000,step:'any',inputmode:'decimal'});
  const plates=field('Available plates (lb, comma separated)','text',DEFAULT_EQUIPMENT.plates.join(', '));
  const custom=el('details','plate-custom');custom.append(el('summary','','Available plate sizes'),plates.wrap);
  const output=el('div','plate-result');output.setAttribute('role','status');output.setAttribute('aria-live','polite');
  card.append(target.wrap,type.wrap,bar.wrap,custom,output);root.append(card);
  function preview(){
    output.replaceChildren();bar.wrap.hidden=type.input.value!=='barbell';
    try{
      const weight=number(target.input.value,0,10000,'Target weight'),isBar=type.input.value==='barbell',barWeight=isBar?number(bar.input.value,0,1000,'Bar weight'):0;
      const sizes=plates.input.value.split(',').map(v=>number(v.trim(),.25,1000,'Plate size'));
      if(sizes.length>40)throw new Error('Enter up to 40 plate sizes.');
      const data=plateBreakdown(weight,{type:type.input.value,barWeight,plates:sizes});
      if(isBar&&weight<barWeight){output.append(el('p','plate-warning','Target is below the empty bar weight.'));return;}
      output.append(el('h3','',isBar?'Plates per side':'Total plates'));
      const loaded=data.counts.filter(p=>p.count>0),list=el('div','plate-result-list');
      for(const p of loaded){const row=el('div','plate-result-row');row.append(el('strong','',p.plate+' lb'),el('span','', '× '+p.count));list.append(row)}
      if(!loaded.length)list.append(el('p','muted','No plates needed.'));
      output.append(list);
      const actual=Number((weight-data.remainder*(isBar?2:1)).toFixed(4));
      output.append(el('p','plate-actual','Loaded weight: '+actual+' lb'));
      if(data.remainder>0)output.append(el('p','plate-warning','Unmatched: '+Number((weight-actual).toFixed(4))+' lb total'+(isBar?' ('+data.remainder+' lb per side)':'' )+'.'));
    }catch(err){output.append(el('p','plate-warning',err.message))}
  }
  for(const input of [target.input,type.input,bar.input,plates.input])input.addEventListener('input',preview);
  preview();
}
function calculator(gid,eid){
  const e=exercise(state,gid,eid),p=e.calculator,grid=el('div','fields'),fields={};
  const add=(k,label,min,max,step)=>{const f=field(label,'number',p[k],{min,max,step});fields[k]=f.input;grid.append(f.wrap)};
  add('doneWeight','Weight completed (lb)',.01,10000,.01);add('doneReps','Reps completed',1,15,1);add('targetReps','Target reps',1,15,1);add('workingSets','Working sets (plus warm up)',1,19,1);add('drop','Drop per set (%)',0,100,1);add('rest','Rest (seconds)',0,3600,1);
  const inc=selectField('Round to (lb)',[.25,.5,1,2.5,5,10].map(n=>[n,n]),p.increment),round=selectField('Rounding',[['nearest','Nearest'],['down','Round down']],p.rounding);if(!inc.input.value){const o=el('option','',String(p.increment));o.value=p.increment;inc.input.append(o);inc.input.value=p.increment}grid.append(inc.wrap,round.wrap);fields.increment=inc.input;fields.rounding=round.input;
  const summary=el('div','percent-box'),results=el('div','percent-preview');let data;
  function read(){return Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,v.value]))}
  function preview(){results.replaceChildren();try{data=calculate(read());summary.textContent='Estimated 1RM: '+data.estimate.toFixed(1)+' lb · Working reps: '+data.workingReps+' · Total volume: '+data.volume.toLocaleString()+' lb';for(const r of data.rows){const row=el('div','percent-preview-row');row.append(el('strong','',r.label),el('span','',r.weight+' lb'),el('span','',r.reps+' reps'));results.append(row)}apply.disabled=false}catch(err){data=null;summary.textContent=err.message;apply.disabled=true}}
  const apply=button('Apply sets',()=>guarded(async()=>{const input=read();calculate(input);if(!confirm('Replace this exercise’s current sets with the calculated plan? A recovery snapshot will be saved.'))return;await commit(s=>applyCalculation(exercise(s,gid,eid),input),{snapshot:true});closeModal();say('Calculated sets applied. Confirm actual reps and weight before marking a set complete.');}));
  for(const f of Object.values(fields))f.addEventListener('input',preview);showModal('Workout Load Calculator — '+e.name,[el('p','muted','Estimated 1RM is a calculation, not a tested maximum. Adjust loads to your actual ability.'),grid,summary,results],[apply]);preview();
}
function equipmentForm(gid,eid){
  const e=exercise(state,gid,eid),type=selectField('Equipment',[['machine','Machine / total plate load'],['barbell','Barbell (per side)'],['dumbbell','Dumbbell (per hand)']],e.equipment.type),bar=field('Unloaded bar weight (lb)','number',e.equipment.barWeight,{min:0,max:1000,step:'any'}),plates=field('Available plate sizes (lb, comma separated)','text',e.equipment.plates.join(', '));
  showModal('Equipment — '+e.name,[type.wrap,bar.wrap,plates.wrap],[button('Save',()=>guarded(async()=>{const cfg={type:type.input.value,barWeight:number(bar.input.value,0,1000,'Bar weight'),plates:plates.input.value.split(',').map(v=>number(v.trim(),.25,1000,'Plate size'))};await commit(s=>exercise(s,gid,eid).equipment=cfg);closeModal();say('Equipment saved.')}))]);
}
function groupList(){
  const list=el('div','gl-list'),mode=selectField('Sort order',[['user','User order'],['alpha','Alphabetical']],state.sort);
  function draw(){list.replaceChildren();const groups=state.sort==='alpha'?[...state.groups].sort((a,b)=>a.name.localeCompare(b.name)):state.groups;groups.forEach((g,i)=>{const row=el('div','gl-item');row.append(el('span','name',g.name));if(state.sort==='user'){for(const [direction,text] of [[-1,'↑'],[1,'↓']]){const b=button(text,()=>guarded(async()=>{await commit(s=>{const n=s.groups.findIndex(x=>x.id===g.id),target=n+direction;if(n>=0&&target>=0&&target<s.groups.length)[s.groups[n],s.groups[target]]=[s.groups[target],s.groups[n]]});draw()}));b.setAttribute('aria-label','Move '+g.name+(direction<0?' up':' down'));b.disabled=i+direction<0||i+direction>=groups.length;row.append(b)}}const options=button('⋯',()=>showModal(g.name,[el('p','muted','Manage muscle group')],[button('Edit',()=>editEntity(g.id)),button('Delete',()=>deleteEntity(g.id),'danger')]),'icon-control');options.setAttribute('aria-label','Options for '+g.name);row.append(options);list.append(row)})}
  mode.input.addEventListener('change',()=>guarded(async()=>{await commit(s=>s.sort=mode.input.value);draw()}));draw();showModal('Muscle Group List',[mode.wrap,list]);
}
function newSession(routine=null){
  const name=field('Workout name','text',routine?.name||'Workout',{maxlength:200});
  showModal('Start workout',[name.wrap,el('p','muted','Current weights and reps are retained as your starting values. Completion marks reset for the new session.')],[button('Start',()=>guarded(async()=>{await commit(s=>startSession(s,name.input.value,routine?.exerciseIds??null),{snapshot:true});closeModal();say('Workout started. Mark each completed set.')}))]);
}
function routines(){
  const list=el('div','history-list');if(!state.routines.length)list.append(el('p','muted','Build a routine from your existing exercises.'));
  for(const r of state.routines){const item=el('div','history-item');item.append(el('h4','',r.name),el('p','muted',r.exerciseIds.length+' exercises'),button('Start',()=>newSession(r)),button('Edit',()=>routineForm(r)),button('Delete',()=>guarded(async()=>{if(!confirm('Delete this routine?'))return;await commit(s=>s.routines=s.routines.filter(x=>x.id!==r.id),{snapshot:true});routines()}),'danger'));list.append(item)}
  showModal('Workout routines',[list],[button('+ New routine',()=>routineForm())]);
}
function routineForm(old=null){
  const name=field('Routine name','text',old?.name||'',{maxlength:200}),list=el('div'),selected=new Set(old?.exerciseIds??[]);
  for(const g of state.groups){if(!g.exercises.length)continue;list.append(el('h4','',g.name));for(const e of g.exercises){const f=field(e.name,'checkbox');f.input.checked=selected.has(e.id);f.input.addEventListener('change',()=>f.input.checked?selected.add(e.id):selected.delete(e.id));list.append(f.wrap)}}
  showModal(old?'Edit routine':'New routine',[name.wrap,list],[button('Save',()=>guarded(async()=>{if(!name.input.value.trim()||!selected.size)throw new Error('Enter a routine name and select exercises.');await commit(s=>{const r={id:old?.id??uid(),name:name.input.value.trim(),exerciseIds:[...selected]};if(old)s.routines=s.routines.map(x=>x.id===old.id?r:x);else s.routines.push(r)},{snapshot:!!old});routines();say('Routine saved.')}))]);
}
function history(){
  const names=new Map();for(const h of state.history)for(const t of h.sets)names.set(t.exerciseId,t.exerciseName);for(const g of state.groups)for(const e of g.exercises)if(names.has(e.id))names.set(e.id,e.name);
  const select=selectField('Exercise progress',[['','Choose an exercise'],...names],''),stats=el('div'),canvas=el('canvas','progress-chart');canvas.setAttribute('role','img');canvas.setAttribute('aria-label','Highest completed load by workout');canvas.hidden=true;
  function draw(){stats.replaceChildren();canvas.hidden=true;const rows=progress(state,select.input.value);if(!rows.length)return;const best=Math.max(...rows.map(r=>r.weight));stats.append(el('p','','Heaviest completed set: '+best+' lb'),el('p','muted','Latest session volume: '+rows.at(-1).volume.toLocaleString()+' lb · '+rows.length+' sessions'));canvas.hidden=false;canvas.width=500;canvas.height=150;const c=canvas.getContext('2d');c.clearRect(0,0,500,150);c.strokeStyle='#48d6c3';c.fillStyle='#f2deaa';c.lineWidth=3;c.beginPath();rows.forEach((r,i)=>{const x=20+(rows.length===1?230:i*460/(rows.length-1)),y=130-r.weight/Math.max(1,best)*105;i?c.lineTo(x,y):c.moveTo(x,y)});c.stroke();rows.forEach((r,i)=>{const x=20+(rows.length===1?230:i*460/(rows.length-1)),y=130-r.weight/Math.max(1,best)*105;c.beginPath();c.arc(x,y,4,0,Math.PI*2);c.fill()});stats.append(el('p','muted','First: '+rows[0].weight+' lb · Latest: '+rows.at(-1).weight+' lb'))}
  select.input.addEventListener('change',draw);const list=el('div','history-list');if(!state.history.length)list.append(el('p','muted','No saved sessions yet. Start a workout, mark your sets complete, and finish the workout.'));
  for(const h of [...state.history].reverse()){const item=el('details','history-item');item.append(el('summary','',h.name+' · '+new Date(h.finishedAt).toLocaleString()+' · '+h.sets.length+' sets'));for(const t of h.sets)item.append(el('p','muted',t.exerciseName+' • '+t.label+' • '+t.weight+' lb × '+t.reps));list.append(item)}
  showModal('History & progress',[select.wrap,stats,canvas,list]);
}
let timerEnd=0,timerRemaining=0,timerInterval=null,timerPaused=false;
function drawTimer(){timerRemaining=timerPaused?timerRemaining:Math.max(0,Math.ceil((timerEnd-Date.now())/1000));$('timerText').textContent=Math.floor(timerRemaining/60)+':'+String(timerRemaining%60).padStart(2,'0');if(timerRemaining===0&&!timerPaused){clearInterval(timerInterval);timerInterval=null;$('timerText').textContent='Rest complete';$('timerToggle').disabled=true;say('Rest complete.');if(navigator.vibrate)navigator.vibrate(150)}}
function startTimer(seconds){clearInterval(timerInterval);timerPaused=false;timerRemaining=seconds;timerEnd=Date.now()+seconds*1000;$('timer').hidden=false;$('timerToggle').textContent='Pause';$('timerToggle').disabled=false;drawTimer();timerInterval=setInterval(drawTimer,250)}
function stopTimer(){clearInterval(timerInterval);timerInterval=null;$('timer').hidden=true;}
async function exportData(){const latest=await store.read('current');const blob=new Blob([JSON.stringify(makeBackup(latest),null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=el('a');a.href=url;a.download='body-sculpt-backup-'+new Date().toISOString().slice(0,10)+'.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);say('Backup exported.')}
async function importData(file){if(!file||file.size>100_000_000)throw new Error('Choose a JSON backup under 100 MB.');const raw=JSON.parse(await file.text()),parsed=parseBackup(raw);const warnings=parsed.migrationNotes.length?' Review migration notes: '+parsed.migrationNotes.join(' '):'';
  if(!confirm('Import '+parsed.groups.length+' groups and '+parsed.history.length+' workout sessions? Current data will be saved to Recovery.'+warnings))return;
  state=await store.replace(makeBackup(parsed));cloud?.schedule();channel?.postMessage('update');closePanel();showHome();render();say('Import complete.'+warnings);}
async function recovery(){const meta=await store.read('recoveryMeta'),prev=await store.read('recovery');showModal('Recovery',[el('p','muted',meta?'Snapshot from '+new Date(meta.date).toLocaleString():'Initial migration or starting snapshot.'),el('p','',prev?prev.groups.length+' groups · '+prev.history.length+' saved sessions':'No snapshot available.'),...state.migrationNotes.map(n=>el('p','recovery-note',n))],[button('Restore snapshot',()=>guarded(async()=>{if(!confirm('Restore the recovery snapshot? Your current data will become the next recovery snapshot.'))return;state=await store.recover();cloud?.schedule();channel?.postMessage('update');closeModal();closePanel();showHome();render();say('Recovery snapshot restored.')}))]);}
function bind(id,fn){$(id).addEventListener('click',fn)}
function initBindings(){
  bindPageSwipes();bind('plateCalculatorBtn',showPlateCalculator);bind('calculatorBack',()=>{showHome();$('plateCalculatorBtn').focus({preventScroll:true})});
  bind('settingsBtn',()=>{if($('settingsPage').hidden)showSettings();else showHome()});bind('settingsBack',()=>{showHome();$('settingsBtn').focus()});$('settingsBtn').setAttribute('aria-expanded','false');
  document.addEventListener('pointerdown',e=>{if(tileRevealed&&!tileRevealed.contains(e.target))hideTileActions()});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&tileRevealed){hideTileActions();e.preventDefault()}});

  bind('syncBtn',()=>guarded(async()=>{if(!cloud)return;await cloud.sync();state=cloud.store.state??state;if(cloud.conflict)resolveConflict();else if(modal.hidden)render()}));
  bind('logoutBtn',()=>guarded(logout));

  bind('addGroup',()=>editEntity());bind('groupList',groupList);bind('gridToggleBtn',()=>guarded(()=>commit(s=>s.gridCols=s.gridCols%3+1)));bind('historyBtn',history);bind('routinesBtn',routines);bind('exportBtn',()=>guarded(exportData));bind('importBtn',()=>$('importFile').click());bind('recoveryBtn',()=>guarded(recovery));
  $('importFile').addEventListener('change',e=>{const file=e.target.files[0];e.target.value='';if(file)guarded(()=>importData(file))});
  bind('resetBtn',()=>{if(confirm('Reset all Body Sculpt 2.0 groups, workouts and history? A recovery snapshot will be retained.'))guarded(async()=>{await commit(s=>Object.assign(s,initialState()),{snapshot:true});closePanel();showHome();say('Reset complete. Recovery snapshot saved.')})});
  $('modalOverlay').addEventListener('click',closeModal);$('panelOverlay').addEventListener('click',closePanel);
  document.addEventListener('keydown',e=>{const target=!modal.hidden?modal:!panel.hidden?panel:null;if(!target)return;if(e.key==='Escape'){e.preventDefault();target===modal?closeModal():closePanel()}else if(e.key==='Tab'){const nodes=[...target.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), summary, [tabindex="0"]')].filter(n=>n.offsetParent!==null);const first=nodes[0],last=nodes.at(-1);if(first&&e.shiftKey&&(document.activeElement===first||!nodes.includes(document.activeElement))){e.preventDefault();last.focus()}else if(last&&!e.shiftKey&&(document.activeElement===last||!nodes.includes(document.activeElement))){e.preventDefault();first.focus()}}});
  bind('timerStop',stopTimer);bind('timerToggle',()=>{if(timerPaused){timerPaused=false;timerEnd=Date.now()+timerRemaining*1000;$('timerToggle').textContent='Pause'}else{drawTimer();timerPaused=true;$('timerToggle').textContent='Resume'}drawTimer()});
  window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();installPrompt=e;$('installBtn').hidden=false});bind('installBtn',async()=>{if(installPrompt){await installPrompt.prompt();installPrompt=null;$('installBtn').hidden=true}});
}
function authStatus(message){$('authStatus').textContent=message}
function syncStatus(message){$('syncState').textContent=message;const a=$('syncAlert');a.hidden=!/conflict|unavailable|missing|offline/i.test(message);$('settingsBtn').title=a.hidden?'Settings':message}
function clearAccount(){
  $('authRecoveryBtn')?.remove();accountEpoch++;accountLoading=false;
  channel?.close();channel=null;cloud?.close();cloud=null;store=null;state=null;account=null;
  stopTimer();modal.hidden=true;panel.hidden=true;$('modalOverlay').hidden=true;$('panelOverlay').hidden=true;activeGroup=null;modalReturn=null;panelReturn=null;
  modal.replaceChildren();panel.replaceChildren();$('groupsRoot').replaceChildren();$('sessionBar').replaceChildren();$('plateCalculatorRoot').replaceChildren();$('accountEmail').textContent='';
  showHome();header.hidden=true;main.hidden=true;setLayers();$('authGate').hidden=false;
}
async function openAccount(user){
  if(!user?.id||accountLoading||account?.id===user.id)return;
  clearAccount();accountLoading=true;const epoch=accountEpoch;
  authStatus('Loading your workout account…');$('authRecoveryBtn')?.remove();let connected;
  try{
    connected=await CloudSync.open(client,user.id,{online:()=>navigator.onLine,status:message=>{if(epoch===accountEpoch)syncStatus(message)},changed:next=>{if(epoch===accountEpoch){state=next;if(modal.hidden)render();else say('Cloud data refreshed. Close this dialog to see changes.')}}});
    if(epoch!==accountEpoch){connected.close();return}
    cloud=connected;store=connected.store;state=store.state;account=user;
    $('accountEmail').textContent=user.email??'Signed in';$('authGate').hidden=true;header.hidden=false;main.hidden=false;
    render();setLayers();say(state.migrationNotes.length?'Migration complete with notes. Open Recovery to review.':'Ready. Local changes sync to your account.');
    if('BroadcastChannel'in window){channel=new BroadcastChannel('workout-master:'+user.id);channel.onmessage=async()=>{try{if(epoch!==accountEpoch)return;const bundle=await store.bundle();if(epoch!==accountEpoch)return;state=bundle.current;store.state=state;if(modal.hidden)render();cloud?.schedule()}catch(e){fail(e)}}}
    if(!cloud.conflict)cloud.sync().then(()=>{if(epoch===accountEpoch&&cloud?.conflict)syncStatus('Sync conflict — use Sync now to resolve.')});
  }catch(e){if(epoch===accountEpoch){connected?.close();authStatus(e.message||'Unable to load your account. Try again.');$('authPassword').value='';
    try{const temp=new Store(await openDatabase(globalThis.indexedDB,accountDatabaseName(user.id)));const snapshot=await temp.read('recovery');temp.db.close();if(snapshot&&epoch===accountEpoch){const restore=button('Restore this account’s recovery snapshot',()=>guarded(async()=>{if(!confirm('Restore the local recovery snapshot for this signed-in account?'))return;const session=await client.auth.getSession();if(session.data?.session?.user?.id!==user.id)throw new Error('Sign into this account again.');const local=new Store(await openDatabase(globalThis.indexedDB,accountDatabaseName(user.id)));try{await local.recover()}finally{local.db.close()}await openAccount(user)}));restore.id='authRecoveryBtn';$('authGate').append(restore)}}catch{}}}
  finally{if(epoch===accountEpoch)accountLoading=false}
}
function downloadBackup(data,name){const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=el('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
function resolveConflict(){
  const conflict=cloud?.conflict;if(!conflict)return;
  const text=el('p','muted','This account has changed in the cloud since your last local save. Neither version has been overwritten. Export backups before choosing.');
  const actions=[button('Export local backup',()=>guarded(exportData))];
  if(conflict.remote){actions.push(button('Export cloud backup',()=>guarded(async()=>downloadBackup(makeBackup(decodeProfile(conflict.remote.data)),'body-sculpt-cloud-conflict.json'))));
    actions.push(button('Use cloud version',()=>guarded(async()=>{if(!confirm('Replace this device’s local account data with the cloud version? A local recovery snapshot will be retained.'))return;if(await cloud.resolve('remote')){state=cloud.store.state;closeModal();render();say('Cloud version restored.')}else resolveConflict()})))}
  actions.push(button('Keep local version',()=>guarded(async()=>{if(!confirm('Replace the cloud profile for this account with the local version? Export the cloud backup first if needed.'))return;if(await cloud.resolve('local')){state=cloud.store.state;closeModal();render();say('Local version synced.')}else resolveConflict()})));
  showModal('Resolve sync conflict',[text],actions)
}
async function logout(){
  if(!cloud)return;
  const synced=await cloud.sync();if(!synced&&!confirm('Cloud sync is incomplete. Your changes remain in this account’s local cache on this device. Log out anyway?'))return;
  const result=await client.auth.signOut({scope:'local'});if(result.error)throw new Error('Could not sign out. '+result.error.message);
  clearAccount();authStatus('Signed out.');$('authPassword').value='';
}
async function authAction(kind){
  const email=$('authEmail').value.trim(),password=$('authPassword').value;
  if(!email||((kind!=='reset')&&!password)){authStatus('Enter your email'+(kind==='reset'?'.':' and password.'));return}
  if(kind==='signup'&&password.length<6){authStatus('Use at least 6 characters for your password.');return}
  authStatus(kind==='signin'?'Signing in…':kind==='signup'?'Creating account…':'Requesting reset…');
  try{
    const redirectTo=location.origin+location.pathname;
    const response=kind==='signin'?await client.auth.signInWithPassword({email,password}):kind==='signup'?await client.auth.signUp({email,password,options:{emailRedirectTo:redirectTo}}):await client.auth.resetPasswordForEmail(email,{redirectTo});
    if(response.error)throw response.error;
    if(kind==='reset'){authStatus('If an account exists for that email, a reset link will be sent.');return}
    if(response.data?.session&&response.data?.user){$('authPassword').value='';await openAccount(response.data.user)}
    else authStatus('Check your email to confirm the account, then log in.');
  }catch(e){authStatus(e.message||'Authentication failed.')}
}
function passwordRecovery(){
  clearAccount();const gate=$('authGate');$('authForm').hidden=true;
  const existing=$('recoveryForm');if(existing)return;
  const recovery=el('div');recovery.id='recoveryForm';const pass=field('New password','password','',{autocomplete:'new-password',minlength:6});recovery.append(pass.wrap,button('Update password',async()=>{try{if(pass.input.value.length<6)throw new Error('Use at least 6 characters.');const r=await client.auth.updateUser({password:pass.input.value});if(r.error)throw r.error;recovery.remove();$('authForm').hidden=false;pass.input.value='';const result=await client.auth.signOut({scope:'local'});if(result.error)throw result.error;authStatus('Password updated. Please log in.')}catch(e){authStatus(e.message)}}));gate.append(recovery);authStatus('Choose a new password.');
}
async function boot(){
  initBindings();main.hidden=true;header.hidden=true;
  try{
    if(!globalThis.supabase?.createClient)throw new Error('Account library unavailable. Reconnect and reload.');
    client=globalThis.supabase.createClient(SUPABASE_URL,SUPABASE_PUBLISHABLE_KEY);
    $('authForm').addEventListener('submit',e=>{e.preventDefault();guarded(()=>authAction('signin'))});
    bind('signUpBtn',()=>guarded(()=>authAction('signup')));
    bind('resetPasswordBtn',()=>guarded(()=>authAction('reset')));
    client.auth.onAuthStateChange((event,session)=>{setTimeout(()=>{
      if(event==='PASSWORD_RECOVERY'){passwordRecovery();return}
      if(event==='SIGNED_OUT'){clearAccount();authStatus('Signed out.');return}
      if(event==='SIGNED_IN'&&account&&session?.user?.id!==account.id){openAccount(session.user)}
    },0)});
    const {data,error}=await client.auth.getSession();if(error)throw error;
    if(data?.session?.user){
      if(location.hash.includes('type=recovery'))return;
      await openAccount(data.session.user);
    }
    window.addEventListener('online',()=>cloud?.sync());
    window.addEventListener('focus',()=>{if(cloud&&!busy)cloud.sync()});
    setInterval(()=>{if(cloud&&!busy&&document.visibilityState==='visible'&&!cloud.conflict)cloud.sync()},30000);
  }catch(e){authStatus(e.message||'Could not initialize account login.');}
  if('serviceWorker'in navigator){navigator.serviceWorker.register('./service-worker.js').catch(e=>console.warn('Offline installation unavailable',e))}
}
boot();

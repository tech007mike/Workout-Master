import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)('playwright');
import {createServer} from 'node:http';
import {readFile,mkdir} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import assert from 'node:assert/strict';
const A='11111111-1111-4111-8111-111111111111',B='22222222-2222-4222-8222-222222222222',stamp='2026-01-01T00:00:00.000Z';
const legacy={schemaVersion:1,appData:{version:1,setLabels:['Warm Up','1'],groups:[{id:'g1',name:'Legs',img:'',exercises:[{id:'e1',name:'Bench',img:'',setLabels:['Warm Up','1']}]}]},workouts:{'BSCULPT::Legs::Bench::Warm Up':{weight:100,set:8}},settings:{gridCols:3,groupSortMode:'user'}};
const profiles=new Map([[A,{data:legacy,updated_at:stamp}]]);
const sdk=`window.supabase={createClient(){
  const accounts={'a@example.test':{id:'${A}',email:'a@example.test'},'b@example.test':{id:'${B}',email:'b@example.test'}};
  let user=JSON.parse(localStorage.getItem('mock-auth')||'null');let listener;
  const auth={getSession:async()=>({data:{session:user?{user}:null}}),onAuthStateChange(fn){listener=fn;return {data:{subscription:{unsubscribe(){}}}}},
    signInWithPassword:async({email,password})=>{if(!accounts[email]||password!=='test-password')return {error:{message:'Invalid credentials'}};user=accounts[email];localStorage.setItem('mock-auth',JSON.stringify(user));listener?.('SIGNED_IN',{user});return {data:{user,session:{user}}}},
    signOut:async()=>{user=null;localStorage.removeItem('mock-auth');listener?.('SIGNED_OUT',null);return {error:null}},
    signUp:async()=>({data:{session:null}}),resetPasswordForEmail:async()=>({data:{}})};
  return {auth,from(table){let action='read',filters={},payload;const chain={select(){return chain},eq(k,v){filters[k]=v;return chain},insert(v){action='insert';payload=v;return chain},update(v){action='update';payload=v;return chain},async maybeSingle(){const response=await fetch('/mock', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({user:user?.id,table,action,filters,payload})});return response.json()}};return chain}}
}}`;
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png'};
let base;
const server=createServer(async(req,res)=>{try{
 const pathname=new URL(req.url,'http://localhost').pathname;
 if(pathname==='/test-sdk.js'){res.setHeader('Content-Type','text/javascript');res.end(sdk);return}
 if(pathname==='/mock'){
  const buffers=[];for await(const c of req)buffers.push(c);const {user,table,action,filters,payload}=JSON.parse(Buffer.concat(buffers).toString());
  const id=action==='insert'?payload.user_id:filters.user_id;let reply;
  if(user!==id||table!=='body_sculpt_profiles')reply={error:{message:'RLS blocked'}};
  else if(action==='read')reply={data:profiles.get(id)??null};
  else if(action==='insert'){if(profiles.has(id))reply={error:{code:'23505'}};else{profiles.set(id,{data:payload.data,updated_at:payload.updated_at});reply={data:{updated_at:payload.updated_at}}}}
  else if(action==='update'){if(profiles.get(id)?.updated_at!==filters.updated_at)reply={data:null};else{profiles.set(id,{data:payload.data,updated_at:payload.updated_at});reply={data:{updated_at:payload.updated_at}}}}
  res.setHeader('Content-Type','application/json');res.end(JSON.stringify(reply));return
 }
 const root=resolve('.'),path=resolve(root,'.'+pathname.replace(/\/$/,'/index.html'));if(!path.startsWith(root+'/'))throw Error('Invalid path');
 res.setHeader('Content-Type',mime[extname(path)]||'application/octet-stream');let bytes=await readFile(path);
 if(path.endsWith('/index.html')||path.endsWith('/service-worker.js'))bytes=bytes.toString().replaceAll('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2',base+'/test-sdk.js');
 res.end(bytes);
}catch(e){res.writeHead(404).end()}});
await new Promise((ok,err)=>{server.on('error',err);server.listen(0,'127.0.0.1',ok)});base='http://127.0.0.1:'+server.address().port;
let browser;
try{
 browser=await chromium.launch({headless:true});
 const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,acceptDownloads:true});
 const page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
 const login=async(email)=>{await page.locator('#authEmail').fill(email);await page.locator('#authPassword').fill('test-password');await page.getByRole('button',{name:'Log in',exact:true}).click();await page.locator('#mainContent').waitFor();assert.equal(await page.locator('#accountEmail').textContent(),email)};
 const open=async()=>{await page.getByRole('button',{name:'Open Legs'}).click();await page.getByRole('heading',{name:'Bench'}).waitFor()};
 const close=async()=>page.getByRole('button',{name:'Close',exact:true}).click();
 const settings=async()=>{if(!await page.locator('#settingsPage').isVisible())await page.getByRole('button',{name:'Settings',exact:true}).click()};
 const back=async()=>{if(await page.locator('#settingsPage').isVisible())await page.getByRole('button',{name:'‹ Back'}).click()};
 const options=async()=>page.getByRole('button',{name:'Options for Bench'}).click();
 const synced=async()=>{await settings();await page.getByRole('button',{name:'Sync now'}).click();await page.waitForFunction(()=>document.querySelector('#syncState').textContent==='Synced');await back()};
 const logOut=async()=>{await settings();await page.getByRole('button',{name:'Log out'}).click()};
 await mkdir('browser-screenshots',{recursive:true});
 await page.goto(base+'/');await page.getByRole('button',{name:'Log in',exact:true}).waitFor();assert.equal(await page.locator('#mainContent').isVisible(),false);
 await login('a@example.test');
 assert.equal(await page.locator('.tile-actions:visible').count(),0);
 assert.equal(await page.getByRole('button',{name:'Delete Legs'}).count(),0);
 assert.equal(await page.locator('#settingsPage').isVisible(),false);
 assert.equal(await page.getByRole('button',{name:'Export',exact:true}).count(),0);
 await page.screenshot({path:'browser-screenshots/workout-grid.png'});
 const touch=await ctx.newCDPSession(page);
 const swipe=async(x1,y1,x2,y2)=>{await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:x1,y:y1}]});for(let i=1;i<=8;i++){await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x1+(x2-x1)*i/8,y:y1+(y2-y1)*i/8}]});await page.waitForTimeout(16)}await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})};
 // A vertical gesture is not page navigation.
 await swipe(200,450,205,555);assert.equal(await page.locator('#plateCalculatorPage').isVisible(),false);
 // A horizontal gesture starting on a tile cannot open the exercise panel or reveal long-press actions.
 await swipe(105,120,28,120);await page.locator('#plateCalculatorPage').waitFor();assert.equal(await page.locator('#panel').isVisible(),false);assert.equal(await page.locator('.tile-actions:visible').count(),0);
 const output=page.locator('.plate-result');assert.match(await output.innerText(),/Plates per side[\s\S]*45 lb[\s\S]*× 1[\s\S]*Loaded weight: 135 lb/);
 await page.screenshot({path:'browser-screenshots/plate-calculator.png'});
 await page.getByLabel('Target weight (lb)').fill('225');assert.match(await output.innerText(),/45 lb[\s\S]*× 2[\s\S]*Loaded weight: 225 lb/);
 await page.getByLabel('Target weight (lb)').fill('44');assert.match(await output.innerText(),/below the empty bar/);
 await page.getByLabel('Target weight (lb)').fill('136');assert.match(await output.innerText(),/Unmatched: 1 lb total/);
 await page.getByLabel('Equipment',{exact:true}).selectOption('machine');await page.getByLabel('Target weight (lb)').fill('100');assert.match(await output.innerText(),/Total plates[\s\S]*45 lb[\s\S]*× 2[\s\S]*10 lb[\s\S]*× 1/);
 await page.locator('.plate-custom summary').click();await page.getByLabel('Available plates (lb, comma separated)').fill('oops');assert.match(await output.innerText(),/Plate size is invalid/);await page.getByLabel('Available plates (lb, comma separated)').fill('45, 25, 10, 5, 2.5');
 await swipe(90,710,280,710);await page.locator('#workoutPage').waitFor();await page.waitForTimeout(450);
 await page.getByRole('button',{name:'Open plate calculator'}).click();await page.locator('#plateCalculatorPage').waitFor();assert.equal(await page.getByLabel('Target weight (lb)').inputValue(),'100');await page.getByRole('button',{name:'‹ Home'}).click();await page.locator('#workoutPage').waitFor();

 const legs=page.getByRole('button',{name:'Open Legs'}),box=await legs.boundingBox();await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await page.waitForTimeout(680);await page.mouse.up();
 await page.getByRole('button',{name:'Edit Legs'}).waitFor();assert.equal(await page.locator('#panel').isVisible(),false);await page.screenshot({path:'browser-screenshots/long-press.png'});
 await page.getByRole('button',{name:'Settings',exact:true}).click();assert.equal(await page.locator('.tile-actions:visible').count(),0);await page.screenshot({path:'browser-screenshots/settings.png'});await back();
 await legs.focus();await page.keyboard.press('Shift+F10');await page.getByRole('button',{name:'Edit Legs'}).waitFor();await page.keyboard.press('Escape');assert.equal(await page.locator('.tile-actions:visible').count(),0);
 await open();assert.equal(await page.locator('.plate-grid,.plate-info,.equipment-note').count(),0);assert.equal(await page.getByRole('button',{name:'Delete exercise',exact:true}).count(),0);assert.equal(await page.getByRole('button',{name:'Mark complete'}).count(),0);await page.screenshot({path:'browser-screenshots/exercise.png'});assert.equal(await page.locator('.weight-input').first().inputValue(),'100');
 await options();await page.getByRole('button',{name:'Edit exercise',exact:true}).click();await page.getByRole('button',{name:'Save',exact:true}).click();await page.locator('#modal').waitFor({state:'hidden'});assert.equal(await page.locator('.weight-input').first().inputValue(),'100');await close();
 await settings();await page.locator('#importFile').setInputFiles({name:'invalid.json',mimeType:'application/json',buffer:Buffer.from('{"bad":true}')});await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Unrecognized'));await back();await open();assert.equal(await page.locator('.weight-input').first().inputValue(),'100');
 await options();await page.getByRole('button',{name:'Calculator',exact:true}).click();await page.getByRole('button',{name:'Apply sets'}).click();await page.locator('#modal').waitFor({state:'hidden'});assert.deepEqual(await page.locator('.weight-input').evaluateAll(a=>a.map(i=>i.value)),['70','140','112','90','72']);await close();
 await page.getByRole('button',{name:'Start workout'}).click();await page.getByRole('button',{name:'Start',exact:true}).click();await page.locator('#modal').waitFor({state:'hidden'});await open();await page.getByRole('button',{name:'Mark complete'}).first().click();await page.getByRole('button',{name:'✓ Complete'}).waitFor();await page.getByRole('button',{name:'Stop',exact:true}).click();await close();await page.getByRole('button',{name:'Finish',exact:true}).click();await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Workout saved'));
 await page.getByRole('button',{name:'History & progress'}).click();assert.match(await page.locator('#modal').innerText(),/1 sets/);await close();await synced();assert.equal(profiles.get(A).data.schemaVersion,2);assert.equal(profiles.get(A).data.state.history.length,1);
 await settings();const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Export',exact:true}).click()]);assert.equal(JSON.parse(await readFile(await download.path(),'utf8')).state.history.length,1);
 await page.getByRole('button',{name:'Reset workout data'}).click();await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Reset complete'));await settings();await page.getByRole('button',{name:'Recovery'}).click();await page.getByRole('button',{name:'Restore snapshot'}).click();await page.locator('#modal').waitFor({state:'hidden'});await open();assert.equal(await page.locator('.weight-input').first().inputValue(),'70');await close();await synced();
 await logOut();await page.getByRole('button',{name:'Log in',exact:true}).waitFor();assert.equal(await page.locator('#mainContent').isVisible(),false);
 await login('b@example.test');await page.getByRole('button',{name:'Open plate calculator'}).click();assert.equal(await page.getByLabel('Target weight (lb)').inputValue(),'135');await page.getByRole('button',{name:'‹ Home'}).click();await page.getByRole('button',{name:'Open Legs'}).click();assert.equal(await page.locator('.exercise-card').count(),0);await close();await synced();assert.equal(profiles.get(B).data.state.history.length,0);
 await logOut();await page.getByRole('button',{name:'Log in',exact:true}).waitFor();await login('a@example.test');await open();assert.equal(await page.locator('.weight-input').first().inputValue(),'70');await close();
 await page.evaluate(()=>navigator.serviceWorker.ready);await page.waitForFunction(()=>!!navigator.serviceWorker.controller);await ctx.setOffline(true);await page.reload();await page.getByRole('button',{name:'Open Legs'}).waitFor();await open();assert.equal(await page.locator('.weight-input').first().inputValue(),'70');assert.deepEqual(errors,[]);
 console.log('PASS: mocked Supabase login, legacy cloud migration, edits, invalid import, calculator, history, cloud sync, recovery, export, logout and account isolation, offline cached account, mobile viewport, hidden settings, long press, standalone calculator, touch swipes, no plate rows');await ctx.close();
}finally{await browser?.close();server.close()}

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync(new URL('../app.js',import.meta.url),'utf8');
const block=source.slice(source.indexOf('function kioskSubmissionId()'),source.indexOf('// ─── SSN formatting'));
const uuid='c5b24fc1-3f37-4caa-8589-87ad18ee6fad';
function fixture(fetcher){
  let resumed=false;
  const nodes=new Map(),steps=[],requests=[];
  const node=id=>{if(!nodes.has(id))nodes.set(id,{style:{display:id==='app'?'flex':'none'},disabled:false,textContent:''});return nodes.get(id);};
  const c={window:{location:{hostname:'kiosk.example.invalid'},crypto:{randomUUID:()=>uuid},_kioskSessionUser:'Badge 42'},wiz:{step:3,charges:[]},
    document:{getElementById:node},readForm:()=>({inmate:{lastName:'Synthetic'},arresting:{},charges:[]}),showStep:n=>steps.push(n),
    stationToken:'synthetic-station-token',resumeStationLogin(){resumed=true;},JAIL_API_BASE:'https://jail.example.invalid/api',AbortController,Uint8Array,setTimeout:()=>1,clearTimeout(){},postSubmitTimer:null,POST_SUBMIT_LOCK_MS:90000,kioskLogout(){},
    fetch:async(url,options)=>{requests.push(JSON.parse(options.body));return fetcher(url,options);},
  };
  vm.runInNewContext(block,c);return{c,node,steps,requests,get resumed(){return resumed;}};
}
const receipt=()=>({ok:true,json:async()=>({id:'K'+uuid,receivedAt:'2026-11-30T12:00:00Z'})});
test('network failures retain the form and retry the same arrival reference; only a matching receipt reaches Done',async()=>{
  let attempt=0;const f=fixture(async()=>{if(++attempt===1)throw new TypeError('Failed to fetch');return receipt();});
  await f.c.submitIntake();
  assert.equal(f.steps.length,0);assert.equal(f.node('submitErr').style.display,'block');assert.match(f.node('submitErr').textContent,/No receipt/);
  assert.equal(f.node('submitBtn').disabled,false);
  await f.c.submitIntake();assert.deepEqual(f.steps,[-1]);
  assert.equal(f.requests[0].submissionId,f.requests[1].submissionId);
  assert.equal(f.requests[1].kioskSessionUser,'Badge 42');assert.match(f.node('doneMsg').textContent,/Queued for booking/);
});
test('HTTP rejection, malformed confirmation and mismatched receipts never become success',async()=>{
  for(const response of [{ok:false,status:409},{ok:false,status:500},{ok:true,json:async()=>({})},{ok:true,json:async()=>({id:'another-arrival'})}]){
    const f=fixture(async()=>response);await f.c.submitIntake();assert.equal(f.steps.length,0);assert.equal(f.node('submitErr').style.display,'block');
  }
});
test('expired station access retains the arrival and stable reference for reauthentication',async()=>{
 const f=fixture(async()=>({ok:false,status:401}));await f.c.submitIntake();assert.equal(f.resumed,true);assert.equal(f.steps.length,0);assert.ok(f.c.wiz.submissionId);assert.equal(f.requests[0].kioskSessionToken,'synthetic-station-token');
});
test('late confirmation cannot dismiss a new officer’s wizard and repeated clicks share one in-flight submit',async()=>{
  let resolve;const pending=new Promise(r=>{resolve=r;});const f=fixture(()=>pending);
  const sending=f.c.submitIntake();await Promise.resolve();await f.c.submitIntake();assert.equal(f.requests.length,1);
  f.c.wiz={step:0,charges:[]};f.node('submitBtn').textContent='New arrival';
  resolve(receipt());await sending;
  assert.equal(f.steps.length,0);assert.equal(f.node('submitBtn').textContent,'New arrival');
});

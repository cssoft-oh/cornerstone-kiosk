import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync(new URL('../app.js',import.meta.url),'utf8');
const block=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
const cancelSource=block('function cancelChargeSearchDelay()','function waitChargeSearch(');
function elements(){const nodes=new Map();return{id:id=>{if(!nodes.has(id))nodes.set(id,{value:'',checked:false,style:{},disabled:false,textContent:''});return nodes.get(id);}};}
test('starting another arrival clears the previous person’s no-SSN decision and restores the required input',()=>{
 const el=elements(),context={window:{},document:{getElementById:el.id},clearTimeout(){},chargeSearchSequence:0,chargeSearchResults:[],renderChargeList(){},showStep(){},wiz:{step:3,charges:[{id:'previous'}]}};
 vm.runInNewContext(cancelSource+block('function resetWizard()','function showStep(')+block('function onNoSsnToggle(e)','window.onNoSsnToggle'),context);
 el.id('noSsn').checked=true;el.id('ssn').disabled=true;el.id('ssnLabelTag').textContent='(optional)';el.id('first').value='Previous person';
 context.resetWizard();assert.equal(el.id('noSsn').checked,false);assert.equal(el.id('ssn').disabled,false);assert.equal(el.id('ssnLabelTag').textContent,'*');assert.equal(el.id('first').value,'');assert.equal(context.wiz.step,0);assert.equal(context.wiz.charges.length,0);
});
test('arresting officers unlock only after the server confirms a shared station session; passwords never remain in the form',async()=>{
 const el=elements();let resets=0,accept=false;const context={window:{},stationEpoch:0,stationToken:'',resumeArrival:false,resumeOperator:'',document:{getElementById:el.id,querySelector:()=>el.id('loginButton')},stationRequest:async(action,body)=>{assert.equal(action,'login');assert.equal(body.operator,'Badge 42');if(!accept)throw Error('Not accepted');return {token:'synthetic-token',expiresAt:'2026-12-03T00:00:00Z',operator:body.operator};},resetWizard(){resets++;},armIdleTimer(){},loadChargeLibrary(){},_initAgencyDatalist(){},_wireArrestLocAutocomplete(){}};
 vm.runInNewContext(block('async function kioskLogin(e)','function kioskLogout()'),context);
 el.id('user').value='Badge 42';el.id('pw').value='synthetic-password';await context.kioskLogin({preventDefault(){}});assert.equal(resets,0);assert.equal(el.id('loginErr').style.display,'block');assert.equal(el.id('pw').value,'');
 accept=true;el.id('pw').value='synthetic-password';await context.kioskLogin({preventDefault(){}});assert.equal(resets,1);assert.equal(context.stationToken,'synthetic-token');assert.equal(context.window._kioskSessionUser,'Badge 42');assert.equal(el.id('lock').style.display,'none');assert.equal(el.id('app').style.display,'flex');assert.equal(el.id('pw').value,'');assert.doesNotMatch(source,/KIOSK_PASS|Welcome1/);
});
test('reauthentication retains the arrival and restores its submit control without resetting the person',()=>{
 const el=elements(),wiz={step:3,charges:[{code:'SYNTHETIC'}],submissionId:'held-reference'},context={window:{_kioskSessionUser:'Badge 42'},document:{getElementById:el.id},clearTimeout(){},idleTimer:null,postSubmitTimer:null,stationToken:'expired',stationEpoch:1,resumeArrival:false,resumeOperator:'',chargeLibrary:[],chargeLibraryLoading:null,chargeLibraryChecked:0,chargeCatalogState:'MI',chargeCatalogRevision:'v1',chargeSearchSequence:0,wiz};
 el.id('first').value='Held synthetic person';el.id('submitBtn').disabled=true;vm.runInNewContext(cancelSource+block('function resumeStationLogin()','function discardHeldArrival()'),context);context.resumeStationLogin();assert.equal(context.wiz,wiz);assert.equal(el.id('first').value,'Held synthetic person');assert.equal(el.id('submitBtn').disabled,false);assert.equal(context.resumeArrival,true);assert.equal(context.stationToken,'');assert.equal(el.id('user').value,'Badge 42');assert.equal(el.id('discardHeldArrival').hidden,false);
});

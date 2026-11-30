import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync(new URL('../app.js',import.meta.url),'utf8');
const block=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
function elements(){const nodes=new Map();return{id:id=>{if(!nodes.has(id))nodes.set(id,{value:'',checked:false,style:{},disabled:false,textContent:''});return nodes.get(id);}};}
test('starting another arrival clears the previous person’s no-SSN decision and restores the required input',()=>{
 const el=elements(),context={window:{},document:{getElementById:el.id},renderChargeList(){},showStep(){},wiz:{step:3,charges:[{id:'previous'}]}};
 vm.runInNewContext(block('function resetWizard()','function showStep(')+block('function onNoSsnToggle(e)','window.onNoSsnToggle'),context);
 el.id('noSsn').checked=true;el.id('ssn').disabled=true;el.id('ssnLabelTag').textContent='(optional)';el.id('first').value='Previous person';
 context.resetWizard();assert.equal(el.id('noSsn').checked,false);assert.equal(el.id('ssn').disabled,false);assert.equal(el.id('ssnLabelTag').textContent,'*');assert.equal(el.id('first').value,'');assert.equal(context.wiz.step,0);assert.equal(context.wiz.charges.length,0);
});
test('arresting officers use the basic identifier/password login and the entered identifier is retained for the audit',()=>{
 const el=elements();let resets=0;const context={window:{},KIOSK_PASS:'synthetic-test-password',document:{getElementById:el.id},resetWizard(){resets++;},armIdleTimer(){},loadChargeLibrary(){},_initAgencyDatalist(){},_wireArrestLocAutocomplete(){}};
 vm.runInNewContext(block('function kioskLogin(e)','function kioskLogout()'),context);
 el.id('user').value='Badge 42';el.id('pw').value='wrong';context.kioskLogin({preventDefault(){}});assert.equal(resets,0);assert.equal(el.id('loginErr').style.display,'block');
 el.id('pw').value='synthetic-test-password';context.kioskLogin({preventDefault(){}});assert.equal(resets,1);assert.equal(context.window._kioskSessionUser,'Badge 42');assert.equal(el.id('lock').style.display,'none');assert.equal(el.id('app').style.display,'flex');assert.equal(el.id('pw').value,'');
});

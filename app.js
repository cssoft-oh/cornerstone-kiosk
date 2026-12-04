// Cornerstone Kiosk — server-validated shared station access.
// The entered operator label is self-reported; Jail staff complete booking.
// Passwords are never embedded here and station tokens stay in memory.
const JAIL_API_BASE = window.CSKioskConfig?.apiBase || 'https://jail.cornerstonetech.online/api';
let stationToken='',stationEpoch=0,resumeArrival=false,resumeOperator='';
const IDLE_LOCK_MS = 5 * 60 * 1000;
const POST_SUBMIT_LOCK_MS = 90 * 1000;

// State
let wiz = { step: 0, charges: [] };
let chargeLibrary = null;
let chargeLibraryLoading = null;
let chargeLibraryChecked=0,chargeLibraryError='',chargeSearchSequence=0,chargeSearchResults=[],chargeCatalogPaged=false,chargeSearchDelay=null;
let chargeCatalogState='',chargeCatalogRevision=null;
let idleTimer = null;
let postSubmitTimer = null;

// ─── Clock ───────────────────────────────────────────────────────────────────
function tickClock() {
  const el = document.getElementById('hdrClock');
  if (!el) return;
  const d = new Date();
  const h = String(d.getHours()).padStart(2, '0');
  const m = String(d.getMinutes()).padStart(2, '0');
  el.textContent = h + ':' + m;
}
setInterval(tickClock, 15 * 1000);
tickClock();

// ─── Login / lock ────────────────────────────────────────────────────────────
async function stationRequest(action,fields={}){
  const token=fields.token||stationToken,controller=new AbortController(),timer=setTimeout(()=>controller.abort(),20000);
  try{
    const response=await fetch(JAIL_API_BASE+'/public/kiosk-session',{method:'POST',headers:{'Content-Type':'text/plain;charset=UTF-8'},body:JSON.stringify({...fields,action,...(action==='login'?{}:{token})}),signal:controller.signal}),body=await response.json();
    if(!response.ok)throw Object.assign(Error(body.error||'Station access is unavailable. Retry.'),{status:response.status});
    if(!['login','logout'].includes(action)&&token!==stationToken)throw Error('The station session changed. Retry with the current session.');return body;
  }finally{clearTimeout(timer);}
}
async function kioskLogin(e) {
  e.preventDefault();
  const user = (document.getElementById('user').value || '').trim();
  const pw = document.getElementById('pw').value || '';
  const errEl = document.getElementById('loginErr');
  if (!user) {
    errEl.textContent = 'Enter your name or badge to unlock the kiosk.';
    errEl.style.display = 'block';
    return false;
  }
  if(resumeArrival&&resumeOperator&&user!==resumeOperator){errEl.textContent='Use the same operator label to resume this arrival, or discard it to start another.';errEl.style.display='block';return false;}
  const button=document.querySelector('#loginForm button[type="submit"]'),epoch=++stationEpoch;
  button.disabled=true;button.textContent='Unlocking station…';errEl.style.display='none';
  try{
    const result=await stationRequest('login',{operator:user,password:pw});
    if(epoch!==stationEpoch){stationRequest('logout',{token:result.token}).catch(()=>{});return false;}
    if(!result.token||!result.expiresAt)throw Error('Jail did not confirm the station session. Retry.');
    stationToken=result.token;window._kioskSessionUser=result.operator;
    document.getElementById('user').value='';document.getElementById('lock').style.display='none';document.getElementById('app').style.display='flex';
    if(!resumeArrival)resetWizard();resumeArrival=false;resumeOperator='';document.getElementById('discardHeldArrival').hidden=true;
    armIdleTimer();loadChargeLibrary();_initAgencyDatalist();_wireArrestLocAutocomplete();
  }catch(error){if(epoch===stationEpoch){errEl.textContent=error.name==='AbortError'?'Station sign-in timed out. Retry; any held arrival is still here.':error.message;errEl.style.display='block';}}
  finally{document.getElementById('pw').value='';if(epoch===stationEpoch){button.disabled=false;button.textContent='Unlock Kiosk';}}
  return false;
}

function kioskLogout() {
  const token=stationToken;stationToken='';stationEpoch++;resumeArrival=false;resumeOperator='';
  window._kioskSessionUser='';chargeLibrary=null;chargeLibraryLoading=null;chargeLibraryChecked=0;chargeLibraryError='';chargeCatalogPaged=false;cancelChargeSearchDelay();chargeSearchSequence++;
  chargeCatalogState='';chargeCatalogRevision=null;
  document.getElementById('pw').value='';document.getElementById('user').value='';
  document.getElementById('discardHeldArrival').hidden=true;
  const button=document.querySelector('#loginForm button[type="submit"]');button.disabled=false;button.textContent='Unlock Kiosk';
  if(token)stationRequest('logout',{token}).catch(()=>{});
  clearTimeout(idleTimer);
  clearTimeout(postSubmitTimer);
  document.getElementById('app').style.display = 'none';
  document.getElementById('lock').style.display = 'flex';
  document.getElementById('user').focus();
  resetWizard();
}
function resumeStationLogin(){
  clearTimeout(idleTimer);clearTimeout(postSubmitTimer);stationToken='';stationEpoch++;resumeArrival=true;resumeOperator=window._kioskSessionUser||'';
  chargeLibrary=null;chargeLibraryLoading=null;chargeLibraryChecked=0;chargeCatalogPaged=false;cancelChargeSearchDelay();chargeSearchSequence++;
  chargeCatalogState='';chargeCatalogRevision=null;
  document.getElementById('app').style.display='none';document.getElementById('lock').style.display='flex';document.getElementById('user').value=resumeOperator;
  const error=document.getElementById('loginErr');error.textContent='Your station session ended. Unlock again to resume this arrival; its entries are still held on this screen.';error.style.display='block';document.getElementById('discardHeldArrival').hidden=false;
  const submit=document.getElementById('submitBtn');submit.disabled=false;submit.textContent='Submit to Booking';
}
function discardHeldArrival(){if(window.confirm('Discard this unfinished arrival and start another?'))kioskLogout();}
window.discardHeldArrival=discardHeldArrival;
// Restart — same signed-in session, wipe the wizard and jump back to
// step 1 for another arrival. Used from the post-submit screen so an
// officer doing back-to-back intakes never has to unlock again.
function restartKiosk() {
  clearTimeout(postSubmitTimer);
  resetWizard();
  armIdleTimer();
}
window.restartKiosk = restartKiosk;

function armIdleTimer() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => { kioskLogout(); }, IDLE_LOCK_MS);
}
['mousemove', 'keydown', 'touchstart', 'click', 'input'].forEach(ev => {
  document.addEventListener(ev, () => {
    if (document.getElementById('app').style.display !== 'none') armIdleTimer();
  }, { passive: true });
});

// ─── Wizard ──────────────────────────────────────────────────────────────────
function resetWizard() {
  cancelChargeSearchDelay();chargeSearchSequence++;chargeSearchResults=[];
  wiz = { step: 0, charges: [] };
  ['last','first','middle','dob','sex','ssn','agency','officerLast','officerFirst','badge','arrestTime','arrestLoc','arrestLocDetails','chargeSearch','notes'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });
  const hint = document.getElementById('arrestLocHint');
  if (hint) hint.textContent = 'Required. Type or pick from suggestions.';
  const ssn = document.getElementById('ssn');
  if (ssn) ssn.style.borderColor = '';
  const noSsn = document.getElementById('noSsn');
  if (noSsn) { noSsn.checked = false; onNoSsnToggle({ target: noSsn }); }
  renderChargeList();
  showStep(0);
  const errEl = document.getElementById('submitErr');
  if (errEl) errEl.style.display = 'none';
  const submit = document.getElementById('submitBtn');
  if (submit) { submit.disabled = false; submit.textContent = 'Submit to Booking'; }
}

function showStep(n) {
  if(n!==2){cancelChargeSearchDelay();chargeSearchSequence++;}
  wiz.step = n;
  [0,1,2,3].forEach(i => {
    const p = document.getElementById('wizStep' + i);
    if (p) p.style.display = i === n ? 'block' : 'none';
  });
  const done = document.getElementById('wizDone');
  if (done) done.style.display = n === -1 ? 'block' : 'none';
  document.querySelectorAll('.progress-step').forEach((el, i) => {
    el.classList.remove('done','active');
    if (n === -1) { el.classList.add('done'); return; }
    if (i < n) el.classList.add('done');
    else if (i === n) el.classList.add('active');
  });
  window.scrollTo(0, 0);
  if (n === 3) renderReview();
}

function wizNext() {
  if (wiz.step === 0) {
    const first = (document.getElementById('first').value || '').trim();
    const last = (document.getElementById('last').value || '').trim();
    const dob = document.getElementById('dob').value || '';
    const sex = document.getElementById('sex').value || '';
    const ssn = (document.getElementById('ssn').value || '').trim();
    if (!last || !first) return alert('Last and first name are required.');
    if (!dob) return alert('Date of birth is required.');
    if (!sex) return alert('Sex is required.');
    const noSsn = !!(document.getElementById('noSsn') && document.getElementById('noSsn').checked);
    if (!noSsn) {
      const digits = ssn.replace(/\D/g, '');
      if (digits.length !== 9) return alert('Enter a full 9-digit SSN, or tick "No SSN available" if the person does not have one.');
    }
  }
  if (wiz.step === 1) {
    const agency = (document.getElementById('agency').value || '').trim();
    const oL = (document.getElementById('officerLast').value || '').trim();
    const oF = (document.getElementById('officerFirst').value || '').trim();
    const badge = (document.getElementById('badge').value || '').trim();
    const loc = (document.getElementById('arrestLoc').value || '').trim();
    if (!agency) return alert('Arresting agency is required.');
    if (!oL || !oF) return alert('Officer last and first name are required.');
    if (!badge) return alert('Badge number is required.');
    if (!loc) return alert('Arrest location is required.');
  }
  if (wiz.step === 2) {
    if (!wiz.charges.length) return alert('Add at least one charge before continuing.');
  }
  if (wiz.step < 3) showStep(wiz.step + 1);
}
function wizPrev() {
  if (wiz.step > 0) showStep(wiz.step - 1);
}

// ─── Charges — autocomplete from Jail's public charge library ────────────────
async function loadChargeLibrary() {
  if(chargeLibraryLoading)return chargeLibraryLoading;
  if(chargeLibraryChecked&&Date.now()-chargeLibraryChecked<5000)return;
  const session=stationToken;
  const pending=(async()=>{
    try{
      let data=await stationRequest('charges',{metadataOnly:true,state:chargeLibrary===null?'':chargeCatalogState,revision:chargeLibrary===null?null:chargeCatalogRevision});if(session!==stationToken)return;
      if(!data||typeof data.state!=='string')throw Error('Charge catalog needs a server update.');
      const revision=data.catalogs?.[data.state]?.revision||null,paged=data.catalogs?.[data.state]?.storage==='chunks';
      if(data.state!==chargeCatalogState||revision!==chargeCatalogRevision)cancelChargeSearchDelay();
      if(paged){chargeLibrary=[];chargeCatalogPaged=true;}
      else if(!data.unchanged){
        if(!Array.isArray(data.rows)&&(!chargeLibrary||revision!==chargeCatalogRevision||data.state!==chargeCatalogState)){data=await stationRequest('charges',{});if(session!==stationToken)return;}
        if(Array.isArray(data.rows))chargeLibrary=data.rows.filter(r=>!r.disabled);else if(!chargeLibrary)chargeLibrary=[];
        chargeCatalogPaged=false;
      }
      chargeCatalogState=data.state||'';chargeCatalogRevision=data.catalogs?.[data.state]?.revision||null;chargeLibraryChecked=Date.now();
      chargeLibraryError=!data.state?'Ask the booking officer to select the agency state in Facility Settings.':!(chargeCatalogPaged?data.catalogs?.[data.state]?.count:chargeLibrary.length)?'No charge codes are configured for '+data.state+'. Ask the booking officer to update the catalog.':'';
    }catch(e){if(session!==stationToken)return;chargeLibrary=[];chargeCatalogPaged=false;chargeLibraryError=e.message;chargeLibraryChecked=0;chargeCatalogState='';chargeCatalogRevision=null;}
  })();chargeLibraryLoading=pending;try{await pending;}finally{if(chargeLibraryLoading===pending)chargeLibraryLoading=null;}
}
function cancelChargeSearchDelay(){if(typeof chargeSearchDelay==='undefined'||!chargeSearchDelay)return;const waiting=chargeSearchDelay;chargeSearchDelay=null;clearTimeout(waiting.timer);waiting.resolve(false);}
function waitChargeSearch(session,sequence,state,revision,input){cancelChargeSearchDelay();return new Promise(resolve=>{const timer=setTimeout(()=>{chargeSearchDelay=null;resolve(session===stationToken&&sequence===chargeSearchSequence&&state===chargeCatalogState&&revision===chargeCatalogRevision&&document.getElementById('chargeSearch')===input);},150);chargeSearchDelay={timer,resolve};});}
async function onChargeSearch() {
  cancelChargeSearchDelay();
  const sequence=++chargeSearchSequence,session=stationToken;
  const input=document.getElementById('chargeSearch'),results=document.getElementById('chargeResults');
  chargeSearchResults=[];
  if(!input.value.trim()||input.value.trim().length<2){results.classList.remove('show');results.innerHTML='';return;}
  await loadChargeLibrary();if(sequence!==chargeSearchSequence||session!==stationToken||document.getElementById('chargeSearch')!==input)return;
  if(chargeLibraryError){results.classList.add('show');results.textContent=chargeLibraryError;return;}
  if(chargeCatalogPaged){
    const state=chargeCatalogState,revision=chargeCatalogRevision,q=input.value.trim();results.classList.add('show');results.textContent='Checking selected agency charge codes…';
    if(!await waitChargeSearch(session,sequence,state,revision,input))return;
    try{const page=await stationRequest('charges',{page:true,state,revision,q,classSearch:true,limit:30});if(sequence!==chargeSearchSequence||session!==stationToken||document.getElementById('chargeSearch')!==input)return;if(page.state!==state||page.catalogs?.[state]?.revision!==revision||state!==chargeCatalogState||revision!==chargeCatalogRevision)throw Error('The agency charge catalog changed. Search again.');onChargeSearchReady(page.rows||[]);}
    catch(e){if(sequence===chargeSearchSequence&&session===stationToken){results.textContent=e.message;chargeLibraryChecked=0;}}
    return;
  }
  onChargeSearchReady();
}
function chargeIdentity(c){return c.catalogRef?.rowId||JSON.stringify([c.code,c.paccCode||'',c.mclCitation||'',c.effectiveFrom||'',c.expiresOn||'']);}
function chargeSourceLabel(c){return [c.paccCode?'PACC '+c.paccCode:'',c.mclCitation?'MCL '+c.mclCitation:'',c.effectiveFrom?'Effective '+c.effectiveFrom:'',c.expiresOn?'Expires '+c.expiresOn:'',c.sourceVersion||c.source?.version,c.source?.url].filter(Boolean).join(' · ');}
function onChargeSearchReady(pool=chargeLibrary) {
  const q=(document.getElementById('chargeSearch').value||'').trim().toLowerCase(),results=document.getElementById('chargeResults');
  if(!q||q.length<2){results.classList.remove('show');results.innerHTML='';return;}
  if(!pool){results.classList.add('show');results.textContent='Checking agency charge codes…';return;}
  const hits=pool.filter(c=>[c.code,c.desc,c.paccCode,c.mclCitation].some(v=>String(v||'').toLowerCase().includes(q))||String(c.cls||'').toLowerCase()===q).slice(0,12);
  if(!hits.length){results.classList.add('show');results.innerHTML='<div class="charge-result"><div class="cr-desc">No matches. <a href="#" onclick="addCustomCharge(event)" style="color:var(--blue);font-weight:700">Add "'+escHtml(q)+'" as custom</a></div></div>';return;}
  chargeSearchResults=hits.map(c=>({...c,catalogRef:{state:chargeCatalogState,revision:chargeCatalogRevision,...(c.rowId?{rowId:c.rowId}:{})}}));
  results.classList.add('show');results.innerHTML=chargeSearchResults.map((h,index)=>'<button type="button" class="charge-result" onclick="pickChargeResult('+index+')"><div class="cr-code">'+escHtml(h.code)+'</div><div class="cr-desc">'+escHtml(h.desc)+'</div><div class="cr-source">'+escHtml(chargeSourceLabel(h))+'</div>'+(h.cls?'<div class="cr-cls">'+escHtml(h.lev||h.cls)+'</div>':'')+'</button>').join('');
}
function pickChargeResult(index){const row=chargeSearchResults[index];if(row)pickChargeRow(row);}
function pickCharge(code){const matches=(chargeLibrary||[]).filter(x=>x.code===code);if(matches.length===1)pickChargeRow(matches[0]);}
function pickChargeRow(c){
  if(c.catalogRef&&(c.catalogRef.state!==chargeCatalogState||c.catalogRef.revision!==chargeCatalogRevision))return;
  if(wiz.charges.some(x=>chargeIdentity(x)===chargeIdentity(c)))return;
  const selected={code:c.code,desc:c.desc,cls:c.cls||'',lev:c.lev||c.cls||''};for(const k of ['paccCode','mclCitation','source','sourceVersion','effectiveFrom','expiresOn','maxSentence','catalogRef'])if(c[k]!==undefined)selected[k]=JSON.parse(JSON.stringify(c[k]));wiz.charges.push(selected);
  document.getElementById('chargeSearch').value='';document.getElementById('chargeResults').classList.remove('show');chargeSearchResults=[];renderChargeList();
}
function addCustomCharge(e) {
  if (e && e.preventDefault) e.preventDefault();
  const q = (document.getElementById('chargeSearch').value || '').trim();
  if (!q) return;
  wiz.charges.push({ code: q.toUpperCase(), desc: '(custom charge — booking to verify)', cls: '' });
  document.getElementById('chargeSearch').value = '';
  document.getElementById('chargeResults').classList.remove('show');
  renderChargeList();
}
function removeCharge(code) {
  wiz.charges = typeof code==='number'?wiz.charges.filter((c,index)=>index!==code):wiz.charges.filter(c => c.code !== code);
  renderChargeList();
}
function renderChargeList() {
  const el = document.getElementById('chargeList');
  if (!el) return;
  el.innerHTML = wiz.charges.map((c,index) => (
    '<div class="charge-chip">' +
      '<div class="cc-code">' + escHtml(c.code) + '</div>' +
      '<div class="cc-desc">' + escHtml(c.desc) + '<div class="cr-source">'+escHtml(chargeSourceLabel(c))+'</div>' + (c.cls ? ' <span style="color:var(--lslate);font-size:12px">· ' + escHtml(c.cls) + '</span>' : '') + '</div>' +
      '<button class="cc-remove" onclick="removeCharge(' + index + ')">Remove</button>' +
    '</div>'
  )).join('');
}

// ─── Review ──────────────────────────────────────────────────────────────────
function readForm() {
  const dobRaw = document.getElementById('dob').value || '';
  // DOB always saves in ISO YYYY-MM-DD (from <input type="date">) so the
  // downstream booking wizard's date-parsing stays consistent. We also
  // ship a US-format mirror (MM/DD/YYYY) for display / SO# generation.
  let dobUS = '';
  if (dobRaw && /^\d{4}-\d{2}-\d{2}$/.test(dobRaw)) {
    const [y, m, d] = dobRaw.split('-');
    dobUS = m + '/' + d + '/' + y;
  }
  const noSsn = !!(document.getElementById('noSsn') && document.getElementById('noSsn').checked);
  const ssnRaw = noSsn ? '' : (document.getElementById('ssn').value || '').trim();
  const ssnDigits = ssnRaw.replace(/\D/g, '');
  const ssnFormatted = ssnDigits.length === 9
    ? ssnDigits.slice(0, 3) + '-' + ssnDigits.slice(3, 5) + '-' + ssnDigits.slice(5)
    : ssnRaw;
  let arrestLocationDetails = null;
  try {
    const raw = document.getElementById('arrestLocDetails').value;
    if (raw) arrestLocationDetails = JSON.parse(raw);
  } catch (_) {}
  return {
    inmate: {
      lastName: (document.getElementById('last').value || '').trim(),
      firstName: (document.getElementById('first').value || '').trim(),
      middleName: (document.getElementById('middle').value || '').trim(),
      dob: dobRaw,            // ISO YYYY-MM-DD (as-typed)
      dobUS,                  // MM/DD/YYYY mirror for display
      sex: document.getElementById('sex').value || '',
      ssn: ssnFormatted,      // XXX-XX-XXXX (blank when noSsn)
      ssnDigits,              // raw 9 digits for cross-ref (blank when noSsn)
      noSsn,                  // true when arresting officer marked "No SSN available"
    },
    arresting: (function(){
      const oL = (document.getElementById('officerLast').value || '').trim();
      const oF = (document.getElementById('officerFirst').value || '').trim();
      const combined = [oL, oF].filter(Boolean).join(', ');
      return {
        agency: (document.getElementById('agency').value || '').trim(),
        officer: combined,       // "LAST, First" — downstream displays that expect a single field
        officerLast: oL,
        officerFirst: oF,
        badge: (document.getElementById('badge').value || '').trim(),
        arrestTime: document.getElementById('arrestTime').value || '',
        arrestLocation: (document.getElementById('arrestLoc').value || '').trim(),
        arrestLocationDetails,  // {placeId, formattedAddress, lat, lng, street, city, state, zip, ...} or null
      };
    })(),
    charges: wiz.charges.slice(),
    notes: (document.getElementById('notes').value || '').trim(),
  };
}
function renderReview() {
  const f = readForm();
  const name = [f.inmate.lastName, f.inmate.firstName].filter(Boolean).join(', ') + (f.inmate.middleName ? ' ' + f.inmate.middleName : '');
  const rows = [
    ['Inmate name', name || '—'],
    ['DOB', f.inmate.dob || '—'],
    ['Sex', f.inmate.sex || '—'],
    ['SSN', f.inmate.ssn || '—'],
    ['Arresting agency', f.arresting.agency || '—'],
    ['Officer', f.arresting.officer + (f.arresting.badge ? ' · #' + f.arresting.badge : '') || '—'],
    ['Arrest time', f.arresting.arrestTime ? new Date(f.arresting.arrestTime).toLocaleString() : '—'],
    ['Arrest location', f.arresting.arrestLocation || '—'],
    ['Charges', f.charges.length ? f.charges.map(c => c.code + ' ' + c.desc).join(' · ') : '—'],
    ['Notes', f.notes || '—'],
  ];
  document.getElementById('review').innerHTML = rows.map(r => (
    '<div class="rv-row"><div class="rv-k">' + escHtml(r[0]) + '</div><div class="rv-v">' + escHtml(r[1]) + '</div></div>'
  )).join('');
}

function kioskSubmissionId() {
  if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID();
  if (!window.crypto || !window.crypto.getRandomValues) throw new Error('This browser cannot prepare a safe arrival reference. Use a current browser.');
  const bytes = new Uint8Array(16); window.crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  return hex.slice(0,8) + '-' + hex.slice(8,12) + '-' + hex.slice(12,16) + '-' + hex.slice(16,20) + '-' + hex.slice(20);
}

// ─── Submit ──────────────────────────────────────────────────────────────────
async function submitIntake() {
  const submitBtn = document.getElementById('submitBtn');
  const errEl = document.getElementById('submitErr');
  if (submitBtn.disabled) return;
  const submissionWizard = wiz;
  errEl.style.display = 'none';
  const payload = readForm();
  payload.source = 'kiosk';
  payload.origin = window.location.hostname;
  payload.submittedAt = new Date().toISOString();
  // Retain the entered station/operator label separately from the arresting
  // officer on the form. Shared station access does not verify this identity.
  try { if (window._kioskSessionUser) payload.kioskSessionUser = window._kioskSessionUser; } catch(_){}
  payload.kioskSessionToken=stationToken;
  submitBtn.disabled = true;
  submitBtn.textContent = 'Submitting…';
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  try {
    if (!submissionWizard.submissionId) submissionWizard.submissionId = kioskSubmissionId();
    payload.submissionId = submissionWizard.submissionId;
    // Content-Type is text/plain (not application/json) so the browser
    // treats this as a "simple" CORS request and skips the preflight —
    // Azure SWA's edge intercepts OPTIONS before our Function can respond
    // with CORS headers, which was blocking every submit. The Function
    // reads the raw body and JSON-parses it manually.
    const res = await fetch(JAIL_API_BASE + '/public/kiosk-arrests', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!res.ok) {
      if(res.status===401){resumeStationLogin();throw new Error('Unlock the station again to resume this arrival. Your entries have been retained.');}
      if (res.status === 409) throw new Error('This arrival is already in Jail with different details. Ask booking staff to check it before sending another arrival.');
      throw new Error('Booking could not accept this arrival (HTTP ' + res.status + '). Review the details and retry.');
    }
    const body = await res.json();
    if (wiz !== submissionWizard || document.getElementById('app').style.display === 'none') return;
    if (!body || body.id !== 'K' + payload.submissionId.toLowerCase())
      throw new Error('Jail did not return the matching arrival receipt. Check with booking staff before starting another arrival.');
    showStep(-1);
    const msg = document.getElementById('doneMsg');
    if (msg) msg.textContent = (body.replayed ? 'Already received for booking' : 'Queued for booking') + ' (ref ' + body.id + ')'  + '. This kiosk will lock in 90 seconds — you can also press Lock now.';
    clearTimeout(postSubmitTimer);
    postSubmitTimer = setTimeout(kioskLogout, POST_SUBMIT_LOCK_MS);
  } catch (e) {
    if (wiz !== submissionWizard || document.getElementById('app').style.display === 'none') return;
    const uncertain = e && (e.name === 'TypeError' || e.name === 'AbortError' || e.name === 'SyntaxError');
    errEl.textContent = uncertain
      ? 'No receipt came back from Jail. Your entries are still on screen. Check with booking staff, or retry using the same arrival reference.'
      : (e.message || 'Booking could not confirm this arrival.') + ' Your entries are still on screen.';
    errEl.style.display = 'block';
  } finally {
    clearTimeout(timeout);
    if (wiz === submissionWizard) {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Submit to Booking';
    }
  }
}

// ─── SSN formatting ──────────────────────────────────────────────────────────
// XXX-XX-XXXX auto-format as digits are typed. Handles paste of raw 9-digit
// numbers or fragments — never overshoots the maxlength cap. Visual state:
// green border once we have 9 digits, red on blur if fewer than 9.
function onSsnInput(e) {
  const el = e.target;
  const digits = el.value.replace(/\D/g, '').slice(0, 9);
  let formatted = digits;
  if (digits.length > 5) formatted = digits.slice(0, 3) + '-' + digits.slice(3, 5) + '-' + digits.slice(5);
  else if (digits.length > 3) formatted = digits.slice(0, 3) + '-' + digits.slice(3);
  el.value = formatted;
  el.style.borderColor = digits.length === 9 ? '#16a34a' : '';
}
function validateSsn() {
  const el = document.getElementById('ssn');
  const digits = (el.value || '').replace(/\D/g, '');
  el.style.borderColor = digits.length === 9 ? '#16a34a' : (digits.length === 0 ? '' : '#b91c1c');
}
window.onSsnInput = onSsnInput;
window.validateSsn = validateSsn;

// When the officer ticks "No SSN available", grey out and blank the SSN
// input, drop the red-required asterisk, and swap the hint copy. Booking
// downstream sees ssn:'' and a noSsn:true flag so the intake step in Jail
// can display the same "No SSN" state without asking again.
function onNoSsnToggle(e) {
  const on = !!e.target.checked;
  const ssn = document.getElementById('ssn');
  const tag = document.getElementById('ssnLabelTag');
  const hint = document.getElementById('ssnHint');
  if (on) {
    ssn.value = '';
    ssn.disabled = true;
    ssn.style.background = 'var(--paper, #f8fafc)';
    ssn.style.borderColor = '';
    ssn.placeholder = 'Not available';
    if (tag) { tag.textContent = '(optional)'; tag.style.color = 'var(--slate)'; }
    if (hint) hint.textContent = 'Marked as "No SSN available" — booking will complete this record.';
  } else {
    ssn.disabled = false;
    ssn.style.background = '';
    ssn.placeholder = 'XXX-XX-XXXX';
    if (tag) { tag.textContent = '*'; tag.style.color = ''; }
    if (hint) hint.textContent = 'Full 9-digit SSN — auto-formats as you type. Used to cross-reference prior bookings.';
  }
}
window.onNoSsnToggle = onNoSsnToggle;

// Fill the arrest-time picker with the current moment in the officer's
// local time zone. datetime-local expects "YYYY-MM-DDTHH:MM" with no
// timezone suffix — using toISOString() would shift into UTC, so we
// build the string from local getters.
function setArrestNow() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const v = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const el = document.getElementById('arrestTime');
  if (el) { el.value = v; el.focus(); }
}
window.setArrestNow = setArrestNow;

// ─── Google Places arrest-location autocomplete ─────────────────────────────
// Loaded via the script tag in index.html. When the officer opens the wizard,
// we bind Autocomplete to #arrestLoc and stash the picked Place's structured
// details (address, lat/lng, components) in the hidden #arrestLocDetails so
// the booking record downstream carries a proper structured arrestLocation
// rather than a free-text string.
let _kioskMapsReady = false;
let _kioskAutocomplete = null;
window.initKioskMaps = function () {
  _kioskMapsReady = true;
  _wireArrestLocAutocomplete();
};
function _wireArrestLocAutocomplete() {
  if (!_kioskMapsReady) return;
  if (_kioskAutocomplete) return;
  const inp = document.getElementById('arrestLoc');
  if (!inp || !window.google || !google.maps || !google.maps.places) return;
  try {
    // Bias to Columbus, Ohio, and hard-restrict to the US so a stray
    // "Main St" doesn't default to Cleveland or Canada. Bounds are a
    // roughly 50-mile box around downtown Columbus (39.96, -83.00). Places
    // outside the box still show up when the officer types enough of the
    // full address — this only controls the initial ranking.
    const columbusBounds = new google.maps.LatLngBounds(
      new google.maps.LatLng(39.30, -83.60),   // SW corner
      new google.maps.LatLng(40.60, -82.40)    // NE corner
    );
    _kioskAutocomplete = new google.maps.places.Autocomplete(inp, {
      types: ['geocode'],
      fields: ['place_id', 'formatted_address', 'geometry', 'address_components'],
      bounds: columbusBounds,
      strictBounds: false,
      componentRestrictions: { country: 'us' },
    });
    _kioskAutocomplete.addListener('place_changed', () => {
      const place = _kioskAutocomplete.getPlace();
      if (!place || !place.geometry) return;
      const comps = {};
      (place.address_components || []).forEach(c => {
        (c.types || []).forEach(t => { comps[t] = c.short_name; });
      });
      const details = {
        placeId: place.place_id || '',
        formattedAddress: place.formatted_address || inp.value,
        lat: place.geometry.location ? place.geometry.location.lat() : null,
        lng: place.geometry.location ? place.geometry.location.lng() : null,
        streetNumber: comps.street_number || '',
        street: comps.route || '',
        city: comps.locality || comps.sublocality || comps.postal_town || '',
        state: comps.administrative_area_level_1 || '',
        zip: comps.postal_code || '',
        county: comps.administrative_area_level_2 || '',
        country: comps.country || '',
        enteredAt: new Date().toISOString(),
      };
      const hidden = document.getElementById('arrestLocDetails');
      if (hidden) hidden.value = JSON.stringify(details);
      const hint = document.getElementById('arrestLocHint');
      if (hint) hint.textContent = '✓ Verified: ' + details.formattedAddress;
    });
  } catch (e) {
    console.warn('[Kiosk] Places autocomplete init failed — falling back to free-text.', e && e.message);
  }
}

// ─── Agency autocomplete ─────────────────────────────────────────────────────
// Common arresting agencies pre-populate the dropdown. The input is a
// datalist-bound text field — the officer can type to filter, pick from
// the dropdown, or type an agency that isn't listed (free form). No lock-in.
const ARRESTING_AGENCIES = [
  'Logan County Sheriff\'s Office',
  'Bellefontaine Police Department',
  'Union County Sheriff\'s Office',
  'Hardin County Sheriff\'s Office',
  'Champaign County Sheriff\'s Office',
  'Auglaize County Sheriff\'s Office',
  'Shelby County Sheriff\'s Office',
  'Marysville Police Department',
  'Kenton Police Department',
  'Urbana Police Department',
  'Ohio State Highway Patrol',
  'Ohio State Highway Patrol — Bellefontaine Post',
  'Ohio Bureau of Criminal Investigation (BCI)',
  'US Marshals Service',
  'Federal Bureau of Investigation (FBI)',
  'Drug Enforcement Administration (DEA)',
  'Bureau of Alcohol, Tobacco, Firearms &amp; Explosives (ATF)',
  'Immigration and Customs Enforcement (ICE)',
  'US Border Patrol',
  'Adult Parole Authority',
  'Ohio Adult Parole Authority',
  'Court Order / Bench Warrant',
];
function _initAgencyDatalist() {
  if (document.getElementById('agencyDL')) return;
  const dl = document.createElement('datalist');
  dl.id = 'agencyDL';
  dl.innerHTML = ARRESTING_AGENCIES.map(a => '<option value="' + escAttr(a) + '"></option>').join('');
  document.body.appendChild(dl);
  const inp = document.getElementById('agency');
  if (inp) { inp.setAttribute('list', 'agencyDL'); inp.setAttribute('placeholder', 'Type or pick — agency not listed? Just type it.'); }
}

// ─── Utilities ───────────────────────────────────────────────────────────────
function escHtml(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function escAttr(s) { return escHtml(s).replace(/'/g, '&#39;'); }

// Expose for onclick handlers in the HTML.
window.kioskLogin = kioskLogin;
window.kioskLogout = kioskLogout;
window.wizNext = wizNext;
window.wizPrev = wizPrev;
window.onChargeSearch = onChargeSearch;
window.pickCharge = pickCharge;
window.addCustomCharge = addCustomCharge;
window.removeCharge = removeCharge;
window.submitIntake = submitIntake;

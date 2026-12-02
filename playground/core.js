export const STORAGE_KEY='gdg-session-arena.v1';
export const MAX_XP=9999999;
const MAX_PARTICIPANTS=500, MAX_HISTORY=500, MAX_LOG=20000;
const copy=x=>JSON.parse(JSON.stringify(x));
const uid=()=>globalThis.crypto.randomUUID();
const time=()=>new Date().toISOString();
export function normalizeName(value){return String(value??'').trim().replace(/\s+/gu,' ');}
function nameKey(value){return normalizeName(value).toLocaleLowerCase('en');}
function cleanName(value){const n=normalizeName(value);if(!n||n.length>80||/[\u0000-\u001f\u007f]/u.test(n))throw new Error('Use a name between 1 and 80 characters.');return n;}
function sessionName(value){const n=normalizeName(value);if(!n||n.length>120)throw new Error('Give the session a name of 1–120 characters.');return n;}
export function createSession(name='Java Methods — Session 1',roster=[]){return {id:uid(),name:sessionName(name),createdAt:time(),scores:Object.fromEntries(roster.map(p=>[p.id,0])),activity:[],latestAward:null,finale:null};}
export function createState(){return {schemaVersion:1,revision:0,updatedAt:time(),roster:[],session:createSession(),history:[],presets:[{id:uid(),label:'Prediction',amount:1},{id:uid(),label:'Explanation',amount:2},{id:uid(),label:'Bug + fix',amount:3}],undo:[],demo:false};}
export function leaderboard(roster,scores){
  const rows=roster.map((p,i)=>({...p,score:scores[p.id]??0,originalIndex:i})).sort((a,b)=>b.score-a.score||a.order-b.order||a.originalIndex-b.originalIndex);
  let rank=0,previous=-1;
  return rows.map((row,i)=>{if(row.score!==previous)rank=i+1;previous=row.score;return {...row,rank};});
}
export function currentRows(state){return leaderboard(state.roster,state.session.scores);}
export function totalXP(state){return Object.values(state.session.scores).reduce((a,b)=>a+b,0);}
function requireLive(s){if(s.session.finale)throw new Error('This session has ended. Resume it to correct XP, or start a new session.');}
function checkpoint(s,label){requireLive(s);s.undo.push({id:uid(),sessionId:s.session.id,label,before:{roster:copy(s.roster),scores:copy(s.session.scores),latestAward:copy(s.session.latestAward),demo:s.demo}});s.undo=s.undo.slice(-30);}
function log(s,type,label,changes=[]){if(s.session.activity.length>=MAX_LOG)throw new Error('This session is full. Finish it and start a fresh session.');s.session.activity.push({id:uid(),type,label,createdAt:time(),changes});}
export function addParticipants(state,names){
  const s=copy(state);const parsed=names.map(cleanName);if(!parsed.length)throw new Error('Enter at least one name.');
  if(s.roster.length+parsed.length>MAX_PARTICIPANTS)throw new Error('A session can have up to 500 participants.');
  const seen=new Set(s.roster.map(p=>nameKey(p.name)));
  for(const n of parsed){if(seen.has(nameKey(n)))throw new Error(`“${n}” already appears in the roster. Add a short suffix, like “${n} A”.`);seen.add(nameKey(n));}
  checkpoint(s,`Add ${parsed.length===1?parsed[0]:`${parsed.length} participants`}`);
  let order=Math.max(-1,...s.roster.map(p=>p.order))+1;
  for(const name of parsed){const p={id:uid(),name,order:order++};s.roster.push(p);s.session.scores[p.id]=0;}
  s.demo=false;log(s,'participant',`Added ${parsed.join(', ')}`);return s;
}
export function renameParticipant(state,id,name){const s=copy(state);const n=cleanName(name);const p=s.roster.find(p=>p.id===id);if(!p)throw new Error('That participant is no longer in this session.');if(s.roster.some(q=>q.id!==id&&nameKey(q.name)===nameKey(n)))throw new Error('That name already exists. Add a short suffix to distinguish them.');if(p.name===n)return s;checkpoint(s,`Rename ${p.name}`);const old=p.name;p.name=n;s.demo=false;log(s,'participant',`Renamed ${old} to ${n}`);return s;}
export function removeParticipant(state,id){const s=copy(state);const p=s.roster.find(p=>p.id===id);if(!p)throw new Error('That participant has already been removed.');checkpoint(s,`Remove ${p.name}`);s.roster=s.roster.filter(p=>p.id!==id);delete s.session.scores[id];s.demo=false;log(s,'participant',`Removed ${p.name}`);return s;}
export function awardXP(state,ids,amount,reason='Custom XP'){
  if(!Number.isSafeInteger(amount)||amount===0||Math.abs(amount)>10000)throw new Error('Enter a whole XP amount from −10,000 to 10,000, excluding zero.');
  if(typeof reason!=='string'||reason.length>160)throw new Error('Keep the reason within 160 characters.');
  const s=copy(state);const people=[...new Set(ids)].map(id=>s.roster.find(p=>p.id===id));if(!people.length||people.some(p=>!p))throw new Error('Select participants from the current roster.');
  const changes=people.map(p=>{const before=s.session.scores[p.id]||0;return {id:p.id,name:p.name,before,after:Math.max(0,before+amount),delta:Math.max(0,before+amount)-before};});
  if(changes.some(c=>c.after>MAX_XP))throw new Error('That award would exceed the maximum score.');
  if(changes.every(c=>c.delta===0))throw new Error('These scores are already at zero.');
  const label=reason.trim()||(amount>0?'Custom XP':'Score correction');checkpoint(s,label);
  for(const c of changes)s.session.scores[c.id]=c.after;
  log(s,'award',label,changes);
  s.session.latestAward={id:uid(),createdAt:time(),amount,reason:label,names:changes.map(c=>c.name),changes};return s;
}
export function resetScores(state){const s=copy(state);if(Object.values(s.session.scores).every(v=>v===0))throw new Error('Everyone is already at zero.');checkpoint(s,'Reset session scores');const changes=s.roster.map(p=>({id:p.id,name:p.name,before:s.session.scores[p.id],after:0,delta:-s.session.scores[p.id]})).filter(c=>c.delta!==0);s.session.scores=Object.fromEntries(s.roster.map(p=>[p.id,0]));s.session.latestAward=null;log(s,'reset','Reset current session scores',changes);return s;}
export function undoLast(state){const s=copy(state);requireLive(s);const action=s.undo.pop();if(!action||action.sessionId!==s.session.id)throw new Error('There is nothing to undo in this session.');const all=new Map([...s.roster,...action.before.roster].map(p=>[p.id,p]));const changes=[...all.values()].map(p=>{const before=s.session.scores[p.id]??0,after=action.before.scores[p.id]??0;return{id:p.id,name:p.name,before,after,delta:after-before};}).filter(c=>c.delta!==0);s.roster=action.before.roster;s.session.scores=action.before.scores;s.session.latestAward=null;s.demo=action.before.demo;log(s,'undo',`Undid: ${action.label}`,changes);return s;}
export function finishSession(state,name,keepRoster=true){const s=copy(state);if(s.history.length>=MAX_HISTORY)throw new Error('History is full. Export a backup before starting a new workspace.');s.history.unshift({id:s.session.id,name:s.session.name,createdAt:s.session.createdAt,endedAt:s.session.finale?.createdAt||time(),participants:s.roster.map(p=>({...p,score:s.session.scores[p.id]||0})),activity:copy(s.session.activity)});if(!keepRoster)s.roster=[];s.session=createSession(name,s.roster);s.undo=[];s.demo=false;return s;}
export function renameSession(state,name){const s=copy(state);requireLive(s);s.session.name=sessionName(name);return s;}
export function updatePresets(state,presets){const s=copy(state);if(!Array.isArray(presets)||presets.length!==3)throw new Error('Keep three quick-award presets.');s.presets=presets.map((p,i)=>{const label=normalizeName(p.label);if(!label||label.length>28||!Number.isSafeInteger(p.amount)||p.amount<1||p.amount>10000)throw new Error('Each preset needs a short label and 1–10,000 whole XP.');return{id:s.presets[i].id,label,amount:p.amount};});return s;}
export function demoState(){let s=createState();s=addParticipants(s,['Sara Ahmed','Omar Hassan','Nour Ali','Youssef Adel','Mariam Samir','Adam Khaled']);const scores=[12,9,9,6,4,2];s.roster.forEach((p,i)=>{s=awardXP(s,[p.id],scores[i],'Demo participation');});s.session.name='Java Methods — Demo';s.undo=[];s.demo=true;return s;}

// Backups are untrusted input. Validate the whole document before any replacement.
export function validateBackup(input){
  const fail=()=>{throw new Error('This file is not a valid Session Arena backup. Your current data has not changed.');};
  const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
  const str=(x,max)=>typeof x==='string'&&x.length>0&&x.length<=max;
  const date=x=>str(x,40)&&Number.isFinite(Date.parse(x));
  const score=x=>Number.isSafeInteger(x)&&x>=0&&x<=MAX_XP;
  const id=x=>str(x,100)&&/^[a-zA-Z0-9_-]+$/.test(x)&&!['__proto__','constructor','prototype'].includes(x);
  const person=p=>obj(p)&&id(p.id)&&str(p.name,80)&&p.name===normalizeName(p.name)&&!/[\u0000-\u001f\u007f]/u.test(p.name)&&Number.isSafeInteger(p.order)&&p.order>=0;
  const unique=list=>list.every(p=>obj(p)&&id(p.id))&&new Set(list.map(p=>p.id)).size===list.length;
  const people=list=>Array.isArray(list)&&list.length<=MAX_PARTICIPANTS&&list.every(person)&&unique(list)&&new Set(list.map(p=>nameKey(p.name))).size===list.length;
  const scores=(value,roster)=>obj(value)&&Object.keys(value).length===roster.length&&roster.every(p=>Object.hasOwn(value,p.id)&&score(value[p.id]));
  const changes=value=>Array.isArray(value)&&value.length<=MAX_PARTICIPANTS&&value.every(c=>obj(c)&&id(c.id)&&str(c.name,80)&&score(c.before)&&score(c.after)&&Number.isSafeInteger(c.delta)&&c.delta===c.after-c.before);
  const activity=list=>Array.isArray(list)&&list.length<=MAX_LOG&&unique(list)&&list.every(a=>obj(a)&&id(a.id)&&['award','reset','undo','participant','celebrate','resume'].includes(a.type)&&str(a.label,100000)&&date(a.createdAt)&&changes(a.changes));
  const latest=value=>value===null||(obj(value)&&id(value.id)&&date(value.createdAt)&&Number.isSafeInteger(value.amount)&&Math.abs(value.amount)<=10000&&value.amount!==0&&str(value.reason,160)&&Array.isArray(value.names)&&value.names.length<=MAX_PARTICIPANTS&&value.names.every(n=>str(n,80))&&changes(value.changes)&&value.names.length===value.changes.length&&value.names.every((n,i)=>n===value.changes[i].name));
  if(!obj(input)||input.schemaVersion!==1||!Number.isSafeInteger(input.revision)||input.revision<0||!date(input.updatedAt)||!people(input.roster))fail();
  const ss=input.session;
  if(!obj(ss)||!id(ss.id)||!str(ss.name,120)||!date(ss.createdAt)||!scores(ss.scores,input.roster)||!activity(ss.activity)||!latest(ss.latestAward))fail();
  if(ss.finale!==undefined&&ss.finale!==null){
    const f=ss.finale;
    if(!obj(f)||!id(f.id)||!date(f.createdAt)||typeof f.open!=='boolean'||f.sessionName!==ss.name||!people(f.participants)||f.participants.length!==input.roster.length||f.participants.some(p=>!score(p.score)||!input.roster.some(r=>r.id===p.id&&r.name===p.name&&r.order===p.order)||p.score!==ss.scores[p.id]))fail();
  }
  if(!Array.isArray(input.history)||input.history.length>MAX_HISTORY||!unique(input.history)||input.history.some(h=>!obj(h)||!id(h.id)||h.id===ss.id||!str(h.name,120)||!date(h.createdAt)||!date(h.endedAt)||!people(h.participants)||h.participants.some(p=>!score(p.score))||!activity(h.activity)))fail();
  if(!Array.isArray(input.presets)||input.presets.length!==3||!unique(input.presets)||input.presets.some(p=>!obj(p)||!id(p.id)||!str(p.label,28)||!Number.isSafeInteger(p.amount)||p.amount<1||p.amount>10000))fail();
  if(!Array.isArray(input.undo)||input.undo.length>30||input.undo.some(u=>!obj(u)||!id(u.id)||u.sessionId!==ss.id||!str(u.label,160)||!obj(u.before)||!people(u.before.roster)||!scores(u.before.scores,u.before.roster)||!latest(u.before.latestAward)||typeof u.before.demo!=='boolean'))fail();
  if(typeof input.demo!=='boolean')fail();
  // Copy recognized fields only, keeping files from injecting future settings.
  return copy({schemaVersion:1,revision:input.revision,updatedAt:input.updatedAt,roster:input.roster,session:{...ss,finale:ss.finale??null},history:input.history,presets:input.presets,undo:input.undo,demo:input.demo});
}
export function parseBackup(text){if(typeof text!=='string'||text.length>20000000)throw new Error('Choose a Session Arena JSON backup smaller than 20 MB.');let data;try{data=JSON.parse(text);}catch{throw new Error('That file is not valid JSON. Your current data has not changed.');}return validateBackup(data);}
export function toCSV(rows){const cell=value=>{let v=String(value);if(/^[=+\-@\t\r]/.test(v))v="'"+v;return '"'+v.replaceAll('"','""')+'"';};return '\uFEFF'+[['Rank','Name','XP'],...rows.map(p=>[p.rank,p.name,p.score])].map(row=>row.map(cell).join(',')).join('\r\n');}

export function celebrateSession(state){
  const s=copy(state);
  if(s.session.finale){s.session.finale.open=true;return s;}
  if(!s.roster.length)throw new Error('Add participants before ending this session.');
  s.session.finale={id:uid(),createdAt:time(),open:true,sessionName:s.session.name,participants:s.roster.map(p=>({...p,score:s.session.scores[p.id]||0}))};
  s.session.latestAward=null;
  log(s,'celebrate','Ended the session and celebrated the final results');
  return s;
}
export function closeCelebration(state){const s=copy(state);if(s.session.finale)s.session.finale.open=false;return s;}
export function resumeSession(state){const s=copy(state);if(!s.session.finale)return s;s.session.finale=null;log(s,'resume','Resumed the session for corrections');return s;}
export function celebrationResults(state){
  const participants=state.session.finale?.participants||state.roster.map(p=>({...p,score:state.session.scores[p.id]||0}));
  const rows=leaderboard(participants,Object.fromEntries(participants.map(p=>[p.id,p.score])));
  const topScore=rows[0]?.score||0;
  return {rows,winners:topScore>0?rows.filter(p=>p.score===topScore):[],topScore,participantCount:participants.length,totalXP:participants.reduce((sum,p)=>sum+p.score,0)};
}

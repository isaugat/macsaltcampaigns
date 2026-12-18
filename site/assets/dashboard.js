import { createAccountPages } from './account-pages.js';
import { PLATFORMS, nowSeconds, latestSnapshot, clipEarnings, campaignSpend, isOpen, nextCheck, previewCredit, InputError } from './dashboard-model.mjs';
const $ = s => document.querySelector(s);
const admin = document.body.dataset.workspace === 'admin';
const view = $('#workspace-view'), dialog = $('#workspace-dialog');
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const money = n => `${n<0?'− ':''}Rs ${(Math.abs(n)/100).toLocaleString('en-US',{maximumFractionDigits:2})}`;
const change = n => n<0?money(n):`+ ${money(n)}`;
const number = n => n.toLocaleString('en-US');
const date = n => new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}).format(new Date(n*1000));
const shortDate = n => new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short'}).format(new Date(n*1000));
let state, section = 'overview', search = '', filter = 'all', toastTimer;
const API = `/api/workspace/${admin?'admin':'creator'}`;
async function request(body) {
  let response, data;
  try {
    response = await fetch(API, body ? { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body) } : undefined);
    data = await response.json();
  } catch { throw new InputError('Could not reach Mac Salt Campaign. Check your connection and try again.'); }
  if (response.status === 401) { location.replace('/signup.html#login'); throw new InputError('Please log in again.'); }
  if (response.status === 403 && !state) { location.replace('/dashboard.html'); throw new InputError(data.error); }
  if (!response.ok) throw new InputError(data.error || 'Something went wrong. Please try again.');
  state = data.state;
  return data.result;
}
// Every change is saved by the server, which returns the fresh workspace.
async function act(action, input, message, done) {
  const result = await request({ ...input, action });
  document.querySelectorAll('.account-form[data-dirty]').forEach(form => delete form.dataset.dirty);
  done?.(result);
  render();
  if (message) toast(typeof message === 'function' ? message(result) : message);
  return result;
}
const can = permission => Boolean(state.can?.[permission]);
function toast(message) { clearTimeout(toastTimer); $('#workspace-toast').textContent=message; $('#workspace-toast').hidden=false; toastTimer=setTimeout(()=>$('#workspace-toast').hidden=true,6000); }
const creatorFor = item => state.creators.find(c=>c.id===item.creatorId) ?? { name:'Former creator', socials:[] };
const campaignFor = clip => state.campaigns.find(c=>c.id===clip.campaignId);
const totalEarnings = () => state.snapshots.reduce((n,s)=>n+s.credit,0);
const totalViews = () => state.clips.reduce((n,c)=>n+(latestSnapshot(state,c.id)?.eligible||0),0);
const displayStatus = c => c.status==='published' ? (c.endsAt<=nowSeconds()?'ended':c.startsAt>nowSeconds()?'scheduled':'published') : c.status;
const badge = status => `<span class="ws-badge badge-${esc(status)}">${esc(({published:'Live',submitted:'In review',approved:'Approved',rejected:'Needs changes',draft:'Draft',paused:'Paused',ended:'Ended',archived:'Archived',scheduled:'Scheduled'})[status]||status)}</span>`;
const button = (text,action,entity='',style='secondary') => `<button type="button" class="ws-button ${style}" data-action="${action}" data-id="${esc(entity)}">${text}</button>`;
const empty = (title,text) => `<div class="ws-empty"><span aria-hidden="true">◈</span><h3>${esc(title)}</h3><p>${esc(text)}</p></div>`;
function heading(kicker,title,description,action='') { return `<div class="workspace-heading"><div><p class="eyebrow">${kicker}</p><h1>${title}</h1><p>${description}</p></div>${action}</div>`; }
function stats(items) {return `<div class="ws-stats">${items.map(([label,value,note,icon],i)=>`<article class="ws-stat ${i===0?'stat-featured':''}"><div><span>${label}</span><span class="stat-symbol" aria-hidden="true">${icon}</span></div><strong>${value}</strong><small>${note}</small></article>`).join('')}</div>`;}
function dueLabel(clip) {
 const due=nextCheck(state,clip); if(!due) return 'Checks on hold';
 const hours=Math.ceil(Math.abs(due-nowSeconds())/3600);
 return due<=nowSeconds()?`Due · ${hours}h overdue`:`Next check in ${hours}h`;
}
function campaignCards(campaigns) {
 return `<div class="ws-campaign-grid">${campaigns.map(c=>`<article class="ws-campaign"><div class="ws-campaign-art art-${esc(c.art)}"><span>${esc(c.category)}</span>${badge(displayStatus(c))}</div><div class="ws-campaign-body"><span class="brand-caption">${esc(c.brand)}</span><h3>${esc(c.title)}</h3><p>${esc(c.brief)}</p><div class="platform-tags">${c.platforms.map(p=>`<span>${PLATFORMS[p]}</span>`).join('')}</div><div class="campaign-rate"><div><strong>${money(c.rate)}</strong><small>per 1,000 eligible views</small></div><span>↗</span></div><div class="campaign-meta"><span>Up to ${money(c.cap)} / clip</span><span>${admin?`Checks every ${c.interval}h`:`${c.platforms.length} platforms`}</span></div><div class="campaign-bottom"><span>Ends ${shortDate(c.endsAt-1)}</span>${admin?(can('campaigns')?button('Manage campaign','edit-campaign',c.id):''):button(state.memberships.includes(c.id)?'View your brief':'View brief','brief',c.id)}</div></div></article>`).join('')}</div>`;
}
function clipsTable(clips,mode='creator') {
 if(!clips.length) return empty('Nothing here yet','Campaign submissions and their review status will appear here.');
 return `<div class="ws-table-wrap"><table class="ws-table"><thead><tr><th>Clip & campaign</th>${mode==='admin'?'<th>Creator</th>':''}<th>Status</th><th>Verified views</th><th>Earnings</th><th>${mode==='admin'?'Last / next check':'Last updated'}</th><th><span class="visually-hidden">Actions</span></th></tr></thead><tbody>${clips.map(c=>{
 const snap=latestSnapshot(state,c.id),campaign=campaignFor(c); return `<tr><td><button type="button" class="table-title" data-action="clip-details" data-id="${esc(c.id)}">${esc(c.title)}</button><small>${esc(campaign.title)} · ${PLATFORMS[c.platform]}</small></td>${mode==='admin'?`<td><span class="person-mini"><span class="avatar">${esc(creatorFor(c).name[0])}</span>${esc(creatorFor(c).name)}</span></td>`:''}<td>${badge(c.status)}</td><td class="numeric">${snap?number(snap.eligible):'—'}<small>${snap?(mode==='admin'?'Manually verified':'Verified'):c.status==='approved'?'Views pending':'Awaiting approval'}</small></td><td class="numeric">${money(clipEarnings(state,c.id))}</td><td><span>${snap?date(snap.at):(mode==='admin'?'Not checked yet':'—')}</span>${mode==='admin'?`<small class="${nextCheck(state,c)&&nextCheck(state,c)<=nowSeconds()?'overdue-text':''}">${c.status==='approved'?dueLabel(c):c.status==='rejected'?esc(c.reason):'After approval'}</small>`:''}</td><td>${mode==='admin'&&can('review')?c.status==='submitted'?button('Review','review',c.id):c.status==='approved'&&nextCheck(state,c)!==null?button('Update views','check',c.id):button('Details','clip-details',c.id):button('Details','clip-details',c.id)}</td></tr>`;
 }).join('')}</tbody></table></div>`;
}
function queuePreview() {
 const clips=state.clips.filter(c=>nextCheck(state,c)!==null).sort((a,b)=>nextCheck(state,a)-nextCheck(state,b));
 return clips.length?clips.slice(0,3).map(c=>`<div class="check-row"><div class="check-icon" aria-hidden="true">◷</div><div><strong>${esc(c.title)}</strong><small>${esc(campaignFor(c).brand)} · Every ${campaignFor(c).interval}h</small></div><div class="check-due"><span class="${nextCheck(state,c)<=nowSeconds()?'overdue-text':''}">${dueLabel(c)}</span><small>${date(nextCheck(state,c))}</small></div>${can('review')?button('Check','check',c.id):''}</div>`).join(''):empty('All clear','Approved clips from live campaigns appear in the checking schedule.');
}
function performance() {
 const now=nowSeconds(),days=Array.from({length:7},(_,i)=>{const start=new Date((now-(6-i)*86400)*1000);start.setHours(0,0,0,0); const end=new Date(start);end.setDate(end.getDate()+1);return {label:new Intl.DateTimeFormat('en-GB',{weekday:'short'}).format(start),value:state.snapshots.filter(s=>s.at*1000>=start.getTime()&&s.at*1000<end.getTime()).reduce((n,s)=>n+s.credit,0)};});
 const max=Math.max(...days.map(d=>d.value),1);
 return `<div class="performance-summary"><strong>${money(days.reduce((n,d)=>n+d.value,0))}</strong><span>earned · last 7 days</span></div><div class="earnings-chart" role="img" aria-label="Daily earnings: ${days.map(d=>`${d.label} ${money(d.value)}`).join(', ')}">${days.map(d=>`<div class="chart-column"><div class="chart-track"><span style="height:${d.value?Math.max(3,d.value/max*100):0}%" title="${esc(money(d.value))}"></span></div><small>${d.label}</small></div>`).join('')}</div>`;
}
function overview() {
 const approved=state.clips.filter(c=>c.status==='approved').length, pending=state.clips.filter(c=>c.status==='submitted').length;
 const due=state.clips.filter(c=>nextCheck(state,c)!==null&&nextCheck(state,c)<=nowSeconds()).length;
 const active=state.campaigns.filter(c=>isOpen(c));
 if(admin) return heading('A LITTLE ORDER. A LOT OF POTENTIAL.','Let’s keep things moving.','Your campaigns, creator submissions and manual checks in one place.',can('campaigns')?button('+ Create campaign','new-campaign','','primary'):'')+
 stats([['Live campaigns',active.length,'Created and managed by your team','◈'],['Awaiting review',pending,'New creator submissions','▷'],['View checks due',due,'Based on each campaign’s interval','◷'],['Creator earnings',money(totalEarnings()),'Credited across all campaigns','↗']])+
 `<div class="workspace-two-col"><section class="ws-card"><div class="ws-card-heading"><div><span class="eyebrow">THE NEXT CHECK</span><h2>View tracking queue</h2></div><a href="#reviews">View all →</a></div>${queuePreview()}</section><section class="ws-card dark-card"><span class="eyebrow">MANUALLY VERIFIED</span><h2>Every count has a person behind it.</h2><p>Open the posted clip, check its public view count, and save an observation. The next check follows the campaign’s hour interval.</p><div class="manual-steps"><span>01 · Review</span><span>02 · Check</span><span>03 · Record</span></div><a href="#reviews" class="ws-button primary">Open review queue →</a></section></div><section class="ws-card section-gap"><div class="ws-card-heading"><div><span class="eyebrow">NEW SUBMISSIONS</span><h2>Ready for a second pair of eyes</h2></div><a href="#reviews">Review clips →</a></div>${clipsTable(state.clips.filter(c=>c.status==='submitted'),'admin')}</section><div class="ws-card-heading section-gap"><div><span class="eyebrow">CAMPAIGN HEALTH</span><h2>A little progress, every day.</h2></div><a href="#campaigns">Manage all →</a></div>${active.length?campaignHealth(active):`<section class="ws-card">${empty('No live campaigns yet','Create a campaign and publish it to open it to creators.')}</section>`}`;
 return heading('YOUR CREATOR SPACE',`Good to see you, ${esc(state.profile.name.split(' ')[0])} <span class="heading-spark">✳</span>`,'A good idea, a little creativity, and your next opportunity.',button('+ Submit a clip','submit','','primary'))+
 stats([['Available balance',money(state.balance),`${money(totalEarnings())} earned in total`,'↗'],['Verified views',number(totalViews()),'Your latest view totals','◉'],['Active campaigns',state.memberships.filter(key=>active.some(c=>c.id===key)).length,'Your joined live campaigns','◈'],['Clips in review',pending,`${approved} approved and tracking`,'▷']])+
 `<div class="workspace-two-col"><section class="creator-hero"><div><span class="eyebrow">MAKE SOMETHING WORTH SHARING</span><h2>Your next good clip<br>starts here.</h2><p>Fresh briefs. Your perspective.<br>Find a campaign that feels like you.</p><a href="#campaigns" class="ws-button ink">Explore campaigns <span>↗</span></a></div><span class="hero-sticker" aria-hidden="true">CREATE<br>YOUR<br><em>THING.</em><span>✳</span></span></section><section class="ws-card"><div class="ws-card-heading"><div><span class="eyebrow">SMALL CLIPS. STEADY PROGRESS.</span><h2>Your week in earnings</h2></div><a href="#earnings">See earnings →</a></div>${performance()}</section></div><section class="ws-card section-gap"><div class="ws-card-heading"><div><span class="eyebrow">OUT IN THE WORLD</span><h2>Your latest clips</h2></div><a href="#clips">View all clips →</a></div>${clipsTable(state.clips.slice(-3).reverse())}</section><div class="ws-card-heading section-gap"><div><span class="eyebrow">FIND YOUR NEXT THING</span><h2>Good briefs. Great possibilities.</h2></div><a href="#campaigns">All campaigns →</a></div>${active.length?campaignCards(active.slice(0,3)):`<section class="ws-card">${empty('New briefs are on the way','Live campaigns will appear here as soon as they open.')}</section>`}`;
}
function campaignHealth(campaigns) {
 return `<div class="campaign-health-grid">${campaigns.map(c=>{const spend=campaignSpend(state,c.id),percent=Math.min(100,Math.round(spend/c.budget*100));return `<article class="ws-card campaign-health"><div class="ws-card-heading"><span class="brand-caption">${esc(c.brand)}</span>${badge(c.status)}</div><h3>${esc(c.title)}</h3><div class="budget-values"><strong>${money(spend)}</strong><span>of ${money(c.budget)}</span></div><progress value="${spend}" max="${c.budget}" aria-label="Budget used for ${esc(c.title)}"></progress><div class="campaign-meta"><span>${percent}% of budget used</span><span>Every ${c.interval}h</span></div>${can('campaigns')?button('Manage campaign','edit-campaign',c.id):''}</article>`;}).join('')}</div>`;
}
function toolbar(placeholder,options) {return `<div class="workspace-toolbar"><label class="search-field"><span aria-hidden="true">⌕</span><span class="visually-hidden">${placeholder}</span><input id="workspace-search" type="search" placeholder="${placeholder}" value="${esc(search)}"></label><label class="filter-field"><span class="visually-hidden">Filter status</span><select id="workspace-filter">${options.map(([v,l])=>`<option value="${v}" ${filter===v?'selected':''}>${l}</option>`).join('')}</select></label></div>`;}
function campaignsPage() {
 const options=admin?[['all','All statuses'],['published','Live'],['scheduled','Scheduled'],['draft','Drafts'],['paused','Paused'],['ended','Ended'],['archived','Archived']]:[['all','All campaigns'],['joined','My campaigns'],['tiktok','TikTok'],['instagram','Instagram'],['youtube','YouTube'],['facebook','Facebook']];
 const campaigns=state.campaigns.filter(c=>(admin||isOpen(c))&&(`${c.title} ${c.brand} ${c.category}`.toLowerCase().includes(search.toLowerCase()))&&(filter==='all'||(admin?displayStatus(c)===filter:filter==='joined'?state.memberships.includes(c.id):c.platforms.includes(filter))));
 return heading(admin?'YOUR CAMPAIGN DESK':'A BRIEF WORTH YOUR TIME',admin?'Campaigns':'Find your next thing.',admin?'Write the brief, set the rewards and choose how often your team checks views.':'Explore the brief, join a campaign, then submit the link to your posted clip.',can('campaigns')?button('+ Create campaign','new-campaign','','primary'):'')+toolbar('Search campaigns',options)+(campaigns.length?campaignCards(campaigns):empty('No campaigns found',admin?'Create your first campaign, or try another filter.':'New briefs appear here as soon as they open. You can also try another filter.'));
}
function clipsPage() {
 const clips=state.clips.filter(c=>(`${c.title} ${campaignFor(c).title}`.toLowerCase().includes(search.toLowerCase()))&&(filter==='all'||c.status===filter));
 return heading('YOUR WORK, ALL TOGETHER','My clips','Track your submissions, views and earnings in one place.',button('+ Submit a clip','submit','','primary'))+toolbar('Search your clips',[['all','All clips'],['submitted','In review'],['approved','Approved'],['rejected','Needs changes']])+`<section class="ws-card table-card">${clipsTable(clips.slice().reverse())}</section>`;
}
function reviewsPage() {
 const clips=state.clips.filter(c=>(`${c.title} ${campaignFor(c).title}`.toLowerCase().includes(search.toLowerCase()))&&(filter==='all'||filter==='due'?(filter!=='due'||(nextCheck(state,c)!==null&&nextCheck(state,c)<=nowSeconds())):c.status===filter)).sort((a,b)=>(a.status==='submitted'?-1:1)-(b.status==='submitted'?-1:1)||(nextCheck(state,a)??Infinity)-(nextCheck(state,b)??Infinity));
 return heading('REVIEW. CHECK. RECORD.','A human eye on every clip.','Approve submissions and record public view counts. Checks are manual; the schedule keeps your place.')+`<div class="workflow-note"><span aria-hidden="true">◷</span><p><strong>Each campaign sets its own interval.</strong> The next check is due that many hours after the last observation. A due time is a reminder, not an automatic view update.</p></div>`+toolbar('Search clips or campaigns',[['all','All clips'],['submitted','Awaiting review'],['due','View checks due'],['approved','Approved'],['rejected','Needs changes']])+`<section class="ws-card table-card">${clipsTable(clips,'admin')}</section>`;
}
function earningsPage() {
 const snaps=state.snapshots.slice().reverse().sort((a,b)=>b.at-a.at);
 const items=admin?[['Creator earnings',money(totalEarnings()),'Credited across all campaigns','↗'],['Eligible views',number(totalViews()),'Latest count per clip','◉'],['View checks recorded',snaps.length,'Each observation kept in history','◷'],['Earning clips',state.clips.filter(c=>clipEarnings(state,c.id)>0).length,'Clips with credited views','▷']]
  :[['Available balance',money(state.balance),'Withdraw from Rs 1,000','↗'],['Total earned',money(totalEarnings()),'From all your clips','◈'],['Verified views',number(totalViews()),'Latest count per clip','◉'],['Earning clips',state.clips.filter(c=>clipEarnings(state,c.id)>0).length,'Clips contributing to your earnings','▷']];
 return heading('FROM VIEWS TO VALUE',admin?'Creator earnings':'Your creativity adds up.',admin?'A record of credits from each manual view check.':'Follow your campaign earnings and performance over time.',admin?(can('payouts')?'<a class="ws-button primary" href="#payouts">Open payouts</a>':''):'<a class="ws-button primary" href="#payouts">Withdraw earnings</a>')+stats(items)+`<section class="ws-card"><div class="ws-card-heading"><div><span class="eyebrow">${admin?'EVERY CHECK LEAVES A TRACE':'YOUR PROGRESS, OVER TIME'}</span><h2>Earnings history</h2></div></div>${snaps.length?`<div class="ws-table-wrap"><table class="ws-table"><thead><tr><th>Clip</th>${admin?'<th>Creator</th>':''}<th>${admin?'Check time':'Updated'}</th><th>Eligible views</th><th>Earnings</th>${admin?'<th>Note</th>':''}</tr></thead><tbody>${snaps.map(s=>{const clip=state.clips.find(c=>c.id===s.clipId);return `<tr><td><strong>${esc(clip.title)}</strong><small>${esc(campaignFor(clip).brand)} · ${PLATFORMS[clip.platform]}</small></td>${admin?`<td>${esc(creatorFor(clip).name)}</td>`:''}<td>${date(s.at)}</td><td class="numeric">${number(s.eligible)}</td><td class="numeric credit">${change(s.credit)}</td>${admin?`<td>${esc(s.note||'Manual view check')}</td>`:''}</tr>`;}).join('')}</tbody></table></div>`:empty('No earnings yet',admin?'Approve a clip and record a view check to start the history.':'Your earnings will appear here as your approved clips gain eligible views.')}</section>`;
}
function activityPage() {return heading('THE OPERATIONS TRAIL','A record of the little things.','Campaign changes, reviews, view checks and payouts by your team.')+`<section class="ws-card activity-list">${state.activity.length?state.activity.map(a=>`<div><span class="activity-mark" aria-hidden="true">✓</span><p><strong>${esc(a.text)}</strong><small>${date(a.at)} · ${esc(a.actor)}</small></p></div>`).join(''):empty('Nothing recorded yet','Team actions appear here.')}</section>`;}
function render() {
 const pages={overview,campaigns:campaignsPage,clips:clipsPage,reviews:reviewsPage,earnings:earningsPage,activity:activityPage,...accounts.pages};
 const allowed=[...(admin?['overview','campaigns','reviews','earnings','activity']:['overview','campaigns','clips','earnings']),...Object.keys(accounts.pages)];
 section=location.hash.slice(1);if(!allowed.includes(section))section='overview';
 const titles={overview:'Overview',campaigns:'Campaigns',clips:'My clips',reviews:'Review & view checks',earnings:admin?'Earnings overview':'Earnings',activity:'Activity log',...accounts.titles};
 $('#current-section').textContent=titles[section];
 document.querySelectorAll('[data-section]').forEach(a=>{a.classList.toggle('active',a.dataset.section===section);if(a.dataset.section===section){a.setAttribute('aria-current','page');a.parentElement.scrollLeft=a.offsetLeft-a.parentElement.offsetLeft-18;}else a.removeAttribute('aria-current');});
 const count=$('[data-count="'+(admin?'reviews':'clips')+'"]');if(count){const n=state.clips.filter(c=>c.status==='submitted').length;count.textContent=n||'';}
 view.innerHTML=pages[section]();
 accounts.updateChrome();
 document.title=`${titles[section]} — Mac Salt Campaign`;
}
function openDialog(title,body,kicker='WORKSPACE') {$('#dialog-title').textContent=title;$('#dialog-eyebrow').textContent=kicker;$('#dialog-body').innerHTML=body;dialog.showModal();}
const field=(label,name,type='text',value='',extra='')=>`<label class="field">${label}<input name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`;
const formError='<p class="form-error" role="alert" hidden></p>';
const formActions=text=>`<div class="form-actions">${button('Cancel','close-dialog')}<button type="submit" class="ws-button primary">${text}</button></div>`;
function campaignDialog(c) {
 const editing=Boolean(c);c??={title:'',brand:'',category:'',brief:'',rules:'',type:'clipping',rate:15000,cap:1500000,budget:10000000,interval:state.workspaceSettings.defaultInterval,status:'draft',platforms:['tiktok','instagram'],startsAt:nowSeconds(),endsAt:nowSeconds()+86400*14,assets:'',art:'energy'};
 const inputDate=n=>new Date(n*1000).toLocaleDateString('en-CA');
 openDialog(editing?'Edit campaign':'A new brief starts here.',`<form id="campaign-form" class="workspace-form" data-id="${editing?esc(c.id):''}"><p class="dialog-intro">Set the brief and reward terms. Creators see it as soon as it is live.</p><div class="form-grid">${field('Campaign title','title','text',c.title,'required minlength="3" maxlength="180"')}${field('Brand name','brand','text',c.brand,'required minlength="2" maxlength="160"')}${field('Category','category','text',c.category,'required minlength="2" maxlength="80"')}<label class="field">Campaign type<select name="type">${['clipping','ugc','sound'].map(v=>`<option ${c.type===v?'selected':''} value="${v}">${v==='ugc'?'Original UGC':v==='sound'?'Sound campaign':'Clipping'}</option>`).join('')}</select></label></div><label class="field">Campaign brief<textarea name="brief" required maxlength="20000">${esc(c.brief)}</textarea></label><label class="field">Content requirements<textarea name="rules" required maxlength="4000">${esc(c.rules)}</textarea></label><fieldset class="platform-fieldset"><legend>Allowed platforms</legend>${Object.entries(PLATFORMS).map(([key,label])=>`<label><input type="checkbox" name="platforms" value="${key}" ${c.platforms.includes(key)?'checked':''}>${label}</label>`).join('')}</fieldset><div class="form-grid three-col">${field('Rate · Rs per 1,000 views','rate','number',c.rate/100,'required min="0.01" max="1000000" step="0.01"')}${field('Maximum per clip · Rs','cap','number',c.cap/100,'required min="0.01" max="100000000" step="0.01"')}${field('Total campaign budget · Rs','budget','number',c.budget/100,'required min="0.01" max="100000000" step="0.01"')}</div><p class="field-hint">Approved clips keep the rate and cap agreed at approval. Changing these terms applies to future approvals.</p><div class="form-grid">${field('Starts on','starts','date',inputDate(c.startsAt),'required')}${field('Ends on · inclusive','ends','date',inputDate(c.endsAt-1),'required')}<label class="field">Manual view check interval<select name="interval">${[1,2,3,4,6,8,12,24,48,72].map(n=>`<option value="${n}" ${c.interval===n?'selected':''}>Every ${n} hour${n>1?'s':''}</option>`).join('')}</select></label><label class="field">Status<select name="status">${['draft','published','paused','ended','archived'].map(s=>`<option value="${s}" ${c.status===s?'selected':''}>${s==='published'?'Live / published':s[0].toUpperCase()+s.slice(1)}</option>`).join('')}</select></label>${field('Source assets link · optional','assets','url',c.assets,'placeholder="https://…" maxlength="2048"')}<label class="field">Campaign cover<select name="art">${[['energy','Summer energy'],['podcast','Podcast studio'],['music','Music studio']].map(([v,l])=>`<option value="${v}" ${c.art===v?'selected':''}>${l}</option>`).join('')}</select></label></div><p class="field-hint">Check schedules pause when a campaign is paused, ended or outside its dates. No automatic platform tracking runs.</p>${formError}${formActions(editing?'Save changes':'Create campaign')}</form>`,'CAMPAIGN DESK');
}
function briefDialog(c) {
 const joined=state.memberships.includes(c.id);
 openDialog(c.title,`<div class="brief-banner art-${esc(c.art)}"><span>${esc(c.brand)} · ${esc(c.category)}</span></div><p class="dialog-intro">${esc(c.brief)}</p><div class="brief-numbers"><div><strong>${money(c.rate)}</strong><small>per 1,000 eligible views</small></div><div><strong>${money(c.cap)}</strong><small>maximum per clip</small></div><div><strong>${shortDate(c.endsAt-1)}</strong><small>campaign ends</small></div></div><h3>The brief</h3><p class="brief-copy">${esc(c.rules)}</p><div class="platform-tags">${c.platforms.map(p=>`<span>${PLATFORMS[p]}</span>`).join('')}</div><p class="field-hint">Ends ${date(c.endsAt-1)} · Post on your own account, then submit the public link. Track your submission status, views and earnings in your dashboard.</p>${c.assets?`<a class="safe-external" href="${esc(safeHttps(c.assets))}" target="_blank" rel="noopener noreferrer">Open source assets ↗</a>`:'<p class="field-hint">No source footage link has been added to this campaign.</p>'}<div class="form-actions">${button('Close','close-dialog')}${button(joined?'Submit a clip':'Join campaign',joined?'submit':'join',c.id,'primary')}</div>`,'CAMPAIGN BRIEF');
}
const accountOptions = (campaign,selected) => state.socialProfiles.filter(p=>campaign.platforms.includes(p.platform)).map(p=>`<option value="${esc(p.id)}" ${p.id===selected?'selected':''}>${esc(p.label)} · ${PLATFORMS[p.platform]}</option>`).join('')||'<option value="">No matching account added</option>';
const accountHint = campaign => `This campaign accepts ${campaign.platforms.map(p=>PLATFORMS[p]).join(', ')}. Add accounts under Social accounts.`;
function submitDialog(campaignId='',revision=null) {
 const campaigns=state.campaigns.filter(c=>state.memberships.includes(c.id)&&isOpen(c)&&(!revision||c.id===revision.campaignId));
 if(!campaigns.length){openDialog(revision?'This campaign has closed.':'Find your first brief.',`<p class="dialog-intro">${revision?'It is no longer taking submissions. Explore the campaigns that are open now.':'Join a live campaign before submitting a posted clip.'}</p><a class="ws-button primary" href="#campaigns" data-action="close-dialog">Explore campaigns →</a>`);return;}
 if(!state.socialProfiles.length){openDialog('Where do you post?',`<p class="dialog-intro">Add the social account you post from first. We use it to confirm the clip is yours.</p><a class="ws-button primary" href="#socials" data-action="close-dialog">Add a social account →</a>`);return;}
 const campaign=campaigns.find(c=>c.id===campaignId)||campaigns.find(c=>state.socialProfiles.some(p=>c.platforms.includes(p.platform)))||campaigns[0];
 openDialog('Send your clip our way.',`<form id="clip-form" class="workspace-form" data-edit-id="${revision?esc(revision.id):''}"><p class="dialog-intro">Post the clip on your own account first, then paste its public link.</p><label class="field">Campaign<select name="campaign">${campaigns.map(c=>`<option value="${esc(c.id)}" ${c.id===campaign.id?'selected':''}>${esc(c.title)}</option>`).join('')}</select></label>${field('Give your clip a title','title','text',revision?.title||'','required minlength="3" maxlength="180"')}<label class="field">Posted from<select name="account" required>${accountOptions(campaign,revision?.accountId)}</select><small class="field-hint" id="account-hint">${accountHint(campaign)}</small></label>${field('Posted video link','url','url',revision?.url||'','required placeholder="https://…" maxlength="2048"')}${formError}${formActions(revision?'Resubmit clip':'Submit clip')}</form>`,'YOUR NEXT CLIP');
}
function safeHttps(value) {try {const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password?u.href:'#';}catch{return '#';}}
function clipDetails(c) {
 const campaign=campaignFor(c),snaps=state.snapshots.filter(s=>s.clipId===c.id).sort((a,b)=>b.at-a.at);
 openDialog(c.title,`<div class="clip-detail-top">${badge(c.status)}<span>${esc(campaign.title)} · ${PLATFORMS[c.platform]}</span></div><p class="field-hint">Submitted ${date(c.submittedAt)}${c.approvedAt?` · Approved ${date(c.approvedAt)}`:''}</p><a class="safe-external" href="${esc(safeHttps(c.url))}" target="_blank" rel="noopener noreferrer">Open posted clip ↗</a>${c.reason?`<p class="form-error">${esc(c.reason)}</p>`:admin&&c.reviewNote?`<p class="field-hint">Review note: ${esc(c.reviewNote)}</p>`:''}<div class="brief-numbers"><div><strong>${number(latestSnapshot(state,c.id)?.eligible||0)}</strong><small>eligible views</small></div><div><strong>${money(clipEarnings(state,c.id))}</strong><small>earned</small></div><div><strong>${admin?`${campaign.interval}h`:money(c.cap??campaign.cap)}</strong><small>${admin?'check interval':'maximum per clip'}</small></div></div><h3>${admin?'View check history':'Performance history'}</h3>${snaps.length?`<div class="snapshot-list">${snaps.map(s=>`<article><div><strong>${number(s.eligible)} eligible views</strong><small>${admin?`${number(s.observed)} observed · `:''}${date(s.at)}</small></div><span>${change(s.credit)}</span>${admin?`<p>${esc(s.note||'Manual check')}</p>`:''}</article>`).join('')}</div>`:`<p class="field-hint">${admin?'No counts recorded yet. Staff will check the public count after approval.':c.status==='approved'?'Performance updates will appear here as your clip gains views.':'Your clip’s performance will appear here after approval.'}</p>`}<div class="form-actions">${button('Close','close-dialog')}${!admin&&c.status==='rejected'?button('Revise clip','revise',c.id,'primary'):can('review')&&c.status==='submitted'?button('Review clip','review',c.id,'primary'):can('review')&&c.status==='approved'?button('Record view check','check',c.id,'primary'):''}</div>`,'CLIP DETAILS');
}
function reviewDialog(c) {
 const account=creatorFor(c).socials.find(p=>p.id===c.accountId);
 openDialog('Give this clip a look.',`<form id="review-form" class="workspace-form" data-id="${esc(c.id)}"><div class="clip-review-summary"><h3>${esc(c.title)}</h3><p>${esc(campaignFor(c).title)} · ${PLATFORMS[c.platform]} · ${esc(creatorFor(c).name)}</p><a class="safe-external" href="${esc(safeHttps(c.url))}" target="_blank" rel="noopener noreferrer">Open posted clip ↗</a>${account?`<p>Check the post is from <a href="${esc(safeHttps(account.url))}" target="_blank" rel="noopener noreferrer">${esc(account.label)} ↗</a>${account.verified?' · verified before':'. Approving marks this account as verified.'}</p>`:''}</div><label class="field">Review decision<select name="decision"><option value="approved">Approve clip</option><option value="rejected">Request changes / reject</option></select></label><label class="field">Review note<textarea name="note" maxlength="2000" placeholder="Required when requesting changes. Change requests are shown to the creator; approval notes stay internal."></textarea></label><div class="workflow-note"><p>Approval locks ${money(campaignFor(c).rate)} per 1,000 views and a ${money(campaignFor(c).cap)} clip cap. Counts are checked manually, every ${campaignFor(c).interval}h.</p></div>${formError}${formActions('Save review')}</form>`,'CLIP REVIEW');
}
function checkDialog(c) {
 const previous=latestSnapshot(state,c.id),local=new Date();local.setMinutes(local.getMinutes()-local.getTimezoneOffset());
 openDialog('A fresh look at the numbers.',`<form id="check-form" class="workspace-form" data-id="${esc(c.id)}"><div class="clip-review-summary"><h3>${esc(c.title)}</h3><p>${esc(campaignFor(c).title)} · ${PLATFORMS[c.platform]}</p><a class="safe-external" href="${esc(safeHttps(c.url))}" target="_blank" rel="noopener noreferrer">Open clip and check count ↗</a></div><p class="field-hint">Previous check: ${previous?`${number(previous.observed)} observed / ${number(previous.eligible)} eligible · ${date(previous.at)}`:'No previous count'}</p><div class="form-grid">${field('Public view count observed','observed','number',previous?.observed||0,'required min="0" max="10000000000" step="1"')}${field('Eligible views · cumulative total','eligible','number',previous?.eligible||0,'required min="0" max="10000000000" step="1"')}</div>${field('Checked at · your local time','at','datetime-local',local.toISOString().slice(0,19),'required step="1"')}<label class="field">Check note<textarea name="note" maxlength="2000" placeholder="e.g. Count checked on the public post."></textarea></label><div class="credit-preview" id="credit-preview" aria-live="polite"></div><p class="field-hint">Save the full cumulative count, not just the increase. A new observation is appended to history. To correct a mistake, enter the lower count and say why: the earnings are adjusted down.</p>${formError}${formActions('Save view check')}</form>`,'MANUAL VIEW CHECK'); updateCredit();
}
function updateCredit() {const form=$('#check-form');if(!form)return;try {const c=state.clips.find(c=>c.id===form.dataset.id),p=previewCredit(state,c,Number(form.elements.observed.value),Number(form.elements.eligible.value));$('#credit-preview').innerHTML=`<span>${number(p.delta)} newly eligible views</span><strong>${change(p.credit)}</strong><small>${p.correction?'This lowers the count. Add a note explaining the correction.':p.capped?'Limited by the clip cap or remaining campaign budget.':'Calculated at the clip’s locked rate.'}</small>`;}catch(e){$('#credit-preview').textContent=e.message;}}
function closeDialog() {if(dialog.open)dialog.close();}
function showError(form,message) {const error=form.querySelector('.form-error');error.textContent=message;error.hidden=false;}
document.addEventListener('click',async event=>{
 if(event.target.closest('.skip-link')){event.preventDefault();$('#workspace-content').focus();return;}
 const target=event.target.closest('[data-action]');if(!target)return;
 const action=target.dataset.action,key=target.dataset.id,c=state.campaigns.find(c=>c.id===key),clip=state.clips.find(c=>c.id===key);
 if(action==='close-dialog'){closeDialog();return;}
 if(action==='new-campaign'&&can('campaigns'))campaignDialog();
 if(action==='edit-campaign'&&can('campaigns')&&c)campaignDialog(c);
 if(action==='brief'&&c)briefDialog(c);
 if(action==='join'&&c){target.disabled=true;try{await act('campaign.join',{id:c.id},'You’re in. Post your clip, then submit the link.',closeDialog);}catch(e){toast(e.message);target.disabled=false;}}
 if(action==='submit'){closeDialog();submitDialog(key);}
 if(action==='clip-details'&&clip){closeDialog();clipDetails(clip);}
 if(action==='revise'&&!admin&&clip?.status==='rejected'){closeDialog();submitDialog(clip.campaignId,clip);}
 if(action==='review'&&can('review')&&clip){closeDialog();reviewDialog(clip);}
 if(action==='check'&&can('review')&&clip){closeDialog();checkDialog(clip);}
 if(action==='logout'){await fetch('/api/auth/logout',{method:'POST'}).catch(()=>{});location.replace('/signup.html#login');}
});
document.addEventListener('submit',async event=>{
 if(!event.target.matches('.workspace-form:not(.account-form)'))return;event.preventDefault();const form=event.target;if(!form.reportValidity())return;
 const data=new FormData(form),text=name=>String(data.get(name)??'').trim(),submit=form.querySelector('[type="submit"]');submit.disabled=true;
 try {
 if(form.id==='campaign-form'){
   const paisa=name=>Math.round(Number(data.get(name))*100),endDate=new Date(data.get('ends')+'T00:00:00');endDate.setDate(endDate.getDate()+1);
   await act('campaign.save',{id:form.dataset.id||undefined,title:text('title'),brand:text('brand'),category:text('category'),brief:text('brief'),rules:text('rules'),type:data.get('type'),status:data.get('status'),platforms:data.getAll('platforms'),rate:paisa('rate'),cap:paisa('cap'),budget:paisa('budget'),interval:Number(data.get('interval')),startsAt:Math.floor(new Date(data.get('starts')+'T00:00:00').getTime()/1000),endsAt:Math.floor(endDate.getTime()/1000),assets:text('assets'),art:data.get('art')},form.dataset.id?'Campaign updated.':'Campaign created.',closeDialog);
 }
 if(form.id==='clip-form')await act('clip.submit',{id:form.dataset.editId||undefined,campaignId:data.get('campaign'),accountId:data.get('account'),title:text('title'),url:text('url')},'Clip submitted for review.',closeDialog);
 if(form.id==='review-form')await act('clip.review',{id:form.dataset.id,decision:data.get('decision'),note:text('note')},'Review saved.',closeDialog);
 if(form.id==='check-form')await act('clip.check',{id:form.dataset.id,observed:Number(data.get('observed')),eligible:Number(data.get('eligible')),at:Math.floor(new Date(data.get('at')).getTime()/1000),note:text('note')},result=>`View check saved. ${change(result.credit)} in earnings.`,closeDialog);
 }catch(error){showError(form,error.message);submit.disabled=false;}
});
document.addEventListener('input',event=>{
 if(event.target.id==='workspace-search'){const selection=event.target.selectionStart;search=event.target.value;render();const input=$('#workspace-search');input.focus();try{input.setSelectionRange(selection,selection);}catch{}}
 if(event.target.closest('#check-form'))updateCredit();
});
document.addEventListener('change',event=>{
 if(event.target.id==='workspace-filter'){filter=event.target.value;render();$('#workspace-filter').focus();}
 if(event.target.matches('#clip-form [name="campaign"]')){const c=state.campaigns.find(c=>c.id===event.target.value);$('#clip-form [name="account"]').innerHTML=accountOptions(c);$('#account-hint').textContent=accountHint(c);}
});
window.addEventListener('hashchange',()=>{search='';filter='all';closeDialog();render();window.scrollTo({top:0,behavior:'instant'});});
const accounts=createAccountPages({admin,can,getState:()=>state,act,toast,render,esc,money,date,heading,button,empty,stats,openDialog,closeDialog,formActions});
const idle=()=>!document.hidden&&!dialog.open&&!document.querySelector('.account-form[data-dirty]')&&!document.querySelector('input:focus,textarea:focus,select:focus');
setInterval(async()=>{if(!state||!idle())return;try{await request();if(idle())render();}catch{/* The next refresh retries. */}},60000);
try{await request();render();}catch(error){view.innerHTML=empty('Your workspace could not open',error.message);}

// Account, support and payout rules shared by the browser and the Worker.
import { InputError, PLATFORMS, cleanText, httpsUrl } from './dashboard-model.mjs';

export const MIN_WITHDRAWAL_PAISA = 100_000;
export const PAYOUT_DAYS = 7;
export const PAYOUT_METHODS = { esewa:'eSewa', khalti:'Khalti', bank:'Bank transfer' };
export const SUPPORT_CATEGORIES = { account:'Account & profile',campaign:'Campaigns & clips',earnings:'Views & earnings',payout:'Withdrawals',other:'Something else' };
export const TICKET_STATUSES = { open:'Awaiting reply', waiting_creator:'Replied', resolved:'Resolved' };
export const WITHDRAWAL_STATUSES = { requested:'Requested', processing:'Processing', paid:'Paid', cancelled:'Cancelled', rejected:'Declined', failed:'Failed' };
export const INQUIRY_STATUSES = { new:'New', contacted:'Contacted', qualified:'Qualified', closed:'Closed' };
export const BUDGET_BANDS = { unsure:'Not sure yet', under_1_lakh:'Under Rs 1 lakh', '1_to_5_lakh':'Rs 1–5 lakh', '5_to_10_lakh':'Rs 5–10 lakh', over_10_lakh:'Over Rs 10 lakh' };
export const CALL_TIMES = { morning:'Morning (10–12)', afternoon:'Afternoon (12–3)', late_afternoon:'Late afternoon (3–6)' };
export const ROLE_DETAILS = {
 owner:{title:'Owner',description:'Everything: campaigns, reviews, support, brand enquiries, payouts and team access.'},
 operations:{title:'Operations',description:'Campaigns, clip reviews, creator support and brand enquiries. No payouts or team access.'},
 reviewer:{title:'Reviewer',description:'Clip reviews and view checks only.'},
 finance:{title:'Finance',description:'Payout methods and withdrawals only.'},
};
const PERMISSIONS = { campaigns:['owner','operations'], review:['owner','operations','reviewer'], support:['owner','operations'], inquiries:['owner','operations'], payouts:['owner','finance'], team:['owner'] };
export const rolesFor = permission => PERMISSIONS[permission];
export const permissionsFor = role => Object.fromEntries(Object.entries(PERMISSIONS).map(([key,roles])=>[key,roles.includes(role)]));

export function validateProfile(input,admin) {
  if(!['rose','peach','lilac','ink'].includes(input.avatar))throw new InputError('Choose an avatar colour.');
  const profile={name:cleanText(input.name,2,120,'Name'),bio:cleanText(input.bio,0,500,'Bio'),avatar:input.avatar};
  return admin?{...profile,title:cleanText(input.title,2,100,'Team title')}:{...profile,city:cleanText(input.city,0,100,'City'),specialty:cleanText(input.specialty,0,100,'Specialty')};
}
export function validateSocialProfile(platform,value) {
  if(!Object.hasOwn(PLATFORMS,platform))throw new InputError('Choose a supported social platform.');
  const url=httpsUrl(value,'Enter the full public HTTPS link to your profile.');
  const host=url.hostname.toLowerCase().replace(/^(www|m)\./,''),path=url.pathname.replace(/\/$/,'');
  const valid=platform==='tiktok'?host==='tiktok.com'&&/^\/@[\w.-]+$/.test(path)
    :platform==='instagram'?host==='instagram.com'&&/^\/[\w.]+$/.test(path)&&!['reel','p','accounts','explore','direct'].includes(path.slice(1))
    :platform==='youtube'?host==='youtube.com'&&/^\/(?:@[\w.-]+|channel\/[\w-]+)$/.test(path)
    :host==='facebook.com'&&/^\/[\w.]+$/.test(path)&&!['reel','watch','groups','marketplace','login','profile.php'].includes(path.slice(1));
  if(!valid)throw new InputError('Use a profile link for the selected platform, rather than a post or video link.');
  const name=path.split('/').at(-1);
  // Channel IDs are case-sensitive; every handle is not.
  return path.startsWith('/channel/')?{url:`https://www.youtube.com${path}`,label:name}
    :{url:`https://www.${host}${path.toLowerCase()}`,label:`@${name.replace(/^@/,'').toLowerCase()}`};
}
export function validateTicket(input) {
  if(!Object.hasOwn(SUPPORT_CATEGORIES,input.category))throw new InputError('Choose a support topic.');
  return {category:input.category,subject:cleanText(input.subject,5,160,'Subject'),body:cleanText(input.body,10,4000,'Message')};
}
export function validatePayoutMethod(input) {
  const {method}=input;
  if(!Object.hasOwn(PAYOUT_METHODS,method))throw new InputError('Choose a payout method.');
  const name=cleanText(input.name,2,120,'Account holder name');
  if(method==='bank') {
    const number=String(input.number||'').replace(/[\s-]/g,'');
    if(!/^[A-Za-z0-9]{6,30}$/.test(number))throw new InputError('Enter a valid bank account number.');
    const bank=cleanText(input.bank,2,120,'Bank name');
    return {method,label:`${bank} ••${number.slice(-4)}`.slice(0,120),details:{name,bank,branch:cleanText(input.branch,0,120,'Branch'),number}};
  }
  const number=String(input.number||'').replace(/[\s-]/g,'').replace(/^\+?977(?=9\d{9}$)/,'');
  if(!/^9\d{9}$/.test(number))throw new InputError('Enter the 10-digit mobile number registered with your wallet.');
  return {method,label:`${PAYOUT_METHODS[method]} ••${number.slice(-4)}`,details:{name,number}};
}
export function validateInquiry(input) {
  const phone=cleanText(input.phone,7,32,'Phone number');
  if(!/^\+?[\d\s()-]{7,}$/.test(phone))throw new InputError('Enter a valid phone number.');
  const email=cleanText(input.email,0,320,'Email');
  if(email&&!/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(email))throw new InputError('Enter a valid email address.');
  if(!Object.hasOwn(BUDGET_BANDS,input.budget)||!Object.hasOwn(CALL_TIMES,input.time))throw new InputError('Choose a budget and a time to call.');
  return {name:cleanText(input.name,2,120,'Your name'),company:cleanText(input.company,2,160,'Brand name'),phone,email:email||null,budget:input.budget,time:input.time,message:cleanText(input.message,0,4000,'Message')||null};
}

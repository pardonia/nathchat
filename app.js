import {createClient} from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';
import {SUPABASE_URL,SUPABASE_ANON_KEY,TURNSTILE_SITE_KEY} from './config.js';
const db=createClient(SUPABASE_URL,SUPABASE_ANON_KEY), view=document.querySelector('#view'), nav=document.querySelector('nav');
let me, chat;
// All user text goes through text nodes, never innerHTML
const el=(tag,props={},...kids)=>{const n=Object.assign(document.createElement(tag),props);n.append(...kids.filter(Boolean));return n};
let timer;const say=t=>{clearTimeout(timer);document.querySelector('#msg').textContent=t||'';timer=setTimeout(()=>document.querySelector('#msg').textContent='',6000)};
// #hashtags become buttons; everything else stays plain text
const rich=text=>el('p',{},...text.split(/(#[\p{L}\p{N}_]+|(?<![\w.])@[a-z0-9_]{3,15})/u).map(x=>/^[#@]./.test(x)?el('button',{type:'button',className:'tag',textContent:x,onclick:()=>(x[0]==='#'?tag(x):mention(x.slice(1))).catch(e=>say(e.message))}):x));
async function tag(t){const l=await run(posts().ilike('body','%'+t.replace(/_/g,'\\_')+'%'));show(el('h2',{textContent:t}),...l.map(p=>post(p,()=>tag(t))))}
async function mention(h){const p=await run(db.from('profiles').select('id').eq('handle',h).maybeSingle());p?await profile(p.id):say('No one has that handle.')}
const src=path=>db.storage.from('media').getPublicUrl(path).data.publicUrl;
const face=p=>p.avatar?el('img',{className:'face',src:src(p.avatar),alt:''}):el('span',{className:'face',textContent:p.handle[0].toUpperCase()});
let token;
function captcha(){
 if(!TURNSTILE_SITE_KEY)return null;
 const box=el('div'),render=()=>turnstile.render(box,{sitekey:TURNSTILE_SITE_KEY,theme:'dark',callback:t=>token=t});
 if(window.turnstile)setTimeout(render);else document.head.append(el('script',{src:'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit',onload:render}));
 return box;
}
const human=async q=>{try{return await run(q)}finally{token=undefined;window.turnstile?.reset()}};
const run=async q=>{const {data,error}=await q;if(error){say(error.message);throw error}return data};
const btn=(t,fn,cls='')=>el('button',{type:'button',textContent:t,className:cls,onclick:async()=>{say();try{await fn()}catch(e){say(e.message)}}});
const form=(fields,label,fn)=>{const f=el('form',{},...fields,el('button',{className:'go',textContent:label}));f.onsubmit=async e=>{e.preventDefault();say();try{await fn(f)}catch(x){say(x.message)}};return f};
const field=(name,type='text',extra={})=>el(type==='area'?'textarea':'input',{name,placeholder:name,ariaLabel:name,required:true,...(type==='area'?{}:{type}),...extra});
const who=p=>p.name+(p.verified?' ✓':'')+' @'+p.handle;
const show=(...n)=>{view.replaceChildren(...n);scrollTo(0,0)};

function auth(){
 nav.replaceChildren();document.querySelector('#trends').replaceChildren();document.querySelector('#who').replaceChildren();
 const creds=f=>({email:f.elements.email.value,password:f.elements.password.value,options:{captchaToken:token}});
 show(...[captcha()].filter(Boolean),el('section',{textContent:'Log in'}),form([field('email','email'),field('password','password')],'Log in',async f=>{await human(db.auth.signInWithPassword(creds(f)))}),
 el('section',{textContent:'Create your account'}),form([field('handle','text',{pattern:'[a-z0-9_]{3,15}',title:'3-15 lowercase letters, numbers or _'}),field('email','email'),field('password','password',{minLength:10}),el('label',{},el('input',{type:'checkbox',required:true}),' I am 13 or older and accept the ',el('a',{href:'/legal.html#terms',textContent:'Terms'}),' and ',el('a',{href:'/legal.html#privacy',textContent:'Privacy Policy'}))],'Sign up',async f=>{
  const d=await human(db.auth.signUp({...creds(f),options:{captchaToken:token,data:{handle:f.elements.handle.value}}}));if(!d.session)say('Check your email to confirm your account.')}));
}
function post(p,reload){
 const mine=p.author===me.id, liked=p.likes.some(l=>l.user_id===me.id);
 return el('article',{},face(p.profiles),btn(who(p.profiles),()=>profile(p.author),'name'),el('small',{textContent:' '+new Date(p.created_at).toLocaleString()}),rich(p.body),
  btn((liked?'♥ ':'♡ ')+p.likes.length,async()=>{await run(liked?db.from('likes').delete().match({user_id:me.id,post_id:p.id}):db.from('likes').insert({post_id:p.id}));await reload()},liked?'liked':''),
  btn(p.bookmarks.length?'Saved':'Save',async()=>{await run(p.bookmarks.length?db.from('bookmarks').delete().eq('post_id',p.id):db.from('bookmarks').insert({post_id:p.id}));await reload()}),
  btn('Replies',()=>thread(p)),
  mine&&me.tier&&Date.now()-new Date(p.created_at)<36e5?btn('Edit',async()=>{const body=prompt('Edit post',p.body);if(body){await run(db.from('posts').update({body}).eq('id',p.id));await reload()}}):null,
  mine?btn('Delete',async()=>{await run(db.from('posts').delete().eq('id',p.id));await reload()}):btn('Report',async()=>{await run(db.from('reports').insert({post_id:p.id}));say('Reported.')}));
}
const posts=()=>db.from('posts').select('*,profiles!posts_author_fkey(*),likes(user_id),bookmarks(user_id)').order('created_at',{ascending:false}).limit(50);
const composer=(parent,reload,community)=>{const max=me.tier?4000:280,left=el('small',{textContent:max}),box=field('What is happening?','area',{maxLength:max,rows:3});box.oninput=()=>left.textContent=max-box.value.length;
 box.onkeydown=e=>{if(e.key==='Enter'&&(e.metaKey||e.ctrlKey))box.form.requestSubmit()};
 return form([box,left,' '],parent?'Reply':'Post',async f=>{await run(db.from('posts').insert({body:box.value,parent_id:parent,community_id:community}));await reload()})};
let following=false;
async function feed(){
 const [list,f]=await Promise.all([run(posts().is('parent_id',null).limit(100)),run(db.from('follows').select('followee').eq('follower',me.id))]);
 const mine=new Set(f.map(x=>x.followee));
 const score=p=>(1+p.likes.length*3+(mine.has(p.author)?10:0))/((Date.now()-new Date(p.created_at))/36e5+2)**1.3;
 const items=following?list.filter(p=>mine.has(p.author)):[...list].sort((a,b)=>score(b)-score(a));
 const tab=(t,v)=>btn(t,()=>{following=v;return feed()},following===v?'tab on':'tab');
 show(el('div',{className:'tabs'},tab('For you',false),tab('Following',true)),composer(null,feed),...(items.length?items.map(p=>post(p,feed)):[el('section',{textContent:following?'Follow people to fill this tab.':'No posts yet. Write the first one.'})]));
 const counts={};for(const p of list)for(const t of p.body.match(/#[\p{L}\p{N}_]+/gu)||[])counts[t]=(counts[t]||0)+1;
 const top=Object.entries(counts).sort((a,b)=>b[1]-a[1]).slice(0,6);
 document.querySelector('#trends').replaceChildren(el('h2',{textContent:'Trending'}),...(top.length?top.map(([t,n])=>btn(t+' · '+n,()=>tag(t),'tag row')):[el('small',{textContent:'No hashtags yet.'})]));
}
async function thread(p){const list=await run(posts().eq('parent_id',p.id));show(el('section',{textContent:who(p.profiles)+': '+p.body}),composer(p.id,()=>thread(p)),...list.map(r=>post(r,()=>thread(p))))}
async function people_list(title,col,other,id){
 const ids=(await run(db.from('follows').select(other).eq(col,id))).map(x=>x[other]);
 const l=await run(db.from('profiles').select().in('id',ids));
 show(el('h2',{textContent:title}),...(l.length?l.map(row):[el('section',{textContent:'Nobody yet.'})]));
}
const row=p=>el('article',{},face(p),btn(who(p),()=>profile(p.id),'name'),el('p',{textContent:p.bio}));
function upload(kind){
 const input=el('input',{type:'file',accept:'image/jpeg,image/png,image/webp',ariaLabel:'Change '+kind});
 input.onchange=async()=>{const file=input.files[0];if(!file)return;try{
  if(file.size>2097152)throw Error('Images must be under 2 MB.');
  const path=me.id+'/'+kind+'-'+Date.now();
  await run(db.storage.from('media').upload(path,file));
  const old=me[kind];await run(db.from('profiles').update({[kind]:path}).eq('id',me.id));
  if(old)await db.storage.from('media').remove([old]);
  me[kind]=path;await profile(me.id)}catch(e){say(e.message)}};
 return el('label',{textContent:(kind==='avatar'?'Profile photo':'Banner')+' '},input);
}
async function profile(id){
 const count=(col)=>db.from('follows').select('*',{count:'exact',head:true}).eq(col,id);
 const [p,list,a,b]=await Promise.all([run(db.from('profiles').select().eq('id',id).single()),run(posts().eq('author',id)),count('followee'),count('follower')]);
 const banner=el('div',{className:'banner'});if(p.banner)banner.style.backgroundImage=`url("${src(p.banner)}")`;
 const head=el('section',{},banner,face(p),el('h2',{textContent:who(p)}),el('p',{textContent:p.bio}),p.website&&el('a',{href:p.website,textContent:p.website.slice(8),target:'_blank',rel:'noopener noreferrer nofollow ugc'}),
  el('div',{},btn((a.count||0)+' Followers',()=>people_list('Followers','followee','follower',id),'tag'),' ',btn((b.count||0)+' Following',()=>people_list('Following','follower','followee',id),'tag')));
 if(id===me.id){const f=form([field('name','text',{value:p.name,maxLength:50}),field('bio','area',{value:p.bio,required:false,maxLength:160}),field('website','url',{value:p.website||'',required:false,placeholder:'https://your-link'})],'Save profile',async f=>{const v=f.elements;await run(db.from('profiles').update({name:v.name.value,bio:v.bio.value,website:v.website.value||null}).eq('id',id));me=await run(db.from('profiles').select().eq('id',id).single());await profile(id)});
  head.append(el('details',{},el('summary',{textContent:'Edit profile'}),upload('avatar'),upload('banner'),f),...(p.tier?[btn('Manage subscription',()=>subscribe(''),'go')]:[el('details',{},el('summary',{textContent:'Subscribe'}),...[['basic_month','Basic $3/month: long posts, editing'],['basic_year','Basic $32/year'],['premium_month','Premium $8/month: adds a checkmark'],['premium_year','Premium $84/year']].map(([k,t])=>btn(t,()=>subscribe(k))))]),
  btn('Download my data',download),btn('Delete account',async()=>{if(!confirm('Permanently delete your account and everything you posted?'))return;const files=await run(db.storage.from('media').list(me.id));if(me.tier)throw Error('Cancel your subscription first');if(files.length)await run(db.storage.from('media').remove(files.map(x=>me.id+'/'+x.name)));await run(db.rpc('delete_me'));await db.auth.signOut({scope:'local'})}))}
 else{const f=await run(db.from('follows').select().match({follower:me.id,followee:id}));
  head.append(el('div',{},btn(f.length?'Unfollow':'Follow',async()=>{await run(f.length?db.from('follows').delete().match({follower:me.id,followee:id}):db.from('follows').insert({followee:id}));await profile(id)},'go'),btn('Message',()=>dm(p)),btn('Block',async()=>{await run(db.from('blocks').insert({blocked:id}));await feed()})))}
 show(head,...list.map(x=>post(x,()=>profile(id))));
}
async function inbox(){
 const m=await run(db.from('messages').select().order('created_at',{ascending:false}).limit(200));
 const ids=[...new Set(m.map(x=>x.sender===me.id?x.recipient:x.sender))];
 const l=await run(db.from('profiles').select().in('id',ids));
 show(el('h2',{textContent:'Messages'}),...(ids.length?ids.map(i=>l.find(p=>p.id===i)).map(p=>el('article',{},face(p),btn(who(p),()=>dm(p),'name'))):[el('section',{textContent:'No messages yet. Open a profile and press Message.'})]));
}
async function markets(){
 show(el('h2',{textContent:'Crypto, last 7 days'}),el('section',{textContent:'Loading prices…'}));
 const r=await fetch('https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=bitcoin,ethereum,solana,dogecoin,ripple&sparkline=true');
 if(!r.ok)throw Error('Prices are unavailable right now. Try again in a minute.');
 const cards=(await r.json()).map(c=>{const v=c.sparkline_in_7d.price,lo=Math.min(...v),hi=Math.max(...v),ns='http://www.w3.org/2000/svg';
  const g=document.createElementNS(ns,'svg'),line=document.createElementNS(ns,'polyline');
  g.setAttribute('viewBox','0 0 100 30');g.setAttribute('preserveAspectRatio','none');g.setAttribute('class','chart');
  line.setAttribute('points',v.map((y,i)=>i/(v.length-1)*100+','+(29-(y-lo)/(hi-lo||1)*28)).join(' '));g.append(line);
  return el('section',{},el('b',{textContent:c.name+' $'+c.current_price.toLocaleString()}),el('small',{textContent:'  '+(c.price_change_percentage_24h??0).toFixed(2)+'% 24h'}),g)});
 show(el('h2',{textContent:'Crypto, last 7 days'}),...cards,el('small',{textContent:'Data from CoinGecko. Not financial advice.'}));
}
async function sports(league='football/nfl'){
 const r=await fetch(`https://site.api.espn.com/apis/site/v2/sports/${league}/scoreboard`);
 if(!r.ok)throw Error('Scores are unavailable right now.');
 const games=(await r.json()).events||[];
 show(el('div',{className:'tabs'},...[['NFL','football/nfl'],['NBA','basketball/nba'],['NHL','hockey/nhl'],['EPL','soccer/eng.1']].map(([t,l])=>btn(t,()=>sports(l),l===league?'tab on':'tab'))),
  ...(games.length?games.map(e=>el('section',{},el('b',{textContent:e.competitions[0].competitors.map(c=>c.team.abbreviation+' '+(c.score??'')).join('  ·  ')}),el('p',{textContent:e.status.type.shortDetail}))):[el('section',{textContent:'No games listed.'})]),el('small',{textContent:'Scores from ESPN.'}));
}
async function download(){
 const all={};
 for(const [t,col] of [['bookmarks','user_id'],['lists','owner'],['community_members','user_id'],['profiles','id'],['posts','author'],['likes','user_id'],['follows','follower'],['blocks','blocker']])all[t]=await run(db.from(t).select().eq(col,me.id));
 all.messages=await run(db.from('messages').select());
 el('a',{href:URL.createObjectURL(new Blob([JSON.stringify(all,null,1)],{type:'application/json'})),download:'nathchat-data.json'}).click();
}
async function dm(p){
 chat=p;const list=await run(db.from('messages').select().or(`and(sender.eq.${me.id},recipient.eq.${p.id}),and(sender.eq.${p.id},recipient.eq.${me.id})`).order('created_at',{ascending:false}).limit(100));
 show(el('section',{textContent:'Messages with '+who(p)}),...list.reverse().map(m=>el('article',{},el('small',{textContent:m.sender===me.id?'You':p.name}),el('p',{textContent:m.body}))),
  form([field('message','text',{maxLength:2000})],'Send',async f=>{const {error}=await db.from('messages').insert({recipient:p.id,body:f.elements.message.value});if(error)throw Error(error.code==='42501'?'They need to follow you before you can message them.':error.message);await dm(p)}));
}
async function people(){
 const results=el('div');
 show(el('h2',{textContent:'Search'}),form([field('search by handle')],'Search',async f=>{const l=await run(db.from('profiles').select().ilike('handle',f.elements[0].value.replace(/[%_]/g,'\\$&')+'%').limit(20));results.replaceChildren(...(l.length?l.map(row):[el('section',{textContent:'No one found.'})]))}),results);
}
const ICONS={Premium:'M12 3l3 6 6 1-4 4 1 7-6-3-6 3 1-7-4-4 6-1z',Lists:'M5 3h14v18H5zM8 8h8M8 12h8M8 16h5',Bookmarks:'M6 3h12v18l-6-4-6 4z',Communities:'M8 4a3 3 0 100 6 3 3 0 000-6zm9 1a3 3 0 100 6 3 3 0 000-6zM2 20c0-8 12-8 12 0m1-6c4-1 7 1 7 6',More:'M12 3a9 9 0 100 18 9 9 0 000-18zM7 12h.01M12 12h.01M17 12h.01',Home:'M3 11l9-8 9 8v10h-6v-6H9v6H3z',Explore:'M10 3a7 7 0 100 14 7 7 0 000-14zm5 12l6 6',Notifications:'M6 17V10a6 6 0 0112 0v7l2 2H4zM10 21h4',Chat:'M3 5h18v14H3zM3 6l9 7 9-7',Markets:'M3 17l6-6 4 4 8-9',Sports:'M7 4h10v5a5 5 0 01-10 0zM12 14v5M8 20h8',Profile:'M12 4a4 4 0 100 8 4 4 0 000-8zM4 21c0-8 16-8 16 0','Log out':'M10 4H4v16h6M9 12h11m-4-4l4 4-4 4'};
async function suggest(){
 const f=(await run(db.from('follows').select('followee').eq('follower',me.id))).map(x=>x.followee);
 const l=(await run(db.from('profiles').select().neq('id',me.id).limit(30))).filter(p=>!f.includes(p.id)).slice(0,4);
 document.querySelector('#who').replaceChildren(...(l.length?[el('h2',{textContent:'Who to follow'}),...l.map(p=>el('div',{className:'who'},btn(who(p),()=>profile(p.id),'name'),btn('Follow',async()=>{await run(db.from('follows').insert({followee:p.id}));await suggest()},'go')))]:[]));
}
document.querySelector('#find').onsubmit=async e=>{e.preventDefault();const q=e.target.elements.q.value.trim();if(!me||!q)return;chat=null;try{
 if(q[0]==='#')await tag(q);else{const l=await run(db.from('profiles').select().ilike('handle',q.replace(/^@/,'').replace(/[%_]/g,'\\$&')+'%').limit(20));show(el('h2',{textContent:'People'}),...(l.length?l.map(row):[el('section',{textContent:'No one found.'})]))}}catch(x){say(x.message)}};
const title=t=>el('h2',{textContent:t}), note=t=>el('section',{textContent:t});
const feedOf=(head,list,reload,empty)=>show(...head,...(list.length?list.map(p=>post(p,reload)):[note(empty)]));
async function explore(){await people();view.prepend(el('section',{},btn('Markets',markets),' ',btn('Sports',()=>sports())));
 const l=await run(posts().ilike('body','%#%'));view.append(title('Latest hashtags'),...l.map(p=>post(p,explore)))}
async function bookmarks(){const ids=(await run(db.from('bookmarks').select('post_id'))).map(x=>x.post_id);feedOf([title('Bookmarks')],await run(posts().in('id',ids)),bookmarks,'Press Save on a post to keep it here.')}
async function notifications(){
 const mine=(await run(db.from('posts').select('id').eq('author',me.id).limit(200))).map(x=>x.id);
 const [f,l,r,m,blocked]=await Promise.all([run(db.from('follows').select().eq('followee',me.id).order('created_at',{ascending:false}).limit(30)),
  run(db.from('likes').select().in('post_id',mine).neq('user_id',me.id).order('created_at',{ascending:false}).limit(30)),
  run(posts().in('parent_id',mine).neq('author',me.id)),run(posts().ilike('body','%@'+me.handle.replace(/_/g,'\\_')+'%').neq('author',me.id)),run(db.from('blocks').select('blocked'))]);
 const hide=new Set(blocked.map(x=>x.blocked));
 const all=[...f.map(x=>[x.follower,'followed you',x.created_at]),...l.map(x=>[x.user_id,'liked your post',x.created_at]),...r.map(x=>[x.author,'replied: '+x.body,x.created_at]),...m.map(x=>[x.author,'mentioned you: '+x.body,x.created_at])].filter(x=>!hide.has(x[0])).sort((a,b)=>b[2].localeCompare(a[2]));
 const who_=await run(db.from('profiles').select().in('id',all.map(x=>x[0])));
 show(title('Notifications'),...(all.length?all.map(([id,t,d])=>{const p=who_.find(x=>x.id===id);return el('article',{},face(p),btn(who(p),()=>profile(id),'name'),el('p',{textContent:t}),el('small',{textContent:new Date(d).toLocaleString()}))}):[note('Nothing yet.')]));
}
function premium(){
 show(title('Premium'),...(me.tier?[note('Your plan: '+me.tier),btn('Manage subscription',()=>subscribe(''),'go')]:[['Basic','4,000-character posts and editing for 1 hour','basic','$3','$32'],['Premium','Everything in Basic, plus a checkmark','premium','$8','$84']].map(([n,d,k,m,y])=>el('section',{},el('b',{textContent:n}),el('p',{textContent:d}),btn(m+' a month',()=>subscribe(k+'_month'),'go'),' ',btn(y+' a year',()=>subscribe(k+'_year'))))));
}
async function lists(){
 const l=await run(db.from('lists').select());
 show(title('Lists'),form([field('new list name','text',{maxLength:40})],'Create list',async f=>{await run(db.from('lists').insert({name:f.elements[0].value}));await lists()}),...l.map(x=>el('article',{},btn(x.name,()=>list(x),'name'))));
}
async function list(x){
 const ids=(await run(db.from('list_members').select('member').eq('list_id',x.id))).map(m=>m.member);
 const add=form([field('add by handle')],'Add',async f=>{const p=await run(db.from('profiles').select('id').eq('handle',f.elements[0].value.replace('@','')).maybeSingle());if(!p)return say('No one has that handle.');await run(db.from('list_members').insert({list_id:x.id,member:p.id}));await list(x)});
 feedOf([title(x.name),add,btn('Delete list',async()=>{await run(db.from('lists').delete().eq('id',x.id));await lists()})],await run(posts().in('author',ids)),()=>list(x),'Add people to see their posts here.');
}
async function communities(){
 const l=await run(db.from('communities').select().limit(100));
 show(title('Communities'),form([field('new community name','text',{minLength:3,maxLength:40})],'Create community',async f=>{const c=await run(db.from('communities').insert({name:f.elements[0].value}).select().single());await run(db.from('community_members').insert({community_id:c.id}));await community(c)}),...l.map(c=>el('article',{},btn(c.name,()=>community(c),'name'))));
}
async function community(c){
 const joined=(await run(db.from('community_members').select().match({community_id:c.id,user_id:me.id}))).length;
 const toggle=btn(joined?'Leave':'Join',async()=>{await run(joined?db.from('community_members').delete().match({community_id:c.id,user_id:me.id}):db.from('community_members').insert({community_id:c.id}));await community(c)},'go');
 feedOf([title(c.name),el('section',{},toggle),joined?composer(null,()=>community(c),c.id):null].filter(Boolean),await run(posts().eq('community_id',c.id).is('parent_id',null)),()=>community(c),'No posts here yet.');
}
function more(){
 show(title('More'),el('section',{},btn('Markets',markets),' ',btn('Sports',()=>sports()),' ',btn('Download my data',download)),el('section',{},...[['terms','Terms'],['privacy','Privacy'],['rules','Rules'],['ads','Ads'],['data','Your data']].map(([i,t])=>el('a',{href:'/legal.html#'+i,textContent:t+'  '}))),el('section',{},btn('Log out',()=>db.auth.signOut())));
}
function item(t,fn){const b=btn('',fn,'item');b.setAttribute('aria-label',t);b.innerHTML=`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[t]}"/></svg><span>${t}</span>`;return b}
async function subscribe(plan){
 const {data:{session}}=await db.auth.getSession();
 const r=await fetch(SUPABASE_URL+'/functions/v1/billing?plan='+plan,{method:'POST',headers:{Authorization:'Bearer '+session.access_token}});
 if(!r.ok)throw Error('Could not open billing. Try again.');
 location.href=(await r.json()).url;
}
let current;
db.auth.onAuthStateChange((_,s)=>setTimeout(async()=>{
 if(s?.user.id===current&&current!==undefined)return;current=s?.user.id??null;
 db.removeAllChannels();chat=null;if(!s)return auth();
 try{me=await run(db.from('profiles').select().eq('id',current).single());
 const go=fn=>()=>{chat=null;return fn()};
 const open=fn=>()=>{chat=null;return fn()};
 nav.replaceChildren(...[['Home',feed],['Explore',explore],['Notifications',notifications],['Chat',inbox],['Premium',premium],['Lists',lists],['Bookmarks',bookmarks],['Communities',communities],['Profile',()=>profile(me.id)],['More',more]].map(([t,fn])=>item(t,open(fn))));
 nav.append(btn('Post',async()=>{chat=null;await feed();view.querySelector('textarea').focus()},'go post'),btn(who(me),open(()=>profile(me.id)),'me'));
 suggest().catch(e=>say(e.message));
 db.channel('dm').on('postgres_changes',{event:'INSERT',schema:'public',table:'messages',filter:'recipient=eq.'+me.id},e=>{chat?.id===e.new.sender&&view.querySelector('input')?.value===''?dm(chat):say('New message')}).subscribe();
 await feed()}catch(e){say(e.message)}
}));

// Monochrome WebGL contour field
const c=document.querySelector('canvas'),g=c.getContext('webgl');
if(g){const p=g.createProgram();
 for(const [t,src] of [[g.VERTEX_SHADER,'attribute vec2 a;void main(){gl_Position=vec4(a,0,1);}'],[g.FRAGMENT_SHADER,'precision mediump float;uniform float t;uniform vec2 r;void main(){vec2 u=gl_FragCoord.xy/r.y*3.;float v=u.y+sin(u.x*1.3+t)*.5+sin(u.x*.7-u.y+t*.6)*.6;gl_FragColor=vec4(vec3(smoothstep(.94,1.,sin(v*14.))*.6),1);}']]){const s=g.createShader(t);g.shaderSource(s,src);g.compileShader(s);g.attachShader(p,s)}
 g.linkProgram(p);g.useProgram(p);g.bindBuffer(g.ARRAY_BUFFER,g.createBuffer());g.bufferData(g.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),g.STATIC_DRAW);g.enableVertexAttribArray(0);g.vertexAttribPointer(0,2,g.FLOAT,false,0,0);
 const still=matchMedia('(prefers-reduced-motion: reduce)').matches;
 const draw=ms=>{if(c.width!==innerWidth||c.height!==innerHeight){c.width=innerWidth;c.height=innerHeight;g.viewport(0,0,c.width,c.height)}g.uniform1f(g.getUniformLocation(p,'t'),ms/6000);g.uniform2f(g.getUniformLocation(p,'r'),c.width,c.height);g.drawArrays(g.TRIANGLES,0,3);if(!still)requestAnimationFrame(draw)};draw(0)}

import {createClient} from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';
import {SUPABASE_URL,SUPABASE_ANON_KEY,TURNSTILE_SITE_KEY} from './config.js';
const db=createClient(SUPABASE_URL,SUPABASE_ANON_KEY), view=document.querySelector('#view'), nav=document.querySelector('nav');
let me, chat;
// All user text goes through text nodes, never innerHTML
const el=(tag,props={},...kids)=>{const n=Object.assign(document.createElement(tag),props);n.append(...kids.filter(Boolean));return n};
let timer;const say=t=>{clearTimeout(timer);document.querySelector('#msg').textContent=t||'';timer=setTimeout(()=>document.querySelector('#msg').textContent='',6000)};
// #hashtags become buttons; everything else stays plain text
const rich=text=>el('p',{},...text.split(/(#[\p{L}\p{N}_]+)/u).map(x=>x.startsWith('#')?el('button',{type:'button',className:'tag',textContent:x,onclick:()=>tag(x).catch(e=>say(e.message))}):x));
async function tag(t){const l=await run(posts().ilike('body','%'+t.replace(/_/g,'\\_')+'%'));show(el('section',{},el('h2',{textContent:t})),...l.map(p=>post(p,()=>tag(t))))}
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
const show=(...n)=>view.replaceChildren(...n);

function auth(){
 nav.replaceChildren();
 const creds=f=>({email:f.elements.email.value,password:f.elements.password.value,options:{captchaToken:token}});
 show(...[captcha()].filter(Boolean),el('section',{textContent:'Log in'}),form([field('email','email'),field('password','password')],'Log in',async f=>{await human(db.auth.signInWithPassword(creds(f)))}),
 el('section',{textContent:'Create your account'}),form([field('handle','text',{pattern:'[a-z0-9_]{3,15}',title:'3-15 lowercase letters, numbers or _'}),field('email','email'),field('password','password',{minLength:10}),el('label',{},el('input',{type:'checkbox',required:true}),' I am 13 or older and accept the ',el('a',{href:'/legal.html#terms',textContent:'Terms'}),' and ',el('a',{href:'/legal.html#privacy',textContent:'Privacy Policy'}))],'Sign up',async f=>{
  const d=await human(db.auth.signUp({...creds(f),options:{captchaToken:token,data:{handle:f.elements.handle.value}}}));if(!d.session)say('Check your email to confirm your account.')}));
}
function post(p,reload){
 const mine=p.author===me.id, liked=p.likes.some(l=>l.user_id===me.id);
 return el('article',{},btn(who(p.profiles),()=>profile(p.author)),el('small',{textContent:' '+new Date(p.created_at).toLocaleString()}),rich(p.body),
  btn((liked?'♥ ':'♡ ')+p.likes.length,async()=>{await run(liked?db.from('likes').delete().match({user_id:me.id,post_id:p.id}):db.from('likes').insert({post_id:p.id}));await reload()},liked?'liked':''),
  btn('Replies',()=>thread(p)),
  mine&&me.tier&&Date.now()-new Date(p.created_at)<36e5?btn('Edit',async()=>{const body=prompt('Edit post',p.body);if(body){await run(db.from('posts').update({body}).eq('id',p.id));await reload()}}):null,
  mine?btn('Delete',async()=>{await run(db.from('posts').delete().eq('id',p.id));await reload()}):btn('Report',async()=>{await run(db.from('reports').insert({post_id:p.id}));say('Reported.')}));
}
const posts=()=>db.from('posts').select('*,profiles!posts_author_fkey(*),likes(user_id)').order('created_at',{ascending:false}).limit(50);
const composer=(parent,reload)=>{const max=me.tier?4000:280,left=el('small',{textContent:max}),box=field('What is happening?','area',{maxLength:max,rows:3});box.oninput=()=>left.textContent=max-box.value.length;
 box.onkeydown=e=>{if(e.key==='Enter'&&(e.metaKey||e.ctrlKey))box.form.requestSubmit()};
 return form([box,left,' '],parent?'Reply':'Post',async f=>{await run(db.from('posts').insert({body:box.value,parent_id:parent}));await reload()})};
async function feed(){const list=await run(posts().is('parent_id',null));show(composer(null,feed),...(list.length?list.map(p=>post(p,feed)):[el('section',{textContent:'No posts yet. Write the first one.'})]))}
async function thread(p){const list=await run(posts().eq('parent_id',p.id));show(el('section',{textContent:who(p.profiles)+': '+p.body}),composer(p.id,()=>thread(p)),...list.map(r=>post(r,()=>thread(p))))}
async function profile(id){
 const p=await run(db.from('profiles').select().eq('id',id).single()), list=await run(posts().eq('author',id));
 const head=el('section',{},el('h2',{textContent:who(p)}),el('p',{textContent:p.bio}));
 if(id===me.id) head.append(form([field('name','text',{value:p.name,maxLength:50}),field('bio','area',{value:p.bio,required:false,maxLength:160})],'Save profile',async f=>{await run(db.from('profiles').update({name:f.elements.name.value,bio:f.elements.bio.value}).eq('id',id));me=await run(db.from('profiles').select().eq('id',id).single());await profile(id)}),...(p.tier?[btn('Manage subscription',()=>subscribe(''),'go')]:[['basic_month','Basic $3/month: long posts, editing'],['basic_year','Basic $32/year'],['premium_month','Premium $8/month: adds a checkmark'],['premium_year','Premium $84/year']].map(([k,t])=>btn(t,()=>subscribe(k),'go'))));
 else{const f=await run(db.from('follows').select().match({follower:me.id,followee:id}));
  head.append(btn(f.length?'Unfollow':'Follow',async()=>{await run(f.length?db.from('follows').delete().match({follower:me.id,followee:id}):db.from('follows').insert({followee:id}));await profile(id)},'go'),btn('Message',()=>dm(p)),btn('Block',async()=>{await run(db.from('blocks').insert({blocked:id}));await feed()}))}
 if(id===me.id)head.append(btn('Download my data',download),btn('Delete account',async()=>{if(!confirm('Permanently delete your account and everything you posted?'))return;await run(db.rpc('delete_me'));await db.auth.signOut({scope:'local'})}));
 show(head,...list.map(x=>post(x,()=>profile(id))));
}
async function download(){
 const all={};
 for(const [t,col] of [['profiles','id'],['posts','author'],['likes','user_id'],['follows','follower'],['blocks','blocker']])all[t]=await run(db.from(t).select().eq(col,me.id));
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
 show(form([field('search by handle')],'Search',async f=>{const l=await run(db.from('profiles').select().ilike('handle',f.elements[0].value.replace(/[%_]/g,'\\$&')+'%').limit(20));results.replaceChildren(...(l.length?l.map(p=>el('article',{},btn(who(p),()=>profile(p.id)))):[el('section',{textContent:'No one found.'})]))}),results);
}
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
 nav.replaceChildren(btn('Home',go(feed)),btn('People',go(people)),btn('Profile',go(()=>profile(me.id))),btn('Log out',()=>db.auth.signOut()));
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

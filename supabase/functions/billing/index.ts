import Stripe from 'npm:stripe@17';
import {createClient} from 'npm:@supabase/supabase-js@2.45.4';
const env=(k:string)=>Deno.env.get(k)!;
const cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, content-type'};
const PLANS=['basic_month','basic_year','premium_month','premium_year'];
Deno.serve(async req=>{
 if(req.method==='OPTIONS')return new Response('ok',{headers:cors});
 const stripe=new Stripe(env('STRIPE_SECRET_KEY'));
 const db=createClient(env('SUPABASE_URL'),env('SUPABASE_SERVICE_ROLE_KEY'));
 const sig=req.headers.get('stripe-signature');
 if(sig){
  let event;
  try{event=await stripe.webhooks.constructEventAsync(await req.text(),sig,env('STRIPE_WEBHOOK_SECRET'))}catch{return new Response('Bad signature',{status:400})}
  if(event.type.startsWith('customer.subscription.')){
   const customer=(event.data.object as any).customer;
   const subs=await stripe.subscriptions.list({customer,status:'all'});
   const keys=subs.data.filter(s=>['active','trialing'].includes(s.status)).map(s=>s.items.data[0].price.lookup_key||'');
   const tier=['premiumplus','premium','basic'].find(t=>keys.some(k=>k.startsWith('nathchat_'+t+'_')))??null;
   const {data,error}=await db.from('billing').select('user_id').eq('customer_id',customer).maybeSingle();
   if(error)return new Response('Retry',{status:500});
   if(data){const r=await db.from('profiles').update({tier,verified:tier==='premium'||tier==='premiumplus'}).eq('id',data.user_id);if(r.error)return new Response('Retry',{status:500})}
  }
  return new Response('ok');
 }
 const {data:{user}}=await db.auth.getUser(req.headers.get('authorization')?.slice(7)||'none');
 if(!user)return new Response('Unauthorized',{status:401,headers:cors});
 let {data:row,error}=await db.from('billing').select().eq('user_id',user.id).maybeSingle();
 if(error)throw error;
 if(!row){
  const c=await stripe.customers.create({email:user.email},{idempotencyKey:'cust-'+user.id});
  row={user_id:user.id,customer_id:c.id};
  const r=await db.from('billing').upsert(row);if(r.error)throw r.error;
 }
 const subs=await stripe.subscriptions.list({customer:row!.customer_id});
 const url=env('SITE_URL');
 if(subs.data.some(s=>!['canceled','incomplete_expired'].includes(s.status))){
  const p=await stripe.billingPortal.sessions.create({customer:row!.customer_id,return_url:url});
  return Response.json({url:p.url},{headers:cors});
 }
 const plan=new URL(req.url).searchParams.get('plan')||'';
 if(!PLANS.includes(plan))return new Response('Unknown plan',{status:400,headers:cors});
 const price=(await stripe.prices.list({lookup_keys:['nathchat_'+plan]})).data[0];
 const s=await stripe.checkout.sessions.create({mode:'subscription',customer:row!.customer_id,line_items:[{price:price.id,quantity:1}],success_url:url,cancel_url:url});
 return Response.json({url:s.url},{headers:cors});
});

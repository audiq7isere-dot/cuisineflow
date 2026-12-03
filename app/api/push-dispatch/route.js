import {createClient} from '@supabase/supabase-js';
import {ImapFlow} from 'imapflow';
import webpush from 'web-push';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=60;
export async function POST(req){
 const secret=req.headers.get('x-cf-push-secret');
 if(!secret||!/^[0-9a-f-]{36}$/i.test(secret))return new Response(null,{status:403});
 const sb=createClient('https://ssukleiuwjqmfruagmwk.supabase.co','sb_publishable_pZrsR-vEyCNYXZdk-qSVbQ_EDD0KwyJ',{auth:{persistSession:false,autoRefreshToken:false}});
 const {data:s,error}=await sb.rpc('cf_push_snapshot',{p_secret:secret});
 if(error||!s)return new Response(null,{status:403});
 try{
 const subject=(process.env.VAPID_SUBJECT||'').trim(),pub=(process.env.VAPID_PUBLIC_KEY||'').trim(),priv=(process.env.VAPID_PRIVATE_KEY||'').trim();
 if(!/^mailto:[^\s@]+@[^\s@]+$/.test(subject)&&!subject.startsWith('https://'))return Response.json({error:'invalid VAPID_SUBJECT'},{status:500});
 if(!/^[A-Za-z0-9_-]{87}$/.test(pub))return Response.json({error:'invalid VAPID_PUBLIC_KEY',length:pub.length},{status:500});
 if(!/^[A-Za-z0-9_-]{43}$/.test(priv))return Response.json({error:'invalid VAPID_PRIVATE_KEY',length:priv.length},{status:500});
 try{webpush.setVapidDetails(subject,pub,priv)}catch{return Response.json({error:'VAPID validation failed'},{status:500})}
 const commercial=await sb.rpc('cf_commercial_snapshot',{p_secret:secret});if(commercial.error||!commercial.data)return Response.json({error:'commercial snapshot'},{status:502});
 const prefs=commercial.data.preferences||{},events=commercial.data.events||[];
 let cursor=s.cursor,mail=false,mailOk=false;
 const imap=new ImapFlow({host:process.env.IMAP_HOST,port:Number(process.env.IMAP_PORT||993),secure:true,auth:{user:process.env.IMAP_USER,pass:process.env.IMAP_PASSWORD},logger:false,connectionTimeout:8000,greetingTimeout:8000,socketTimeout:10000});
 try{await imap.connect();const lock=await imap.getMailboxLock('INBOX',{readOnly:true});try{const next=String(imap.mailbox.uidValidity)+':'+String(imap.mailbox.uidNext);const [v,n]=(cursor||'').split(':');mail=!!cursor&&v===String(imap.mailbox.uidValidity)&&Number(imap.mailbox.uidNext)>Number(n);cursor=next;mailOk=true}finally{lock.release()}}catch{console.warn('Push IMAP unavailable')}finally{imap.close()}
 const leaves=s.leaves||[],seen=new Set(s.seen||[]);const leave=s.initialized&&leaves.some(id=>!seen.has(id));
 const messages=[];if(mail&&prefs.mail!==false)messages.push('Nouvel e-mail reçu.');if(leave&&prefs.leave!==false)messages.push('Nouvelle demande de congés.');for(const e of events)if(prefs[e.category]!==false)messages.push(e.body);
 let sent=0,failed=0;
 if(messages.length){for(const device of (s.devices||[]).slice(0,20)){try{const u=new URL(device.endpoint);if(u.protocol!=='https:'||u.port||u.username||u.password||!['fcm.googleapis.com','updates.push.services.mozilla.com','web.push.apple.com'].includes(u.hostname))continue;await webpush.sendNotification(device,JSON.stringify({title:'CuisineFlow',body:messages.join(' ').slice(0,500)}),{TTL:300,timeout:5000});sent++}catch(e){if(![404,410].includes(e.statusCode))failed++}}}
 if(failed)return Response.json({sent,failed},{status:502});
 if(events.length){const ack=await sb.rpc('cf_commercial_ack',{p_secret:secret,p_ids:events.map(e=>e.id)});if(ack.error||!ack.data)return Response.json({error:'commercial ack'},{status:502});}
 const checkpoint=await sb.rpc('cf_push_checkpoint',{p_secret:secret,p_cursor:cursor,p_seen:leaves});if(checkpoint.error||!checkpoint.data)return Response.json({error:'checkpoint'},{status:502});
 return Response.json({sent,mailOk,initialized:true});
 }catch{ return Response.json({error:'Push configuration or dispatch failed'},{status:500})}
}

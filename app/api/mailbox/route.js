import {ImapFlow} from 'imapflow';
import {simpleParser} from 'mailparser';
import {mailboxAccess} from '../mail-access';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(request){
 const account=await mailboxAccess(request);if(!account)return Response.json({error:'Accès messagerie refusé'},{status:403});
 if(!account.imapPassword||!account.imapUser)return Response.json({error:'Boîte personnelle à configurer par la direction.'},{status:503});
 const client=new ImapFlow({host:process.env.IMAP_HOST,port:Number(process.env.IMAP_PORT||993),secure:true,auth:{user:account.imapUser,pass:account.imapPassword},logger:false,connectionTimeout:8000,greetingTimeout:8000,socketTimeout:15000});
 try{
 await client.connect();
 const lock=await client.getMailboxLock('INBOX',{readOnly:!new URL(request.url).searchParams.has('uid')||new URL(request.url).searchParams.has('part')});
 try{
 const uid=new URL(request.url).searchParams.get('uid');
 if(uid&&/^\d+$/.test(uid)){
 if(new URL(request.url).searchParams.get('validity')!==String(client.mailbox.uidValidity))return Response.json({error:'Synchronisez la boîte.'},{status:409});
 const meta=await client.fetchOne(uid,{size:true},{uid:true});
 if(!meta)return Response.json({error:'Message introuvable. Synchronisez la boîte.'},{status:404});
 if(meta.size>20*1024*1024){
 const query=new URL(request.url).searchParams;
 const info=await client.fetchOne(uid,{bodyStructure:true},{uid:true});
 const parts=[];function walk(n){if(!n)return;if(n.childNodes?.length){n.childNodes.forEach(walk);return}if(n.part)parts.push(n)}walk(info?.bodyStructure);
 const attachments=parts.filter(n=>n.disposition==='attachment'||n.dispositionParameters?.filename||n.parameters?.name).map(n=>({index:'mime-'+n.part,filename:n.dispositionParameters?.filename||n.parameters?.name||'document',size:n.size||0,type:n.type}));
 const part=query.get('part');
 if(part!==null){const a=attachments.find(x=>x.index===part);if(!a)return Response.json({error:'Pièce jointe introuvable'},{status:404});if(a.size>50*1024*1024)return Response.json({error:'Pièce jointe supérieure à 50 Mo : utilisez le webmail.'},{status:413});const d=await client.download(uid,part.slice(5),{uid:true,maxBytes:50*1024*1024});if(!d?.content)return Response.json({error:'Pièce jointe indisponible'},{status:404});const chunks=[];for await(const chunk of d.content)chunks.push(chunk);return new Response(Buffer.concat(chunks),{headers:{'Content-Type':'application/octet-stream','Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(a.filename),'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}})}
 const body=parts.find(n=>n.type==='text/plain'&&n.disposition!=='attachment')||parts.find(n=>n.type==='text/html'&&n.disposition!=='attachment');
 let text='',html='';if(body&&body.size<=1024*1024){const d=await client.download(uid,body.part,{uid:true,maxBytes:1024*1024});const chunks=[];for await(const chunk of d.content)chunks.push(chunk);const value=Buffer.concat(chunks).toString('utf8');if(body.type==='text/html')html=value;else text=value}
 const marked=await client.messageFlagsAdd(uid,['\\Seen'],{uid:true});
 return Response.json({read_at:marked?'read':null,text_body:text||(!html?'Message volumineux : texte indisponible. Consultez les pièces jointes.':''),html_body:html,attachments},{headers:{'Cache-Control':'no-store'}});
 }
 const m=await client.fetchOne(uid,{source:true,size:true},{uid:true});
 if(!m?.source)return Response.json({error:'Message introuvable'},{status:404});
 const parsed=await simpleParser(m.source);
 const part=new URL(request.url).searchParams.get('part');
 if(part!==null){const a=/^\d+$/.test(part)?parsed.attachments[Number(part)]:null;if(!a)return Response.json({error:'Pièce jointe introuvable'},{status:404});return new Response(a.content,{headers:{'Content-Type':'application/octet-stream','Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(a.filename||'document'),'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}})}
 
 const marked=await client.messageFlagsAdd(uid,['\\Seen'],{uid:true});
 return Response.json({read_at:marked?'read':null,text_body:parsed.text||'',html_body:parsed.html||'',attachments:parsed.attachments.map((a,index)=>({index,filename:a.filename||'document',size:a.size,cid:a.cid,type:a.contentType}))},{headers:{'Cache-Control':'no-store'}});
 }
 const messages=[];
 const count=client.mailbox.exists;
 const q=(new URL(request.url).searchParams.get('q')||'').trim().slice(0,200);
 const hits=q?await client.search({or:[{from:q},{to:q},{subject:q},{body:q}]},{uid:true}):null;
 const range=q?(hits||[]).slice(-200):Math.max(1,count-19)+':'+count;
 if(count&&(!q||range.length))for await(const m of client.fetch(range,{uid:true,envelope:true,flags:true,bodyStructure:true},{uid:!!q})){
 messages.push({id:'imap-'+m.uid,uid:m.uid,uidValidity:String(client.mailbox.uidValidity),from_address:m.envelope?.from?.map(a=>a.address).join(', '),subject:m.envelope?.subject,received_at:m.envelope?.date,read_at:m.flags?.has('\\Seen')?'read':null});
 }
 return Response.json({messages:messages.reverse(),truncated:!!q&&(hits||[]).length>200},{headers:{'Cache-Control':'no-store'}});
 }finally{lock.release()}
 }catch(e){const code=String(e.code||'UNKNOWN');const reason=e.authenticationFailed?'AUTH':(['ENOTFOUND','EAI_AGAIN','ECONNREFUSED','ETIMEDOUT','ECONNRESET','ETIMEOUT','CERT_HAS_EXPIRED','ERR_TLS_CERT_ALTNAME_INVALID','SELF_SIGNED_CERT_IN_CHAIN'].includes(code)?code:'UNKNOWN');console.warn('IMAP diagnostic',reason);return Response.json({error:'Connexion IMAP impossible. Diagnostic : '+reason},{status:502})}
 finally{client.close()}
}

export async function DELETE(request){
 const account=await mailboxAccess(request);if(!account)return Response.json({error:'Accès messagerie refusé'},{status:403});
 const body=await request.json().catch(()=>null);
 if(!body||!Number.isSafeInteger(body.uid)||body.uid<1||!/^\d+$/.test(String(body.uidValidity)))return Response.json({error:'Message invalide. Synchronisez la boîte.'},{status:400});
 if(!account.imapPassword||!account.imapUser)return Response.json({error:'Boîte personnelle à configurer par la direction.'},{status:503});
 const client=new ImapFlow({host:process.env.IMAP_HOST,port:Number(process.env.IMAP_PORT||993),secure:true,auth:{user:account.imapUser,pass:account.imapPassword},logger:false,connectionTimeout:8000,greetingTimeout:8000,socketTimeout:15000});
 try{
 await client.connect();
 const folders=await client.list();
 const trash=folders.find(f=>f.specialUse==='\\Trash'&&!f.flags?.has('\\Noselect'));
 if(!trash||trash.path.toUpperCase()==='INBOX')return Response.json({error:'Corbeille IMAP introuvable. Aucun message supprimé.'},{status:409});
 const lock=await client.getMailboxLock('INBOX');
 try{
 if(String(client.mailbox.uidValidity)!==String(body.uidValidity))return Response.json({error:'Boîte modifiée. Synchronisez avant de réessayer.'},{status:409});
 const message=await client.fetchOne(String(body.uid),{uid:true},{uid:true});
 if(!message)return Response.json({error:'Message introuvable. Synchronisez la boîte.'},{status:404});
 const moved=await client.messageMove(String(body.uid),trash.path,{uid:true});
 if(!moved)return Response.json({error:'Déplacement non confirmé.'},{status:502});
 return Response.json({ok:true});
 }finally{lock.release()}
 }catch{return Response.json({error:'Déplacement vers la corbeille non confirmé. Synchronisez avant de réessayer.'},{status:502})}
 finally{client.close()}
}

export async function PATCH(request){
 const account=await mailboxAccess(request);if(!account)return Response.json({error:'Accès messagerie refusé'},{status:403});
 const body=await request.json().catch(()=>null);
 if(!body||!Number.isSafeInteger(body.uid)||body.uid<1||!/^\d+$/.test(String(body.uidValidity))||typeof body.read!=='boolean')return Response.json({error:'Message invalide'},{status:400});
 if(!account.imapPassword||!account.imapUser)return Response.json({error:'Boîte non configurée'},{status:503});
 const client=new ImapFlow({host:process.env.IMAP_HOST,port:Number(process.env.IMAP_PORT||993),secure:true,auth:{user:account.imapUser,pass:account.imapPassword},logger:false,connectionTimeout:8000,greetingTimeout:8000,socketTimeout:15000});
 try{await client.connect();const lock=await client.getMailboxLock('INBOX');try{
 if(String(client.mailbox.uidValidity)!==String(body.uidValidity))return Response.json({error:'Synchronisez la boîte.'},{status:409});
 const uid=String(body.uid);if(!await client.fetchOne(uid,{uid:true},{uid:true}))return Response.json({error:'Message introuvable'},{status:404});
 const ok=body.read?await client.messageFlagsAdd(uid,['\\Seen'],{uid:true}):await client.messageFlagsRemove(uid,['\\Seen'],{uid:true});
 if(!ok)return Response.json({error:'Modification non confirmée'},{status:502});
 const check=await client.fetchOne(uid,{flags:true},{uid:true});if(!check||check.flags.has('\\Seen')!==body.read)return Response.json({error:'Statut non confirmé'},{status:502});
 return Response.json({ok:true,read_at:body.read?'read':null});
 }finally{lock.release()}}catch{return Response.json({error:'Modification IMAP impossible'},{status:502})}finally{client.close()}
}

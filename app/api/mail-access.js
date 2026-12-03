import {createClient} from '@supabase/supabase-js';
export async function mailboxAccess(request){
 const token=request.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
 if(!token)return null;
 const sb=createClient('https://ssukleiuwjqmfruagmwk.supabase.co','sb_publishable_pZrsR-vEyCNYXZdk-qSVbQ_EDD0KwyJ',{auth:{persistSession:false,autoRefreshToken:false}});
 const {data:{user},error}=await sb.auth.getUser(token);
 if(error||!user||!user.email_confirmed_at)return null;
 const email=user.email?.toLowerCase();
 const prefix=email==='elisa@cuisinepourtouschambery.fr'?'ELISA_':email==='contact@cuisinepourtouschambery.fr'?'':null;
 if(prefix===null)return null;
 return {email,imapUser:prefix?email:process.env.IMAP_USER,imapPassword:process.env[prefix+'IMAP_PASSWORD'],smtpUser:prefix?email:(process.env.SMTP_USER||email),smtpPassword:process.env[prefix+'SMTP_PASSWORD']};
}

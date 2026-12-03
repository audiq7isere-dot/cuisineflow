'use client';
import {useEffect,useState} from 'react';
const categories={mail:'Nouveaux e-mails',leave:'Demandes de congés',appointment:'Nouveaux rendez-vous clients',prospect:'Nouveaux prospects Internet',quote:'Devis acceptés',followup:'Relances commerciales en retard · 9 h',sav:'Nouveaux dossiers SAV',payment:'Règlements en retard · 9 h',tomorrow:'Livraisons et poses du lendemain · 18 h'};
function Preferences({sb,userId}){const [prefs,setPrefs]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('');useEffect(()=>{let active=true;sb.from('push_preferences').select('enabled').eq('user_id',userId).maybeSingle().then(({data,error})=>{if(active){if(error)setError(error.message);else setPrefs(data?.enabled||{})}});return()=>{active=false}},[sb,userId]);async function change(k){setBusy(true);setError('');const next={...prefs,[k]:prefs[k]===false};const {error}=await sb.from('push_preferences').upsert({user_id:userId,enabled:next},{onConflict:'user_id'});if(error)setError(error.message);else setPrefs(next);setBusy(false)}return <details style={{marginTop:12}}><summary style={{cursor:'pointer',fontWeight:700}}>Paramètres des notifications</summary>{prefs&&Object.entries(categories).map(([k,label])=><label key={k} style={{display:'flex',alignItems:'center',gap:8,padding:'8px 0'}}><input type="checkbox" style={{width:18,height:18}} checked={prefs[k]!==false} disabled={busy} onChange={()=>change(k)}/><span>{label}</span></label>)}{error&&<p role="alert">{error}</p>}</details>}
export default function PushToggle({sb,userId}){
 const [enabled,setEnabled]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const supported=()=>typeof window!=='undefined'&&'serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window;
 useEffect(()=>{let active=true;if(supported())navigator.serviceWorker.getRegistration('/').then(async r=>{const s=await r?.pushManager.getSubscription();if(!s)return;const {data}=await sb.from('web_push_subscriptions').select('id').eq('user_id',userId).eq('endpoint',s.endpoint).maybeSingle();if(active)setEnabled(!!data)}).catch(()=>{});return()=>{active=false}},[sb,userId]);
 async function toggle(){setBusy(true);setMessage('');try{
 if(!supported())throw new Error('Notifications non compatibles avec ce navigateur.');
 if(!enabled&&await Notification.requestPermission()!=='granted')throw new Error('Autorisez les notifications dans les paramètres du navigateur.');
 const reg=await navigator.serviceWorker.register('/notification-sw.js');await navigator.serviceWorker.ready;
 let sub=await reg.pushManager.getSubscription();
 if(enabled){if(sub){const {error}=await sb.from('web_push_subscriptions').delete().eq('user_id',userId).eq('endpoint',sub.endpoint);if(error)throw error;await sub.unsubscribe()}setEnabled(false);setMessage('Notifications désactivées sur cet appareil.');return}
 const res=await fetch('/api/push-key',{cache:'no-store'});const {key}=await res.json();if(!res.ok||!key)throw new Error('Clé publique indisponible.');
 const bytes=Uint8Array.from(atob(key.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(key.length/4)*4,'=')),c=>c.charCodeAt(0));
 if(bytes.length!==65||bytes[0]!==4)throw new Error('Clé publique VAPID invalide.');
 if(sub){const existing=new Uint8Array(sub.options.applicationServerKey||[]);if(existing.length!==bytes.length||existing.some((v,i)=>v!==bytes[i])){await sub.unsubscribe();sub=null}}
 if(!sub)sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:bytes});
 const j=sub.toJSON();const {error}=await sb.from('web_push_subscriptions').upsert({user_id:userId,endpoint:j.endpoint,p256dh:j.keys.p256dh,auth_key:j.keys.auth},{onConflict:'user_id,endpoint'});if(error)throw error;
 setEnabled(true);setMessage('Appareil enregistré. Envoi automatique à configurer.');
 }catch(e){setMessage(e.message||'Activation impossible.')}finally{setBusy(false)}}
 return <div style={{padding:'10px 0',borderBottom:'1px solid #ddd'}}><button type="button" disabled={busy} onClick={toggle} style={{width:'100%'}}>{busy?'Patientez…':enabled?'Désactiver les notifications sur cet appareil':'Activer les notifications sur cet appareil'}</button>{message&&<p role="status" style={{fontSize:13,overflowWrap:'anywhere'}}>{message}</p>}<Preferences sb={sb} userId={userId}/></div>
}

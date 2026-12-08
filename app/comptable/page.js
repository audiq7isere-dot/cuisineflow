'use client';
import {useEffect,useState} from 'react';
import {createClient} from '@supabase/supabase-js';
import Accounting from '../accounting';

const sb=createClient('https://ssukleiuwjqmfruagmwk.supabase.co','sb_publishable_pZrsR-vEyCNYXZdk-qSVbQ_EDD0KwyJ');

export default function Page(){
  const [session,setSession]=useState(null), [email,setEmail]=useState(''), [password,setPassword]=useState('');
  const [msg,setMsg]=useState(''), [companies,setCompanies]=useState(null), [companyId,setCompanyId]=useState('');
  useEffect(()=>{
    const {data}=sb.auth.onAuthStateChange((_,next)=>setSession(next));
    return ()=>data.subscription.unsubscribe();
  },[]);
  const userId=session?.user.id;
  useEffect(()=>{
    let active=true;
    setCompanies(null);
    setCompanyId('');
    if(userId)sb.rpc('cf_accounting_organizations').then(({data,error})=>{
      if(!active)return;
      setMsg(error?.message||'');
      setCompanies(data||[]);
      setCompanyId(data?.[0]?.id||'');
    });
    return ()=>{active=false};
  },[userId]);
  const company=companies?.find(row=>row.id===companyId);
  async function signIn(event){
    event.preventDefault();
    setMsg('');
    const {error}=await sb.auth.signInWithPassword({email,password});
    if(error)setMsg(error.message);
    else setPassword('');
  }
  return <main style={{maxWidth:1200,margin:'auto',padding:24}}>
    <h1>CuisineFlow — Espace comptable</h1>
    <p role="status">{msg}</p>
    {session ? <>
      <button onClick={()=>sb.auth.signOut({scope:'local'})}>Déconnexion</button>
      {companies?.length>1 && <label>Société<select value={companyId} onChange={event=>setCompanyId(event.target.value)}>
        {companies.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}
      </select></label>}
      {company ? <Accounting key={company.id+userId} sb={sb} session={session} org={company.id} owner={company.owner}/>
        : <p>{companies ? 'Aucune société autorisée.' : 'Chargement des sociétés…'}</p>}
    </> : <form className="panel" onSubmit={signIn}>
      <label>Email<input type="email" required autoComplete="username" value={email} onChange={event=>setEmail(event.target.value)}/></label>
      <label>Mot de passe<input type="password" required autoComplete="current-password" value={password} onChange={event=>setPassword(event.target.value)}/></label>
      <button>Connexion</button>
    </form>}
  </main>;
}

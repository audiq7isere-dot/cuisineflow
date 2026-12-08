'use client';
import {useEffect,useMemo,useState} from 'react';
import {createClient} from '@supabase/supabase-js';
const sb=createClient('https://ssukleiuwjqmfruagmwk.supabase.co','sb_publishable_pZrsR-vEyCNYXZdk-qSVbQ_EDD0KwyJ');
const marker='\n[CF_ITEMS]';
const num=v=>Number(String(v??0).replace(',','.'))||0;
const supplementary=item=>item.manual===true&&item.source!=='3cad_extra';
const round=v=>Math.round(v*100)/100;
const newItemsSubtotal=items=>items.filter(item=>item.source==='3cad_extra')
  .reduce((sum,item)=>sum+num(item.qty)*num(item.price_ht),0);
const money=v=>new Intl.NumberFormat('fr-FR',{style:'currency',currency:'EUR'}).format(v||0);
function splitNotes(v=''){const i=v.indexOf(marker);if(i<0)return{notes:v,items:[]};try{return{notes:v.slice(0,i),items:JSON.parse(v.slice(i+marker.length))}}catch{return{notes:v,items:[]}}}
export default function QuoteEdit(){const [replacement,setReplacement]=useState(null), [reading,setReading]=useState(false), [recovering,setRecovering]=useState(false);const[quote,setQuote]=useState(null),[items,setItems]=useState([]),[msg,setMsg]=useState('Chargement…'),[saving,setSaving]=useState(false),[manualChanged,setManualChanged]=useState(false),[baselineMode,setBaselineMode]=useState(false),[base,setBase]=useState(null),[number,setNumber]=useState('');
useEffect(()=>{let cancelled=false;(async()=>{try{const currentNumber=new URLSearchParams(window.location.search).get('number')||'';if(cancelled)return;setNumber(currentNumber);if(!currentNumber){setMsg('Numéro de devis manquant. Revenez à la liste des devis et ouvrez le devis à modifier.');return}const{data,error}=await sb.from('quotes').select('*').eq('quote_number',currentNumber).maybeSingle();if(cancelled)return;if(error){setMsg('Impossible de charger le devis : '+error.message);return}if(!data){setMsg('Devis '+currentNumber+' introuvable.');return}const p=splitNotes(data.notes||'');setQuote({...data,notes:p.notes});setItems(p.items.map(x=>({...x,manual:x.manual===true})));const prior=p.items.filter(data.source_pdf_path?supplementary:x=>x.manual===true).reduce((a,x)=>{const h=num(x.qty)*num(x.price_ht);return {ht:a.ht+h,tva:a.tva+h*num(x.vat)/100}}, {ht:0,tva:0});prior.ht=round(prior.ht);prior.tva=round(prior.tva);const net=num(data.total_cents)/100-num(data.tax_cents)/100-prior.ht;const d=num(data.discount_cents)/100;const rate=num(data.discount_percent)/100;const discount=d|| (rate>0&&rate<1?round(Math.max(0,net)*rate/(1-rate)):0);setBase({ht:net+discount,discount,tva:num(data.tax_cents)/100-prior.tva,ttc:num(data.total_cents)/100-prior.ht-prior.tva});setBaselineMode(!!data.source_pdf_path||!p.items.some(x=>x.manual!==true));setMsg('');if(!p.items.length&&data.source_pdf_path){setRecovering(true);try{const s=await sb.storage.from('quote-documents').createSignedUrl(data.source_pdf_path,300);if(cancelled)return;if(s.data?.signedUrl){const b=await fetch(s.data.signedUrl).then(r=>r.blob()),fd=new FormData();fd.append('file',b,'devis.pdf');const r=await fetch('/api/parse-3cad',{method:'POST',body:fd}),j=await r.json();if(!cancelled&&r.ok&&j.items?.length){setItems(j.items.map(x=>({...x,manual:x.source==='3cad_extra'})));}}}catch(e){console.error('3CAD reload',e)}finally{if(!cancelled)setRecovering(false)}}}catch(e){if(!cancelled)setMsg('Erreur de chargement du devis : '+(e?.message||String(e)))}})();return()=>{cancelled=true}},[]);
const totals=useMemo(()=>{let ht=0,discount=0,tva=0;const rate=1-num(quote?.discount_percent)/100;items.forEach(x=>{const l=num(x.qty)*num(x.price_ht),r=x.manual?1:rate;ht+=l;discount+=l*(1-r);tva+=l*r*num(x.vat)/100});return{ht,discount,tva,ttc:ht-discount+tva}},[items,quote?.discount_percent]);
const has3cad=!!(replacement||quote?.source_pdf_path);
const canReplace=quote && ['draft','sent'].includes(quote.status) && !quote.signed_order_path;
const importedTtc=num(quote?.total_cents)/100;
const storedHt=num(quote?.subtotal_cents)/100;
const storedDiscount=num(quote?.discount_cents)/100;
const storedVat=num(quote?.tax_cents)/100;
const addedTotals=useMemo(()=>{let ht=0,tva=0;items.filter(has3cad?supplementary:x=>x.manual).forEach(x=>{const l=num(x.qty)*num(x.price_ht);ht+=l;tva+=l*num(x.vat)/100});return{ht:round(ht),tva:round(tva),ttc:round(ht)+round(tva)}},[items,has3cad]);
const displayedTtc=baselineMode?(base?.ttc??importedTtc)+addedTotals.ttc:(manualChanged?totals.ttc:importedTtc);
const summaryHt=baselineMode?(base?.ht??storedHt)+addedTotals.ht:manualChanged?totals.ht:storedHt;
const summaryDiscount=baselineMode?(base?.discount??storedDiscount):manualChanged?totals.discount:storedDiscount;
const summaryVat=baselineMode?(base?.tva??storedVat)+addedTotals.tva:manualChanged?totals.tva:storedVat;
function q(k,v){setQuote(x=>({...x,[k]:v}));if(k==='discount_percent')setManualChanged(true)}
function line(i,k,v){setItems(a=>a.map((x,j)=>j===i?{...x,[k]:v}:x));setManualChanged(true)}
function add(){setItems(a=>[...a,{designation:'',qty:1,price_ht:0,vat:20,manual:true}]);setManualChanged(true)}
function remove(i){setItems(a=>a.filter((_,j)=>j!==i));setManualChanged(true)}
async function replace3cad(file){
  if(!file||!canReplace||reading||recovering||saving)return;
  if(!/\.pdf$/i.test(file.name)||file.size>4*1024*1024){
    setMsg('Choisissez un PDF 3CAD de 4 Mo maximum.');
    return;
  }
  setReading(true);
  setMsg('Analyse du nouveau PDF 3CAD…');
  try{
    const form=new FormData();
    form.append('file',file);
    const response=await fetch('/api/parse-3cad',{method:'POST',body:form});
    const parsed=await response.json();
    if(!response.ok)throw Error(parsed.error||'Lecture du PDF impossible.');
    if(!parsed.items?.some(item=>item.source!=='3cad_extra')){
      throw Error('Aucun article 3CAD détecté. Vérifiez le PDF exporté par 3CAD.');
    }
    const rawTotal=Number(parsed.total);
    if(!Number.isFinite(rawTotal)||rawTotal<=0)throw Error('Le total TTC imprimé est introuvable. Vérifiez le PDF exporté par 3CAD.');
    const vat=num(parsed.vat_rate);
    const net=round(rawTotal/(1+vat/100));
    const rate=num(parsed.discount)/100;
    const extras=newItemsSubtotal(parsed.items);
    const discount=rate>0&&rate<1?round(Math.max(0,net-extras)*rate/(1-rate)):0;
    setBase({ttc:rawTotal,ht:net+discount,tva:round(rawTotal-net),discount});
    const newItems=parsed.items.map(item=>({...item,manual:item.source==='3cad_extra'}));
    setItems([...newItems,...items.filter(supplementary)]);
    setReplacement({file});
    setQuote(old=>({...old,discount_percent:num(parsed.discount)}));
    setBaselineMode(true);
    setManualChanged(true);

    setMsg('Nouveau PDF chargé. Le total TTC imprimé est repris. Enregistrez le devis pour appliquer la nouvelle version.');
  }catch(error){setMsg(error.message||'Lecture du PDF impossible.')}
  finally{setReading(false)}
}

async function save(){
  if(saving||reading||recovering)return;
  setSaving(true);
  const notes=(quote.notes||'')+(items.length?marker+JSON.stringify(items):'');
  const patch={
    client_first_name:quote.client_first_name||null,client_name:quote.client_name,client_email:quote.client_email||null,
    client_phone:quote.client_phone||null,client_address:quote.client_address||null,
    client_postal_code:quote.client_postal_code||null,client_city:quote.client_city||null,
    issue_date:quote.issue_date,valid_until:quote.valid_until||null,decision_date:quote.decision_date||null,
    discount_percent:num(quote.discount_percent),subtotal_cents:Math.round(summaryHt*100),
    discount_cents:Math.round(summaryDiscount*100),tax_cents:Math.round(summaryVat*100),
    total_cents:Math.round(displayedTtc*100),notes
  };
  let newPath;
  let rejected=false;
  try{
    if(replacement){
      const path=quote.organization_id+'/'+crypto.randomUUID()+'-3cad.pdf';
      const upload=await sb.storage.from('quote-documents').upload(path,replacement.file,{contentType:'application/pdf',upsert:false});
      if(upload.error)throw upload.error;
      newPath=path;
      patch.source_pdf_path=path;
    }
    let update=sb.from('quotes').update(patch).eq('id',quote.id);
    if(replacement){
      update=update.eq('status',quote.status).is('signed_order_path',null).eq('total_cents',quote.total_cents);
      update=quote.source_pdf_path==null?update.is('source_pdf_path',null):update.eq('source_pdf_path',quote.source_pdf_path);
    }
    const {data,error}=await update.select('id').maybeSingle();
    if(error||!data){
      rejected=!error||!!error.code;
      throw error||Error('Le devis a changé ou vous ne pouvez plus le modifier. Rouvrez-le depuis la liste.');
    }
    window.location.assign('/?tab=devis&saved=1');
  }catch(error){
    if(newPath&&rejected)await sb.storage.from('quote-documents').remove([newPath]).catch(()=>{});
    setMsg('Erreur : '+(error.message||String(error)));
    setSaving(false);
  }
}
async function original(){if(!quote.source_pdf_path)return;const{data}=await sb.storage.from('quote-documents').createSignedUrl(quote.source_pdf_path,3600);if(data?.signedUrl)window.open(data.signedUrl,'_blank')}
if(!quote)return <main style={{padding:40,fontFamily:'Arial'}}>{msg}</main>;
return <main className="qe"><style>{`body{margin:0;background:#f4f7fb;color:#102542;font-family:Arial,sans-serif}.qe{max-width:1450px;margin:auto;padding:32px}.top{display:flex;justify-content:space-between;gap:20px;align-items:center;margin-bottom:22px}.actions{display:flex;gap:10px;flex-wrap:wrap}.btn{border:1px solid #17304f;background:white;border-radius:12px;padding:12px 16px;font-weight:700;cursor:pointer;color:#102542}.addbtn{background:#102b4c;color:#fff;border-color:#102b4c;min-width:120px;font-size:16px}.primary{background:#079b67;color:white;border-color:#079b67}.qeGrid{display:grid;grid-template-columns:minmax(0,1fr) 360px;gap:24px}.card{background:white;border:1px solid #dbe3ec;border-radius:18px;padding:24px;box-shadow:0 2px 5px #0001;margin-bottom:22px}.fields{display:grid;grid-template-columns:1fr 1fr;gap:16px}.field{display:flex;flex-direction:column;gap:7px;font-weight:700}.fieldTitle{display:block;color:#102542;font-size:14px;font-weight:800;margin:0 0 2px 2px}.field input,.item input,.item select{border:1px solid #d6dee8;border-radius:12px;padding:12px;font-size:16px;background:white}.wide{grid-column:1/-1}.labels,.item{display:grid;grid-template-columns:minmax(300px,1fr) 90px 150px 110px 52px;gap:12px;align-items:center}.labels{font-weight:700;padding:0 12px 4px}.item{padding:12px;border-radius:16px;background:#f7f9fc;margin:10px 0}.item.manual{border:1px solid #b8d9cb;background:#f3fff9}.item button{border:1px solid #efc7c7;background:#fff;color:#b42318;border-radius:10px;height:44px;font-size:18px;cursor:pointer}.sum{background:#112b4d;color:white;position:sticky;top:20px}.sum h2{margin-top:0}.sumrow{display:flex;justify-content:space-between;padding:10px 0}.total{font-size:28px;font-weight:900;color:#ffae22;border-top:1px solid #ffffff33;margin-top:10px;padding-top:18px}.notice{padding:12px;border-radius:10px;background:#e8fff5;margin-bottom:18px}.empty{padding:18px;border:1px dashed #9fb0c5;border-radius:12px;background:#f8fbff}.addbottom{display:flex;justify-content:flex-end;margin-top:18px;padding-top:14px;border-top:1px solid #e2e8f0}@media(max-width:900px){.qeGrid{grid-template-columns:minmax(0,1fr)}.fields{grid-template-columns:1fr}.labels{display:none}.item{grid-template-columns:1fr 70px 110px 90px 45px}.qe{padding:15px}}.qe .qeSummary{min-width:0}.qe .qeGrid>div{min-width:0}.qe input,.qe select{min-width:0;width:100%;box-sizing:border-box}.qe .card{min-width:0;box-sizing:border-box}.qe .sumrow{gap:12px;align-items:center}.qe .sumrow b,.qe .total span:last-child{white-space:nowrap;text-align:right}@media(max-width:900px){.qe{padding:12px;width:100%;box-sizing:border-box}.qe .qeGrid{display:grid;grid-template-columns:minmax(0,1fr);gap:0}.qe .qeSummary{display:block;width:100%;background:transparent}.qe .sum{position:static}.qe .card{padding:16px;margin-bottom:14px}.qe .top{flex-direction:column;align-items:stretch;gap:12px}.qe .actions{display:grid;grid-template-columns:1fr 1fr;gap:8px}.qe .actions .primary{grid-column:1/-1}.qe .btn{font-size:13px;padding:12px 8px;white-space:normal}.qe .item{grid-template-columns:minmax(0,1fr) minmax(0,1.3fr) minmax(0,1fr) 36px;gap:6px;padding:10px}.qe .item input:first-child{grid-column:1/-1}.qe .item input,.qe .item select{padding:10px 6px;font-size:14px}.qe .item button{width:36px;padding:0}.qe .sumrow{font-size:15px}.qe .total{font-size:clamp(19px,5vw,25px)}.qe .addbottom .btn{width:100%}.qe h1{font-size:24px}.qe h2{font-size:20px}}`}</style><div className="top"><div><a href="/?tab=devis">← Retour aux devis</a><h1>Modifier le devis</h1><b>{quote.quote_number}</b></div><div className="actions">{quote.source_pdf_path&&<button className="btn" onClick={original}>PDF 3CAD original</button>}<button className="btn" onClick={()=>window.location.href='/devis-print?number='+encodeURIComponent(number)}>🖨️ Imprimer le devis</button><button className="btn primary" onClick={save} disabled={saving||reading||recovering}>{saving?'Enregistrement…':'Enregistrer'}</button></div></div>{msg&&<div className="notice" role="status">{msg}</div>}<div className="qeGrid"><div><section className="card"><h2>Client</h2><div className="fields"><label className="field">Prénom<input value={quote.client_first_name||''} onChange={e=>q('client_first_name',e.target.value)}/></label><label className="field">Nom *<input value={quote.client_name||''} onChange={e=>q('client_name',e.target.value)}/></label><label className="field">E-mail<input value={quote.client_email||''} onChange={e=>q('client_email',e.target.value)}/></label><label className="field">Téléphone<input value={quote.client_phone||''} onChange={e=>q('client_phone',e.target.value)}/></label><label className="field wide">Adresse<input value={quote.client_address||''} onChange={e=>q('client_address',e.target.value)}/></label><label className="field">Code postal<input value={quote.client_postal_code||''} onChange={e=>q('client_postal_code',e.target.value)}/></label><label className="field">Ville<input value={quote.client_city||''} onChange={e=>q('client_city',e.target.value)}/></label></div></section><section className="card"><div><h2>Prestations et produits</h2>{canReplace&&<section className="notice">
<label className="field">Importer une nouvelle version du devis 3CAD
<input type="file" accept=".pdf,application/pdf" disabled={saving||reading||recovering} onChange={event=>{
  const file=event.target.files?.[0];event.target.value='';replace3cad(file);
}}/></label>
<p>Les articles 3CAD sont remplacés. Les lignes ajoutées manuellement et le client sont conservés.</p>
{replacement&&<p><b>PDF sélectionné</b> {replacement.file.name}</p>}
</section>}<span>Les lignes supplémentaires sont facturées au prix HT saisi, avec leur TVA et sans remise 3CAD.</span></div>{items.length?<><div className="labels" style={{marginTop:22}}><span>Désignation</span><span>Qté</span><span>{has3cad?'Prix HT lu / saisi':'Prix HT'}</span><span>TVA</span><span></span></div>{items.map((x,i)=><div className={'item '+(x.manual?'manual':'')} key={i}><input readOnly={has3cad&&!supplementary(x)} value={x.designation||''} onChange={e=>line(i,'designation',e.target.value)} aria-label="Désignation" placeholder="Désignation"/><input readOnly={has3cad&&!supplementary(x)} aria-label="Quantité" type="number" min="0" step="1" value={x.qty??1} onChange={e=>line(i,'qty',e.target.value)}/><input readOnly={has3cad&&!supplementary(x)} aria-label="Prix HT" type="number" min="0" step="0.01" value={x.price_ht??0} onChange={e=>line(i,'price_ht',e.target.value)}/><select disabled={has3cad&&!supplementary(x)} aria-label="TVA" value={x.vat??20} onChange={e=>line(i,'vat',e.target.value)}><option value="20">20 %</option><option value="10">10 %</option><option value="5.5">5,5 %</option><option value="0">0 %</option></select>{(!has3cad||supplementary(x))&&<button type="button" title="Supprimer" onClick={()=>remove(i)}>×</button>}</div>)}</>:<div className="empty" style={{marginTop:20}}>Aucune ligne détectée dans le PDF.</div>}<div className="addbottom"><button type="button" className="btn addbtn" onClick={add}>＋ Ajouter une ligne</button></div></section></div><div className="qeSummary"><section className="card"><h2>Informations du devis</h2><div className="fields" style={{gridTemplateColumns:'1fr'}}><label className="field"><span className="fieldTitle">Date de création du devis</span><input type="date" value={quote.issue_date||''} onChange={e=>q('issue_date',e.target.value)}/></label><label className="field"><span className="fieldTitle">Date de fin de validité du devis</span><input type="date" value={quote.valid_until||''} onChange={e=>q('valid_until',e.target.value)}/></label><label className="field"><span className="fieldTitle">Date de décision / relance client</span><input type="date" value={quote.decision_date||''} onChange={e=>q('decision_date',e.target.value)}/></label><label className="field"><span className="fieldTitle">Remise 3CAD uniquement (%)</span><input type="number" min="0" max="100" disabled={baselineMode} value={quote.discount_percent??0} onChange={e=>q('discount_percent',e.target.value)}/></label></div></section><section className="card sum"><h2>Récapitulatif</h2><div className="sumrow"><span>Total HT avant remise</span><b>{money(summaryHt)}</b></div>{summaryDiscount>0&&<div className="sumrow"><span>Remise 3CAD</span><b>-{money(summaryDiscount)}</b></div>}<div className="sumrow"><span>HT après remise</span><b>{money(summaryHt-summaryDiscount)}</b></div>{has3cad&&<div className="sumrow"><span>Montant 3CAD TTC</span><b>{money(base?.ttc??importedTtc)}</b></div>}<div className="sumrow"><span>Dont ajouts HT (sans remise)</span><b>{money(addedTotals.ht)}</b></div><div className="sumrow"><span>Dont ajouts TTC</span><b>{money(addedTotals.ttc)}</b></div><div className="sumrow"><span>TVA</span><b>{money(summaryVat)}</b></div><div className="sumrow total"><span>Total TTC</span><span>{money(displayedTtc)}</span></div></section></div></div></main>}

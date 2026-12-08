'use client';
import {useEffect, useState} from 'react';
import {completeBankDate, dateISO, normalize, readBankFile, toCents} from './bank-import.mjs';

const money = cents => (cents / 100).toLocaleString('fr-FR', {style:'currency', currency:'EUR'});
const amountText = cents => Number.isFinite(cents) ? (cents / 100).toFixed(2) : '';
const day = () => new Date().toLocaleDateString('en-CA', {timeZone:'Europe/Paris'});
const key = value => normalize(value).replace(/[^a-z0-9]/g, '');
const sum = (rows, value) => rows.reduce((total,row) => total + (Number(value(row)) || 0), 0);
const validRow = row => dateISO(row.date) && row.date <= day() && row.label.trim()
  && Number.isInteger(row.amount) && row.amount !== 0 && Math.abs(row.amount) <= 1000000000;

async function pages(query) {
  const result = [];
  for (let first = 0; ; first += 500) {
    const {data,error} = await query().range(first,first+499);
    if (error) throw error;
    result.push(...data);
    if (data.length < 500) return result;
  }
}

function csv(name, rows) {
  const content = rows.map(row => row.map(value => {
    const text = typeof value === 'string' ? value.replace(/^[\s\uFEFF]*[=+@-]/,"'$&") : String(value ?? '');
    return '"' + text.replaceAll('"','""') + '"';
  }).join(';')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['\ufeff',content],{type:'text/csv;charset=utf-8'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function BankAccounting({sb, org, owner, purchases, onPayment}) {
  const [operations,setOperations] = useState([]);
  const [sales,setSales] = useState([]);
  const [payments,setPayments] = useState([]);
  const [account,setAccount] = useState('');
  const [preview,setPreview] = useState(null);
  const [importStatus,setImportStatus] = useState('');
  const [importYear,setImportYear] = useState('');
  const [message,setMessage] = useState('');
  const [busy,setBusy] = useState(false);
  const [selected,setSelected] = useState('');
  const [documentId,setDocumentId] = useState('');
  const [paymentId,setPaymentId] = useState('');
  const [amount,setAmount] = useState('');
  const [start,setStart] = useState('');
  const [end,setEnd] = useState('');
  const [accountFilter,setAccountFilter] = useState('');
  const [onlyOpen,setOnlyOpen] = useState(false);
  const [page,setPage] = useState(0);

  async function load() {
    const [bank, invoices, existing] = await Promise.all([
      pages(() => sb.from('cf_bank_operations').select('*, cf_bank_allocations(*)').eq('organization_id',org).order('operation_date',{ascending:false}).order('id')),
      pages(() => sb.rpc('cf_bank_sales',{p_org:org}).order('issue_date',{ascending:false}).order('id')),
      owner ? pages(() => sb.from('payment_transactions').select('id,invoice_id,amount_cents,paid_at,payment_method').eq('organization_id',org).order('paid_at',{ascending:false}).order('id')) : []
    ]);
    setOperations(bank);
    setSales(invoices);
    setPayments(existing);
    return {bank,invoices,existing};
  }

  useEffect(() => {
    load().catch(error => setMessage(error.message));
  }, [sb,org,owner]);

  async function run(action) {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try { await action(); } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }

  async function parse(file) {
    setPreview(null);
    setImportYear('');
    setImportStatus('Analyse de '+file.name+'…');
    try {
      const rows = await readBankFile(file);
      if (!rows.length) throw Error('Aucune opération reconnue dans '+file.name+'. Essayez le relevé CSV ou OFX de la banque.');
      if (rows.length > 2000) throw Error('Importez un relevé de 2 000 lignes maximum.');
      setPreview({name:file.name, rows:rows.map(row => ({...row, input:amountText(row.amount), include:true}))});
      setImportStatus(rows.length+' ligne(s) extraites. Vérifiez-les avant de valider.');
    } catch (error) {
      setImportStatus(error.message);
    }
  }

  function applyImportYear() {
    setPreview(old => ({...old,rows:old.rows.map(row => ({...row,
      date:row.date || (row.rawDate ? completeBankDate(row.rawDate,[importYear]) : '')
    }))}));
  }

  function editRow(index, patch) {
    setPreview(old => ({...old,rows:old.rows.map((row,i) => i===index ? {...row,...patch} : row)}));
  }

  async function importBank() {
    const name = normalize(account).replace(/\s+/g,' ');
    const rows = preview.rows.filter(row => row.include).map(row => ({...row,amount:toCents(row.input)}));
    if (!name || !rows.length || rows.some(row => !validRow(row))) throw Error('Renseignez le compte et corrigez ou excluez chaque ligne invalide.');
    const seen = new Map();
    const fingerprints = new Set();
    const payload = [];
    for (const row of rows) {
      const signature = [row.date,row.amount,normalize(row.label)].join('|');
      const occurrence = (seen.get(signature) || 0) + 1;
      seen.set(signature,occurrence);
      const fingerprint = row.reference ? 'ofx:' + row.reference.slice(0,200) : 'line:' + signature + '|' + occurrence;
      if (fingerprints.has(fingerprint)) continue;
      fingerprints.add(fingerprint);
      payload.push({organization_id:org,account:name,operation_date:row.date,label:row.label.trim(),amount_cents:row.amount,
        fingerprint,source_name:preview.name.slice(0,255)});
    }
    const {data,error} = await sb.from('cf_bank_operations').upsert(payload,
      {onConflict:'organization_id,account,fingerprint',ignoreDuplicates:true}).select('id');
    if (error) throw error;
    setPreview(null);
    await load();
    setImportStatus(`${data.length} opération(s) importée(s), ${rows.length-data.length} doublon(s) ignoré(s).`);
  }

  const allocations = operations.flatMap(row => row.cf_bank_allocations);
  const remaining = row => Math.abs(row.amount_cents) - sum(row.cf_bank_allocations,a => a.amount_cents);
  const purchaseRemaining = row => row.ht_cents + row.vat_cents - sum(allocations.filter(a => a.purchase_id===row.id),a => a.amount_cents);
  const linkedPayments = new Set(allocations.map(row => row.payment_id).filter(Boolean));
  const invoiceMap = new Map(sales.map(row => [row.id,row]));
  const purchaseMap = new Map(purchases.map(row => [row.id,row]));
  const isInPeriod = date => (!start || date>=start) && (!end || date<=end);
  const periodBank = operations.filter(row => isInPeriod(row.operation_date) && (!accountFilter || row.account===accountFilter));
  const incoming = sum(periodBank.filter(row => row.amount_cents>0),row => row.amount_cents);
  const outgoing = -sum(periodBank.filter(row => row.amount_cents<0),row => row.amount_cents);
  const rows = periodBank.filter(row => !onlyOpen || remaining(row)>0);
  const periodSales = sales.filter(row => isInPeriod(row.issue_date));
  const periodPurchases = purchases.filter(row => isInPeriod(row.issue_date));
  const current = operations.find(row => row.id===selected);
  const options = current?.amount_cents > 0 ? sales : purchases;
  const existing = payments.filter(row => row.invoice_id===documentId && !linkedPayments.has(row.id)
    && row.amount_cents <= (current ? remaining(current) : 0));
  const possibleDuplicates = new Set(operations.filter(row=>row.account===normalize(account).replace(/\s+/g,' '))
    .map(row=>[row.operation_date,row.amount_cents].join('|')));
  const currentDocument = current?.amount_cents > 0 ? invoiceMap.get(documentId) : purchaseMap.get(documentId);

  function candidates(row, exact = false) {
    const list = row.amount_cents>0 ? sales : purchases;
    const label = key(row.label);
    return list.filter(doc => {
      const ref = key(doc.invoice_number || doc.document_number);
      const balance = row.amount_cents>0 ? doc.remaining_cents : purchaseRemaining(doc);
      const existingPayment = row.amount_cents>0 && payments.some(p => p.invoice_id===doc.id
        && !linkedPayments.has(p.id) && p.amount_cents===remaining(row));
      const reference = ref.length>=5 && label.includes(ref);
      const matchingBalance = balance===remaining(row);
      return exact ? reference && (matchingBalance || existingPayment) && doc.issue_date<=row.operation_date
        : reference || matchingBalance || existingPayment;
    });
  }

  function select(row) {
    const suggested = candidates(row);
    const doc = suggested.length===1 ? suggested[0] : null;
    setSelected(row.id);
    setDocumentId(doc?.id || '');
    setPaymentId('');
    setAmount(amountText(remaining(row)));
  }

  async function allocate(operation, doc, cents, payment = null) {
    const {error} = await sb.rpc('cf_allocate_bank',{p_operation:operation,p_document:doc,p_amount:cents,p_payment:payment});
    if (error) throw error;
  }

  async function autoMatch() {
    const usedDocuments = new Set();
    let done = 0, review = 0;
    for (const row of periodBank.filter(b => remaining(b)>0)) {
      const matches = candidates(row,true);
      if (matches.length!==1 || usedDocuments.has(matches[0].id)) { review++; continue; }
      const doc = matches[0];
      const cents = remaining(row);
      const prior = payments.filter(p => p.invoice_id===doc.id && !linkedPayments.has(p.id) && p.amount_cents===cents);
      if (prior.length>1 || (prior.length===1 && Math.abs(Date.parse(prior[0].paid_at)-Date.parse(row.operation_date))>7*86400000)) { review++; continue; }
      try {
        await allocate(row.id,doc.id,cents,prior[0]?.id);
        usedDocuments.add(doc.id);
        done++;
      } catch { review++; }
    }
    await load();
    if (done) await onPayment?.();
    setMessage(`${done} rapprochement(s) automatique(s), ${review} opération(s) à vérifier.`);
  }

  function exportBank() {
    const lines = [['Journal','Date','Compte bancaire','ID opération','Référence','Libellé','Compte proposé','Débit EUR','Crédit EUR','Pièce']];
    for (const row of periodBank) {
      const debit = row.amount_cents>0;
      const line = (reference, ledger, debitCents, creditCents, status) => lines.push(
        ['BQ',row.operation_date,row.account,row.id,reference,row.label,ledger,debitCents/100,creditCents/100,status]);
      line('', '512', debit ? row.amount_cents : 0,debit ? 0 : -row.amount_cents,'Relevé');
      for (const a of row.cf_bank_allocations) {
        const doc = invoiceMap.get(a.invoice_id) || purchaseMap.get(a.purchase_id);
        line(doc?.invoice_number || doc?.document_number || a.invoice_id || a.purchase_id,
          debit ? '411' : '401',debit ? 0 : a.amount_cents,debit ? a.amount_cents : 0,
          a.purchase_id && !doc?.receipt_path ? 'Justificatif manquant' : 'Rapproché');
      }
      const open = remaining(row);
      if (open) line('','471',debit ? 0 : open,debit ? open : 0,'À justifier');
    }
    csv('cuisineflow-journal-banque.csv',lines);
  }

  function exportDocuments() {
    csv('cuisineflow-journaux-ventes-achats.csv',[
      ['Journal','Date','Référence','Tiers','Type','HT de la pièce EUR','TVA de la pièce EUR','TTC de la pièce EUR','Acomptes facturés séparément EUR','TVA sur acomptes déjà facturés EUR','Reste à payer EUR','Pièce'],
      ...periodSales.map(i => ['VE',i.issue_date,i.invoice_number,i.client_name,i.invoice_type,
        (i.total_cents-i.tax_cents)/100,i.tax_cents/100,i.total_cents/100,i.deposit_billed_cents/100,i.deposit_tax_cents/100,i.remaining_cents/100,i.status]),
      ...periodPurchases.map(p => ['AC',p.issue_date,p.document_number,p.supplier,p.category,p.ht_cents/100,p.vat_cents/100,
        (p.ht_cents+p.vat_cents)/100,0,0,purchaseRemaining(p)/100,p.receipt_path ? 'Disponible' : 'Manquante'])
    ]);
  }

  return <>
    <section className="panel">
      <h2>Banque et rapprochements</h2>
      <div className="formGrid">
        <label>Du<input type="date" value={start} onChange={e => {setStart(e.target.value);setPage(0)}}/></label>
        <label>Au<input type="date" min={start} value={end} onChange={e => {setEnd(e.target.value);setPage(0)}}/></label>
        <label>Compte bancaire<select value={accountFilter} onChange={e => {setAccountFilter(e.target.value);setPage(0)}}>
          <option value="">Tous les comptes</option>
          {[...new Set(operations.map(r=>r.account))].sort().map(name => <option key={name}>{name}</option>)}
        </select></label>
        <label><input type="checkbox" checked={onlyOpen} onChange={e=>{setOnlyOpen(e.target.checked);setPage(0)}}/> Opérations à rapprocher</label>
      </div>
      <div className="stats">
        <div><b>{money(incoming)}</b><p>Encaissements importés</p></div>
        <div><b>{money(outgoing)}</b><p>Décaissements importés</p></div>
        <div><b>{money(incoming-outgoing)}</b><p>Variation sur les relevés importés</p></div>
        <div><b>{periodBank.filter(r=>remaining(r)>0).length}</b><p>Opérations à justifier</p></div>
      </div>
      <p>TVA portée sur les pièces de la période, tous comptes confondus. Ventes après déduction de la TVA déjà portée sur les acomptes liés {money(sum(periodSales,i=>i.tax_cents-i.deposit_tax_cents))}. Achats {money(sum(periodPurchases,p=>p.vat_cents))}. Montants à vérifier pour la déclaration.</p>
      <button onClick={exportBank}>Exporter le journal de banque</button>{' '}
      <button onClick={exportDocuments}>Exporter les registres ventes et achats</button>
    </section>
    {owner && <section className="panel">
      <h2>Importer un relevé</h2>
      <div className="formGrid">
        <label>Nom du compte bancaire<input maxLength={100} value={account} onChange={e=>setAccount(e.target.value)} placeholder="Ex. Banque principale"/></label>
        <label>Fichier PDF, CSV, Excel .xlsx ou OFX<input type="file" accept=".pdf,.csv,.xlsx,.ofx" disabled={busy} onChange={e=>{
          const file=e.target.files?.[0];e.target.value='';if(file)run(()=>parse(file));
        }}/></label>
      </div>
      <p role="status">{importStatus}</p>
      {preview && <>
        {preview.rows.some(row=>!row.date && row.rawDate) && <div>
          <label>Année des opérations dont la date est incomplète<input inputMode="numeric" maxLength={4} value={importYear} onChange={e=>setImportYear(e.target.value)}/></label>
          <button type="button" disabled={!/^20\d{2}$/.test(importYear)} onClick={applyImportYear}>Compléter les années manquantes</button>
        </div>}
        <p>{preview.name} · {preview.rows.length} ligne(s). Vérifiez la période, les montants et leur signe. Utilisez toujours le même nom pour le même compte.</p>
        <div className="tableWrap" style={{maxHeight:420,overflow:'auto'}}><table>
          <thead><tr><th>Importer</th><th>Date</th><th>Libellé</th><th>Montant signé €</th><th>Contrôle</th></tr></thead>
          <tbody>{preview.rows.map((row,index)=><tr key={index}>
            <td><input aria-label={`Inclure la ligne ${index+1}`} type="checkbox" checked={row.include} onChange={e=>editRow(index,{include:e.target.checked})}/></td>
            <td><input aria-label="Date" type="date" value={row.date} onChange={e=>editRow(index,{date:e.target.value})}/>{!row.date&&row.rawDate&&<small>Date lue {row.rawDate}</small>}</td>
            <td><input aria-label="Libellé" maxLength={500} value={row.label} onChange={e=>editRow(index,{label:e.target.value})}/></td>
            <td><input aria-label="Montant signé" inputMode="decimal" value={row.input} onChange={e=>editRow(index,{input:e.target.value})}/>
              {!row.input&&row.unsignedAmount>0&&<div>{money(row.unsignedAmount)} · sens à confirmer{' '}
                <button type="button" onClick={()=>editRow(index,{input:amountText(-row.unsignedAmount)})}>Débit</button>{' '}
                <button type="button" onClick={()=>editRow(index,{input:amountText(row.unsignedAmount)})}>Crédit</button>
              </div>}</td>
            <td>{possibleDuplicates.has([row.date,toCents(row.input)].join('|'))?'Même date et montant déjà importés':(!validRow({...row,amount:toCents(row.input)})?'À vérifier':'')}</td>
          </tr>)}</tbody>
        </table></div>
        <button disabled={busy} onClick={()=>run(async()=>{try{await importBank()}catch(error){setImportStatus(error.message)}})}>Valider l’import</button>{' '}
        <button disabled={busy} onClick={()=>{setPreview(null);setImportStatus('')}}>Annuler l’import</button>
      </>}
    </section>}
    <section className="panel">
      <h2>Opérations bancaires</h2>
      {owner && <button disabled={busy||!periodBank.some(r=>remaining(r)>0)} onClick={()=>run(autoMatch)}>Rapprocher les références et montants concordants</button>}
      <p role="status">{busy ? 'Traitement en cours…' : message}</p>
      <div className="tableWrap"><table>
        <thead><tr><th>Date</th><th>Compte</th><th>Libellé</th><th>Montant</th><th>Reste à justifier</th><th>Pièces liées</th>{owner&&<th>Action</th>}</tr></thead>
        <tbody>{rows.slice(page*50,page*50+50).map(row=><tr key={row.id}>
          <td>{row.operation_date}</td><td>{row.account}</td><td>{row.label}</td><td>{money(row.amount_cents)}</td>
          <td>{money(remaining(row))}</td><td>{row.cf_bank_allocations.map(a=>{
            const doc = invoiceMap.get(a.invoice_id) || purchaseMap.get(a.purchase_id);
            return <div key={a.id}>{doc?.invoice_number || doc?.document_number || 'Pièce archivée'} · {money(a.amount_cents)}{a.purchase_id&&!doc?.receipt_path?' · Justificatif manquant':''}</div>;
          })}</td>
          {owner&&<td>{remaining(row)>0&&<button disabled={busy} onClick={()=>select(row)}>Rapprocher</button>}</td>}
        </tr>)}</tbody>
      </table></div>
      {!rows.length && <p>Aucune opération dans cette sélection.</p>}
      {rows.length>50 && <p><button disabled={page===0} onClick={()=>setPage(page-1)}>Précédent</button>{' '}
        {page+1} / {Math.ceil(rows.length/50)}{' '}<button disabled={(page+1)*50>=rows.length} onClick={()=>setPage(page+1)}>Suivant</button></p>}
      {owner && current && <form onSubmit={e=>{e.preventDefault();run(async()=>{
        const cents=toCents(amount);
        if (!Number.isInteger(cents)||cents<=0||cents>remaining(current)) throw Error('Vérifiez le montant à affecter.');
        await allocate(current.id,documentId,cents,paymentId||null);
        setSelected('');
        await load();
        if (current.amount_cents>0) await onPayment?.();
        setMessage('Rapprochement validé.');
      })}}>
        <h3>{current.label} · {money(remaining(current))} à affecter</h3>
        <div className="formGrid">
          <label>{current.amount_cents>0?'Facture client':'Facture fournisseur'}<select required value={documentId} onChange={e=>{setDocumentId(e.target.value);setPaymentId('')}}>
            <option value="">Sélectionner la pièce</option>
            {options.map(doc=><option key={doc.id} value={doc.id}>{doc.invoice_number || doc.document_number} · {doc.client_name || doc.supplier} · {doc.issue_date}{doc.invoice_type==='deposit'?' · Acompte':doc.invoice_type==='final'?' · Finale':''} · reste {money(doc.remaining_cents ?? purchaseRemaining(doc))}</option>)}
          </select></label>
          {current.amount_cents>0 && <label>Règlement dans Facturation<select value={paymentId} onChange={e=>{
            setPaymentId(e.target.value);const p=existing.find(r=>r.id===e.target.value);if(p)setAmount(amountText(p.amount_cents));
          }}>
            <option value="">Créer un encaissement</option>
            {existing.map(p=><option value={p.id} key={p.id}>Rattacher le règlement du {p.paid_at} · {money(p.amount_cents)}</option>)}
          </select></label>}
          <label>Montant affecté (€)<input required inputMode="decimal" value={amount} readOnly={!!paymentId} onChange={e=>setAmount(e.target.value)}/></label>
        </div>
        {currentDocument && current.amount_cents<0 && !currentDocument.receipt_path && <p>Justificatif fournisseur manquant.</p>}
        <button disabled={busy}>Valider le rapprochement</button>{' '}
        <button type="button" disabled={busy} onClick={()=>setSelected('')}>Fermer</button>
      </form>}
    </section>
  </>;
}

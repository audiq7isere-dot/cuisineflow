export function parseReceipt(text){
const lines=text.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
const norm=x=>x.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase();
const amounts=l=>[...l.matchAll(/\b\d+[,.]\d{2}(?!\d|\s*%)/g)].map(m=>Math.round(Number(m[0].replace(',','.'))*100));
const unique=a=>a.length&&new Set(a).size===1?a[0]:null;
const find=re=>unique(lines.filter(l=>re.test(norm(l))).map(l=>amounts(l).at(-1)).filter(Number.isFinite));
let ttc=find(/^(?:TOTAL\s*(?:TTC|A PAYER|A REGLER)\s*[: ]|NET A PAYER|MONTANT TTC)/),ht=find(/^(?:TOTAL\s*H\.?\s*T\.?|MONTANT HT|TOTAL HORS TAXE|HT\s*:)/),vat=find(/^(?:TOTAL\s*(?:TVA|TAXES)|MONTANT TVA|TVA\s*:)/);
if(ttc===null)ttc=find(/^TOTAL\s*(?:€|EUR)?\s*[: ]?\s*\d/);
if(ttc===null)ttc=find(/^(?:CARTE BANCAIRE|MONTANT)\s*[: ]/);
const pairs=lines.filter(l=>/TOTAL\s*H\.?\s*T/i.test(l)).map(amounts).filter(a=>a.length===2);
for(const [h,v] of pairs)if(ttc!==null&&h+v===ttc){ht=h;vat=v}
if(ttc!==null&&!(ht!==null&&vat!==null&&ht+vat===ttc)){
const rows=lines.filter(l=>/\b(?:20|10|5[,.]5|2[,.]1)(?:[,.]0+)?\s*%/.test(l)).map(amounts).filter(a=>a.length>=2).map(a=>a.slice(-2));
const distinct=[...new Map(rows.map(a=>[a.join(':'),a])).values()];const h=distinct.reduce((s,a)=>s+a[0],0),v=distinct.reduce((s,a)=>s+a[1],0);if(distinct.length&&h+v===ttc){ht=h;vat=v}}
if(ttc!==null&&ht!==null&&vat===null&&ttc>=ht)vat=ttc-ht;
if(ttc!==null&&vat!==null&&ht===null&&ttc>=vat)ht=ttc-vat;
const fuel=/TOTAL\s*ENERGIES/i.test(text)&&/DIESEL|GAZOLE|CARBURANT|SANS PLOMB/i.test(text);
if(fuel){const candidates=lines.filter(l=>/\b20[,.]00\s*%?|\b20\s*%/.test(l)).map(amounts).filter(a=>a.length>=3).map(a=>a.slice(-3)).filter(([t,h,v])=>t>0&&h+v===t&&Math.abs(Math.round(h*.2)-v)<=1);const distinct=[...new Map(candidates.map(a=>[a.join(':'),a])).values()];if(distinct.length===1){const [t,h,v]=distinct[0];if((ttc===null||ttc===t)&&(ht===null||ht===h)&&(vat===null||vat===v)){ttc=t;ht=h;vat=v}}}
// A labelled VAT summary is stronger evidence than an isolated item price.
const summaries=lines.flatMap((l,i)=>{if(!/^TOTAL\s*H\.?\s*T\.?/i.test(norm(l)))return [];const a=amounts(l);if(a.length!==2)return [];const [h,v]=a;if(h<=0||v<0)return [];const nearby=lines.slice(Math.max(0,i-5),i).filter(x=>/\b(?:20|10|5[,.]5|2[,.]1)(?:[,.]0+)?\s*%/.test(x)).map(amounts);return nearby.some(row=>row.length>=2&&row.at(-2)===h&&row.at(-1)===v)?[[h,v]]:[]});
const summaryUnique=[...new Map(summaries.map(a=>[a.join(':'),a])).values()];
if(summaryUnique.length===1){const [h,v]=summaryUnique[0];if(ttc===null||ttc===h+v){ht=h;vat=v;ttc=h+v}else{ht=h;vat=v;ttc=null}}
const taxPairs=lines.filter(l=>/\bTVA\b/i.test(l)&&/\b20[,.]00\s*%|\b20\s*%/.test(l)).map(amounts).filter(a=>a.length===2).map(([v,h])=>[h,v]).filter(([h,v])=>h>0&&Math.abs(Math.round(h*.2)-v)<=1&&ttc===h+v);
if(taxPairs.length===1){[ht,vat]=taxPairs[0]}
const valid=ttc!==null&&ht!==null&&vat!==null&&ht>=0&&vat>=0&&ht+vat===ttc;
let iso='';for(const d of text.matchAll(/\b(\d{2})[\/.-](\d{2})[\/.-](20\d{2}|\d{2})\b/g)){const y=d[3].length===2?'20'+d[3]:d[3],v=y+'-'+d[2]+'-'+d[1];const dt=new Date(v+'T12:00:00Z');if(!isNaN(dt)&&dt.toISOString().slice(0,10)===v&&v<=new Date().toISOString().slice(0,10)){iso=v;break}}
const ref=text.match(/POS\s*TRX\s*ID\s*[: ]\s*([\d/]+)/i)||text.match(/(?:ticket|facture|note)\s*(?:n[°ºo.]|num[eé]ro|#|:)\s*([A-Z0-9][A-Z0-9/-]*)/i);
const casto=/CASTORAMA/i.test(text);const ikea=/\bIKEA\b/i.test(text),supplier=casto?(/CHAMB[EÉ]RY/i.test(text)?'Castorama Chambéry':'Castorama'):ikea?(/IKEA\s+GRENOBLE/i.test(text)?'IKEA Grenoble':'IKEA'):lines.find(l=>/[a-zÀ-ÿ]{3}/i.test(l)&&!/^\s*(ticket|facture|bienvenue|merci|note)\b/i.test(l))||'';
return {supplier,document_number:ref?.[1]||text.match(/\bRT\d{12,}\b/i)?.[0]||'',issue_date:iso,ht:ht===null?'':(ht/100).toFixed(2),vat:vat===null?'':(vat/100).toFixed(2),ttc:ttc===null?'':(ttc/100).toFixed(2),category:fuel?'Carburant':(ikea||casto)?'Fournitures':'',valid};
}
async function enhanced(file){
const b=await createImageBitmap(file);try{const c=document.createElement('canvas'),scale=Math.min(2,2400/Math.max(b.width,b.height));c.width=Math.round(b.width*scale);c.height=Math.round(b.height*scale);const ctx=c.getContext('2d',{willReadFrequently:true});ctx.drawImage(b,0,0,c.width,c.height);const im=ctx.getImageData(0,0,c.width,c.height),d=im.data,w=c.width,h=c.height,step=48;for(let y=0;y<h;y+=step)for(let x=0;x<w;x+=step){let max=1;for(let j=y;j<Math.min(y+step,h);j++)for(let i=x;i<Math.min(x+step,w);i++){const k=(j*w+i)*4;max=Math.max(max,(d[k]+d[k+1]+d[k+2])/3)}for(let j=y;j<Math.min(y+step,h);j++)for(let i=x;i<Math.min(x+step,w);i++){const k=(j*w+i)*4,g=(d[k]+d[k+1]+d[k+2])/3,v=Math.max(0,Math.min(255,255-(max-g)*2.8));d[k]=d[k+1]=d[k+2]=v}}ctx.putImageData(im,0,0);return c}finally{b.close()}}
async function scanTesseract(file,progress){
const {createWorker}=await import('tesseract.js');let pass=0;
const worker=await createWorker('fra',1,{workerPath:'https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist/worker.min.js',corePath:'https://cdn.jsdelivr.net/npm/tesseract.js-core@6.0.0',langPath:'https://tessdata.projectnaptha.com/4.0.0_fast',logger:m=>{if(m.status==='recognizing text')progress(Math.round((pass+m.progress)*50))}});
try{await worker.setParameters({tessedit_pageseg_mode:'6'});const a=await worker.recognize(file);let best=parseReceipt(a.data.text);if(best.valid&&best.issue_date&&best.supplier){progress(100);return best}pass=1;const c=await enhanced(file);try{await worker.setParameters({tessedit_pageseg_mode:'11'});const b=await worker.recognize(c);const second=parseReceipt(b.data.text);const score=x=>Number(x.valid)*10+Number(!!x.issue_date)+Number(!!x.supplier)+Number(!!x.document_number);if(score(second)>score(best))best=second;progress(100);return best}finally{c.width=c.height=1}}finally{await worker.terminate()}}

let paddlePromise;
async function paddleRead(file){
if(!paddlePromise)paddlePromise=import(/* webpackIgnore: true */ 'https://cdn.jsdelivr.net/npm/@paddleocr/paddleocr-js@0.4.2/+esm').then(({PaddleOCR})=>PaddleOCR.create({lang:'fr',ocrVersion:'PP-OCRv6',ortOptions:{backend:'auto'}})).catch(e=>{paddlePromise=null;throw e});
const engine=await paddlePromise;const [result]=await engine.predict(file);
const rows=[];for(const item of result.items||[]){if(!item.text||!item.poly?.length)continue;const ys=item.poly.map(p=>p[1]),xs=item.poly.map(p=>p[0]);rows.push({text:item.text,x:Math.min(...xs),y:(Math.min(...ys)+Math.max(...ys))/2,h:Math.max(...ys)-Math.min(...ys)})}
rows.sort((a,b)=>a.y-b.y);const grouped=[];for(const r of rows){const g=grouped.at(-1);if(g&&Math.abs(g.y-r.y)<=Math.max(3,Math.min(g.h,r.h)*.5))g.items.push(r);else grouped.push({y:r.y,h:r.h,items:[r]})}
return parseReceipt(grouped.map(g=>g.items.sort((a,b)=>a.x-b.x).map(r=>r.text).join(' ')).join('\n'));
}
export async function scanReceipt(file,progress){
let p=null,diagnostic='';try{progress(1);p=await paddleRead(file);p.engine='PaddleOCR';if(p.valid&&p.supplier&&p.issue_date&&p.document_number&&p.category){progress(100);return p}}catch(e){diagnostic=String(e?.message||e).slice(0,200);console.warn('PaddleOCR indisponible',diagnostic)}
try{const t=await scanTesseract(file,progress);t.engine='Tesseract';t.diagnostic=diagnostic;const score=x=>x?Number(x.valid)*10+Number(!!x.supplier)+Number(!!x.issue_date)+Number(!!x.document_number)+Number(!!x.category):0;if(p?.valid&&t.valid&&(p.ttc!==t.ttc||p.ht!==t.ht||p.vat!==t.vat))return {...p,valid:false};return score(p)>score(t)?p:t}catch(e){if(p)return p;throw e}
}

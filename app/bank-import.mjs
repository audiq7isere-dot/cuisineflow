export const normalize = value => String(value ?? '').normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

export function dateISO(value) {
  if (value instanceof Date && !isNaN(value)) return value.toISOString().slice(0, 10);
  const text = String(value ?? '').trim();
  const iso = text.match(/^(20\d\d)-(\d\d)-(\d\d)(?:T.*)?$/);
  const french = text.match(/^(\d{1,2})[/. -](\d{1,2})[/. -](20\d\d|\d\d)$/);
  const result = iso ? iso[0].slice(0, 10) : french
    ? [french[3].padStart(4, '20'), french[2].padStart(2, '0'), french[1].padStart(2, '0')].join('-')
    : '';
  const date = new Date(result + 'T12:00:00Z');
  return !isNaN(date) && date.toISOString().slice(0, 10) === result ? result : '';
}

export function toCents(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? Math.round(value * 100) : NaN;
  let input = String(value ?? '').trim().replace(/\s|€|EUR/gi, '').replace(/−/g, '-');
  if (input.endsWith('-')) input = '-' + input.slice(0, -1);
  if (/^\(.*\)$/.test(input)) input = '-' + input.slice(1, -1);
  if (input.includes(',') && input.includes('.')) {
    input = input.lastIndexOf(',') > input.lastIndexOf('.') ? input.replace(/\./g, '') : input.replace(/,/g, '');
  }
  input = input.replace(',', '.');
  return /^[+-]?\d+(?:\.\d{1,2})?$/.test(input) ? Math.round(Number(input) * 100) : NaN;
}

export function csvRows(text) {
  const clean = text.replace(/^\uFEFF/, '');
  const first = clean.split(/\r?\n/).find(line => /date/i.test(line)) || clean.split(/\r?\n/)[0];
  const delimiter = first.includes(';') ? ';' : first.includes('\t') ? '\t' : ',';
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const char = clean[i];
    if (char === '"') {
      if (quoted && clean[i + 1] === '"') { field += '"'; i++; }
      else quoted = !quoted;
    } else if (!quoted && char === delimiter) {
      row.push(field);
      field = '';
    } else if (!quoted && /[\r\n]/.test(char)) {
      if (char === '\r' && clean[i + 1] === '\n') i++;
      if ([...row, field].some(value => value.trim())) rows.push([...row, field]);
      row = [];
      field = '';
    } else field += char;
  }
  if (quoted) throw Error('Guillemets non fermés dans le fichier CSV.');
  if ([...row, field].some(value => value.trim())) rows.push([...row, field]);
  return rows;
}

function operation(date, label, amount, reference = '') {
  return {date, label: String(label ?? '').replace(/\s+/g, ' ').trim().slice(0, 500), amount, reference};
}

export function tableOperations(rows) {
  const headers = rows.map(row => row.map(normalize));
  const descriptions = /^(libelle(?:.*)|description|operation|intitule|details?|transaction|memo)$/;
  const dates = /^(date(?: de l['’]operation| d['’]operation| operation| comptable| de comptabilisation| de transaction)?|booking date|transaction date)$/;
  const index = headers.findIndex(row => row.some(h => dates.test(h)) && row.some(h => descriptions.test(h)));
  if (index < 0) throw Error('Colonnes Date et Libellé introuvables dans le fichier.');
  const header = headers[index];
  const find = pattern => header.findIndex(h => pattern.test(h));
  const columns = {date:find(dates), label:find(descriptions), amount:find(/^(montant|amount|montant signe)(?:\s*\(?(eur|€)\)?)?$/),
    debit:find(/^debit\b/), credit:find(/^credit\b/), currency:find(/^(devise|currency)$/)};
  if (columns.amount < 0 && columns.debit < 0 && columns.credit < 0) throw Error('Colonne Montant, Débit ou Crédit manquante.');
  return rows.slice(index + 1).filter(row => row.some(value => String(value ?? '').trim())).map(row => {
    const debit = String(row[columns.debit] ?? '').trim();
    const credit = String(row[columns.credit] ?? '').trim();
    const d = debit ? Math.abs(toCents(debit)) : 0;
    const c = credit ? Math.abs(toCents(credit)) : 0;
    const currency = normalize(row[columns.currency]);
    const amount = currency && currency !== 'eur' && currency !== '€' ? NaN
      : columns.debit >= 0 || columns.credit >= 0 ? (c && d ? NaN : c - d) : toCents(row[columns.amount]);
    return operation(dateISO(row[columns.date]), row[columns.label], amount);
  });
}

export function ofxOperations(text) {
  const tag = (block, name) => block.match(new RegExp('<' + name + '>\\s*([^<\\r\\n]+)', 'i'))?.[1].trim() || '';
  if ([...text.matchAll(/<CURDEF>\s*([A-Z]{3})/gi)].some(m => m[1].toUpperCase() !== 'EUR')) throw Error('Seuls les relevés en euros sont pris en charge.');
  const accounts = new Set([...text.matchAll(/<ACCTID>\s*([^<\r\n]+)/gi)].map(m => m[1].trim()));
  if (accounts.size > 1) throw Error('Importez un seul compte par fichier.');
  return [...text.matchAll(/<STMTTRN>([\s\S]*?)(?=<\/STMTTRN>|<STMTTRN>|<\/BANKTRANLIST>)/gi)].map(([, block]) => {
    const date = tag(block, 'DTPOSTED').slice(0, 8).replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
    const label = [...new Set([tag(block, 'NAME'), tag(block, 'MEMO')].filter(Boolean))].join(' · ');
    return operation(dateISO(date), label, toCents(tag(block, 'TRNAMT')), tag(block, 'FITID'));
  });
}

const pdfDate = /^(20\d{2}-\d{2}-\d{2}|\d{1,2}[/.]\d{1,2}(?:[/.](?:20\d{2}|\d{2}))?|\d{1,2}-\d{1,2}-(?:20\d{2}|\d{2}))(?=\s|$)/;
const pdfAmount = /([+−-]?\s*(?:\d{1,3}(?:[ \u00a0\u202f]\d{3})+|\d+)[,.]\d{2}\s*[-]?)(?:\s*(?:EUR|€))?$/i;

function statementYears(lines) {
  const years = new Set();
  for (const cells of lines) {
    const text = normalize(cells.map(cell => cell.text).join(' '));
    if (!/\b(releve|periode|arrete|du|au)\b/.test(text)) continue;
    for (const date of text.matchAll(/\b(20\d{2})\b/g)) years.add(date[1]);
  }
  return [...years];
}

export function completeBankDate(raw, years) {
  const explicit = dateISO(raw);
  if (explicit) return explicit;
  if (years.length !== 1 || !/^\d{1,2}[/.]\d{1,2}$/.test(raw)) return '';
  return dateISO(raw.replace('.', '/')+'/'+years[0]);
}

export function pdfOperations(lines) {
  const years = statementYears(lines);
  let debit, credit;
  const result = [];
  for (const line of lines) {
    const text = line.map(item => item.text).join(' ');
    const d = line.find(item => /\bdebits?\b/.test(normalize(item.text)));
    const c = line.find(item => /\bcredits?\b/.test(normalize(item.text)));
    if (d && c && d !== c) { debit = d.right; credit = c.right; continue; }

    const start = text.match(pdfDate);
    if (!start) continue;
    const tail = line.at(-1);
    const separate = line.length > 1 && tail.text.match(pdfAmount);
    const amount = separate || text.match(pdfAmount);
    if (!amount) continue;
    const offset = separate ? text.length-tail.text.length+separate.index : amount.index;
    const label = text.slice(start[0].length,offset).trim().replace(pdfDate,'').trim();
    if (!label || /^(?:(?:ancien|nouveau) solde|solde (?:crediteur|debiteur|precedent|initial|final|au)|total (?:des |du )?mouvements)\b/.test(normalize(label))) continue;
    const unsigned = Math.abs(toCents(amount[1]));
    let cents = toCents(amount[1]);
    if (!/[+−-]/.test(amount[1])) {
      const debitDistance = separate ? Math.abs(tail.right-debit) : Infinity;
      const creditDistance = separate ? Math.abs(tail.right-credit) : Infinity;
      cents = NaN;
      if (Math.abs(debit-credit)>=20 && Math.abs(debitDistance-creditDistance)>=12 && Math.min(debitDistance,creditDistance)<=85) {
        cents = debitDistance<creditDistance ? -unsigned : unsigned;
      }
    }
    result.push({...operation(completeBankDate(start[1],years),label,cents),
      rawDate:start[1], unsignedAmount:Number.isFinite(cents) ? null : unsigned});
  }
  return result;
}

export async function readPdf(file, callback) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).toString();
  const document = await pdfjs.getDocument({data: await file.arrayBuffer(), isEvalSupported:false}).promise;
  try {
    if (document.numPages > 100) throw Error('Importez un fichier PDF de 100 pages maximum.');
    return await callback(document);
  } finally { await document.destroy(); }
}

export async function pdfLines(document, limit = document.numPages) {
  const lines = [];
  for (let number = 1; number <= limit; number++) {
    const page = await document.getPage(number);
    const content = await page.getTextContent();
    const groups = [];
    const items = content.items.filter(i => i.str?.trim()).sort((a,b) => b.transform[5]-a.transform[5]);
    for (const item of items) {
      let line = groups.at(-1);
      const [, , , , x, y] = item.transform;
      if (!line || Math.abs(y-line.y)>2) { line = {y, cells:[]}; groups.push(line); }
      line.cells.push({text:item.str.trim(),x,right:x+item.width});
    }
    lines.push(...groups.map(group => group.cells.sort((a,b) => a.x-b.x)));
  }
  return lines;
}

async function scannedBankLines(pdf) {
  if (pdf.numPages > 10) throw Error('Divisez le relevé numérisé en fichiers de 10 pages ou utilisez l’export CSV ou OFX.');
  const {createWorker, PSM} = await import('tesseract.js');
  const worker = await createWorker('fra',1,{
    workerPath:'https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist/worker.min.js',
    corePath:'https://cdn.jsdelivr.net/npm/tesseract.js-core@6.0.0',
    langPath:'https://tessdata.projectnaptha.com/4.0.0_fast'
  });
  const canvas = document.createElement('canvas');
  const lines = [];
  try {
    await worker.setParameters({tessedit_pageseg_mode:PSM.SPARSE_TEXT});
    for (let number=1;number<=pdf.numPages;number++) {
      const page = await pdf.getPage(number);
      const base = page.getViewport({scale:1});
      const scale = Math.min(3,2400/Math.max(base.width,base.height));
      const viewport = page.getViewport({scale});
      canvas.width=viewport.width;
      canvas.height=viewport.height;
      await page.render({canvasContext:canvas.getContext('2d'),viewport}).promise;
      const {data} = await worker.recognize(canvas,{}, {blocks:true});
      const words = (data.blocks || []).flatMap(block => block.paragraphs.flatMap(
        paragraph => paragraph.lines.flatMap(line => line.words)
      )).map(word => ({
        text:word.text,x:word.bbox.x0/scale,right:word.bbox.x1/scale,y:(word.bbox.y0+word.bbox.y1)/2/scale
      })).sort((a,b)=>a.y-b.y);
      const groups=[];
      for (const word of words) {
        let line = groups.at(-1);
        if (!line || Math.abs(word.y-line.y)>4) { line={y:word.y,words:[]}; groups.push(line); }
        line.words.push(word);
      }
      for (const group of groups) {
        const cells=[];
        for (const word of group.words.sort((a,b)=>a.x-b.x)) {
          const previous=cells.at(-1);
          if (previous && word.x-previous.right<=6) {
            previous.text += ' '+word.text;
            previous.right = word.right;
          } else cells.push(word);
        }
        lines.push(cells);
      }
    }
    return lines;
  } finally {
    canvas.width=canvas.height=1;
    await worker.terminate();
  }
}

export async function readBankFile(file) {
  if (!file || file.size > 10 * 1024 * 1024) throw Error('Taille maximale du relevé : 10 Mo.');
  const extension = file.name.split('.').at(-1).toLowerCase();
  if (extension === 'pdf') return readPdf(file, async doc => {
    const rows = pdfOperations(await pdfLines(doc));
    if (rows.length) return rows;
    return pdfOperations(await scannedBankLines(doc));
  });
  if (extension === 'xlsx') {
    const {default:ExcelJS} = await import('exceljs/dist/exceljs.min.js');
    const workbook = await new ExcelJS.Workbook().xlsx.load(await file.arrayBuffer());
    if (workbook.worksheets.length !== 1) throw Error('Placez les opérations dans une seule feuille Excel.');
    const rows = [];
    workbook.worksheets[0].eachRow(row => rows.push(row.values.slice(1).map(value =>
      value && typeof value === 'object' && !(value instanceof Date) ? value.result ?? value.text ?? '' : value
    )));
    return tableOperations(rows);
  }
  const bytes = await file.arrayBuffer();
  let text = new TextDecoder().decode(bytes);
  if (text.includes('\uFFFD')) text = new TextDecoder('windows-1252').decode(bytes);
  if (extension === 'ofx') return ofxOperations(text);
  if (extension === 'csv') return tableOperations(csvRows(text));
  throw Error('Formats acceptés : PDF, CSV, Excel .xlsx, OFX.');
}

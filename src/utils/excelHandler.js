import * as XLSX from 'xlsx';

function getCompanyName(c) {
  return typeof c === 'string' ? c : (c?.name || c?.id || String(c));
}

/**
 * Standardize Excel Import into application Product models.
 * Supports string company names (PriceLookup format) and object company models.
 */
export async function parseExcelFile(file, existingCompanies = []) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = (e) => {
      try {
        const data = new Uint8Array(e.target.result);
        const workbook = XLSX.read(data, { type: 'array' });
        const sheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[sheetName];
        const json = XLSX.utils.sheet_to_json(worksheet, { header: 1 });

        const parsed = convertRowsToProducts(json, existingCompanies);
        resolve(parsed);
      } catch (err) {
        reject(err);
      }
    };

    reader.onerror = (err) => reject(err);
    reader.readAsArrayBuffer(file);
  });
}

/**
 * Parse plain text pasted from Excel or Google Sheets (Tab-separated)
 */
export function parsePastedText(text, existingCompanies = []) {
  if (!text || !text.trim()) return { products: [], companies: existingCompanies };
  const lines = text.trim().split(/\r\n|\n|\r/);
  const rows = lines.map((line) => line.split('\t').map((cell) => cell.trim()));
  return convertRowsToProducts(rows, existingCompanies);
}

/**
 * Core transformer from raw matrix rows to clean Product objects
 */
function convertRowsToProducts(rows, existingCompanies = []) {
  if (!rows || rows.length < 2) return { products: [], companies: existingCompanies };

  const headerRow = rows[0].map((h) => String(h || '').trim());
  const companyNames = existingCompanies.map(getCompanyName);

  let codeIdx = headerRow.findIndex((h) => /كود|رقم القطعة|رمز|code|sku|part/i.test(h));
  let nameIdx = headerRow.findIndex((h) => /اسم|المنتج|الصنف|name|item|product/i.test(h));
  const categoryIdx = headerRow.findIndex((h) => /تصنيف|قسم|category|group/i.test(h));
  const unitIdx = headerRow.findIndex((h) => /وحدة|unit/i.test(h));

  if (nameIdx === -1) nameIdx = headerRow.length > 1 ? 1 : 0;
  if (codeIdx === -1) codeIdx = nameIdx === 0 ? -1 : 0;

  const companyColMap = [];
  const updatedCompanies = [...companyNames];

  headerRow.forEach((colName, colIdx) => {
    if (!colName || colIdx === codeIdx || colIdx === nameIdx || colIdx === categoryIdx || colIdx === unitIdx) {
      return;
    }

    const matchedName = companyNames.find((cName) =>
      colName.includes(cName) || cName.includes(colName)
    );

    if (matchedName) {
      companyColMap.push({ colIdx, companyName: matchedName });
    } else {
      const numMatch = colName.match(/(\d+)/);
      if (/شركة|company/i.test(colName) && numMatch) {
        const compIndex = parseInt(numMatch[1], 10) - 1;
        if (companyNames[compIndex]) {
          companyColMap.push({ colIdx, companyName: companyNames[compIndex] });
          return;
        }
      }
      // Treat unrecognized non-meta column as a company name
      if (!updatedCompanies.includes(colName)) {
        updatedCompanies.push(colName);
      }
      companyColMap.push({ colIdx, companyName: colName });
    }
  });

  const nowTs = Date.now();
  const products = [];

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row || row.length === 0) continue;

    const rawName = String(row[nameIdx] || '').trim();
    const rawCode = codeIdx !== -1 ? String(row[codeIdx] || '').trim() : '';

    if (!rawName && !rawCode) continue;

    const prices = {};
    updatedCompanies.forEach((cName) => { prices[cName] = null; });

    companyColMap.forEach((map) => {
      const rawVal = row[map.colIdx];
      if (rawVal !== undefined && rawVal !== null && String(rawVal).trim() !== '') {
        const cleanNum = parseFloat(String(rawVal).replace(/[^\d.-]/g, ''));
        prices[map.companyName] = !isNaN(cleanNum) && cleanNum > 0 ? cleanNum : null;
      } else {
        prices[map.companyName] = null;
      }
    });

    const id = rawCode
      ? `prod_${rawCode.toLowerCase().replace(/[^a-z0-9_-]/g, '_')}`
      : `p_${nowTs}_${r}`;

    products.push({
      id,
      code: rawCode || `PRD-${String(r).padStart(4, '0')}`,
      name: rawName || `منتج رقم ${r}`,
      category: categoryIdx !== -1 && row[categoryIdx] ? String(row[categoryIdx]).trim() : 'عام',
      unit: unitIdx !== -1 && row[unitIdx] ? String(row[unitIdx]).trim() : 'حبة',
      prices,
      createdAt: nowTs,
      updatedAt: nowTs
    });
  }

  return { products, companies: updatedCompanies };
}

/**
 * Export products database to an Excel (.xlsx) file
 */
export function exportToExcel(products = [], companies = [], filename = 'قائمة_تسعير_المنتجات.xlsx') {
  const companyNames = companies.map(getCompanyName);
  const header = ['كود القطعة', 'اسم المنتج', ...companyNames];

  const dataRows = products.map((p) => {
    const row = [p.code || '', p.name || ''];
    companyNames.forEach((cName) => {
      const price = p.prices ? p.prices[cName] : null;
      row.push(price !== null && price !== undefined && price !== 0 ? price : '');
    });
    return row;
  });

  const ws = XLSX.utils.aoa_to_sheet([header, ...dataRows]);
  ws['!cols'] = [
    { wch: 16 },
    { wch: 34 },
    ...companyNames.map(() => ({ wch: 20 }))
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'قوائم الأسعار');
  const finalFilename = filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`;
  XLSX.writeFile(wb, finalFilename);
}

/**
 * Generate starter template Excel file for users
 */
export function generateExcelTemplate(companies = []) {
  const companyNames = companies.map(getCompanyName);
  const sampleProducts = [
    {
      code: 'PRD-101',
      name: 'برجستون 225/70/17',
      prices: {
        ...(companyNames[0] ? { [companyNames[0]]: 420 } : {}),
        ...(companyNames[1] ? { [companyNames[1]]: 445 } : {})
      }
    },
    {
      code: 'PRD-102',
      name: 'فلتر زيت محرك أصلي',
      prices: {
        ...(companyNames[0] ? { [companyNames[0]]: 35 } : {}),
        ...(companyNames[1] ? { [companyNames[1]]: 40 } : {})
      }
    }
  ];

  exportToExcel(sampleProducts, companyNames, 'قالب_استيراد_الأسعار_النموذجي.xlsx');
}

export const exportProductsToExcel = exportToExcel;
export const downloadExcelTemplate = generateExcelTemplate;

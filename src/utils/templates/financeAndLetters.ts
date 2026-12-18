import { PDFDocument } from 'pdf-lib';
import {
  c,
  drawCheckbox,
  drawText,
  embedFonts,
  PAGE_H,
  PAGE_W,
} from './core';

/** 9. FATTURA */
export async function buildFattura(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const fonts = await embedFonts(doc);
  const page = doc.addPage([PAGE_W, PAGE_H]);

  const blue = c(29, 78, 216);
  const dark = c(15, 23, 42);
  const muted = c(71, 85, 105);
  const border = c(203, 213, 225);
  const softBg = c(248, 250, 252);

  page.drawRectangle({ x: 0, y: PAGE_H - 96, width: PAGE_W, height: 96, color: dark });
  page.drawRectangle({ x: 0, y: PAGE_H - 96, width: PAGE_W, height: 4, color: blue });

  drawText(page, '[NOME STUDIO / AZIENDA S.R.L.]', { x: 44, y: PAGE_H - 42, size: 16, font: fonts.sansBold, color: c(255, 255, 255) });
  drawText(page, 'Via Roma, 120 - 20121 Milano (MI) | P.IVA 01234567890 | Cod. SDI: A1B2C3D', {
    x: 44,
    y: PAGE_H - 60,
    size: 8.5,
    font: fonts.sans,
    color: c(203, 213, 225),
  });
  drawText(page, 'Tel: +39 02 1234567 | Email: amministrazione@studioesempio.it', {
    x: 44,
    y: PAGE_H - 74,
    size: 8.5,
    font: fonts.sans,
    color: c(148, 163, 184),
  });

  drawText(page, 'FATTURA', { x: 390, y: PAGE_H - 46, size: 20, font: fonts.sansBold, color: c(255, 255, 255), align: 'right', maxWidth: 160 });
  drawText(page, 'N. FT-2026/042', { x: 390, y: PAGE_H - 66, size: 10, font: fonts.sansBold, color: c(147, 197, 253), align: 'right', maxWidth: 160 });

  const boxTop = PAGE_H - 122;
  page.drawRectangle({ x: 44, y: boxTop - 102, width: 235, height: 102, color: softBg, borderColor: border, borderWidth: 1 });
  page.drawRectangle({ x: 295, y: boxTop - 102, width: 256, height: 102, color: softBg, borderColor: border, borderWidth: 1 });

  drawText(page, 'DETTAGLI DOCUMENTO', { x: 56, y: boxTop - 18, size: 8, font: fonts.sansBold, color: blue });
  drawText(page, 'Data emissione: 15/03/2026', { x: 56, y: boxTop - 36, size: 9.5, font: fonts.sans, color: dark });
  drawText(page, 'Scadenza pagamento: 14/04/2026', { x: 56, y: boxTop - 52, size: 9.5, font: fonts.sans, color: dark });
  drawText(page, 'Modalita: Bonifico Bancario 30 gg', { x: 56, y: boxTop - 68, size: 9.5, font: fonts.sans, color: dark });
  drawText(page, 'Riferimento ordine: PO-2026-88', { x: 56, y: boxTop - 84, size: 9.5, font: fonts.sans, color: muted });

  drawText(page, 'SPETTABILE CLIENTE', { x: 307, y: boxTop - 18, size: 8, font: fonts.sansBold, color: blue });
  drawText(page, '[Ragione Sociale Cliente S.p.A.]', { x: 307, y: boxTop - 36, size: 10, font: fonts.sansBold, color: dark });
  drawText(page, 'Corso Vittorio Emanuele, 45', { x: 307, y: boxTop - 52, size: 9.5, font: fonts.sans, color: dark });
  drawText(page, '10123 Torino (TO) - Italia', { x: 307, y: boxTop - 68, size: 9.5, font: fonts.sans, color: dark });
  drawText(page, 'P.IVA: 09876543210 | PEC: cliente@pec.it', { x: 307, y: boxTop - 84, size: 9, font: fonts.sans, color: muted });

  const tableTop = boxTop - 128;
  page.drawRectangle({ x: 44, y: tableTop - 24, width: 507, height: 24, color: blue });
  drawText(page, 'DESCRIZIONE SERVIZIO / ARTICOLO', { x: 54, y: tableTop - 15, size: 8.5, font: fonts.sansBold, color: c(255, 255, 255) });
  drawText(page, 'Q.TA', { x: 308, y: tableTop - 15, size: 8.5, font: fonts.sansBold, color: c(255, 255, 255), align: 'right', maxWidth: 38 });
  drawText(page, 'PREZZO UN.', { x: 356, y: tableTop - 15, size: 8.5, font: fonts.sansBold, color: c(255, 255, 255), align: 'right', maxWidth: 70 });
  drawText(page, 'IVA', { x: 432, y: tableTop - 15, size: 8.5, font: fonts.sansBold, color: c(255, 255, 255), align: 'right', maxWidth: 36 });
  drawText(page, 'IMPORTO', { x: 474, y: tableTop - 15, size: 8.5, font: fonts.sansBold, color: c(255, 255, 255), align: 'right', maxWidth: 67 });

  const rows = [
    ['Consulenza strategica e analisi documentale Q1', '1', '€ 1.200,00', '22%', '€ 1.200,00'],
    ['Sviluppo e configurazione portale aziendale', '12 h', '€ 85,00', '22%', '€ 1.020,00'],
    ['Formazione operativa team interno (sessione remota)', '4 h', '€ 70,00', '22%', '€ 280,00'],
    ['Pacchetto assistenza prioritaria mensile', '1', '€ 300,00', '22%', '€ 300,00'],
  ];

  let curY = tableTop - 24;
  rows.forEach((row, idx) => {
    const rowH = 34;
    if (idx % 2 === 1) page.drawRectangle({ x: 44, y: curY - rowH, width: 507, height: rowH, color: softBg });
    page.drawLine({ start: { x: 44, y: curY - rowH }, end: { x: 551, y: curY - rowH }, thickness: 0.6, color: border });
    const ty = curY - 20;
    drawText(page, row[0], { x: 54, y: ty, size: 9.5, font: fonts.sans, color: dark });
    drawText(page, row[1], { x: 308, y: ty, size: 9.5, font: fonts.sans, color: dark, align: 'right', maxWidth: 38 });
    drawText(page, row[2], { x: 356, y: ty, size: 9.5, font: fonts.sans, color: dark, align: 'right', maxWidth: 70 });
    drawText(page, row[3], { x: 432, y: ty, size: 9.5, font: fonts.sans, color: muted, align: 'right', maxWidth: 36 });
    drawText(page, row[4], { x: 474, y: ty, size: 9.5, font: fonts.sansBold, color: dark, align: 'right', maxWidth: 67 });
    curY -= rowH;
  });

  const totTop = curY - 24;
  page.drawRectangle({ x: 332, y: totTop - 94, width: 219, height: 94, color: softBg, borderColor: border, borderWidth: 1 });
  drawText(page, 'Imponibile netto', { x: 344, y: totTop - 20, size: 9.5, font: fonts.sans, color: muted });
  drawText(page, '€ 2.800,00', { x: 455, y: totTop - 20, size: 9.5, font: fonts.sansBold, color: dark, align: 'right', maxWidth: 84 });
  drawText(page, 'IVA ordinaria (22%)', { x: 344, y: totTop - 40, size: 9.5, font: fonts.sans, color: muted });
  drawText(page, '€ 616,00', { x: 455, y: totTop - 40, size: 9.5, font: fonts.sansBold, color: dark, align: 'right', maxWidth: 84 });

  page.drawRectangle({ x: 332, y: totTop - 94, width: 219, height: 34, color: blue });
  drawText(page, 'TOTALE FATTURA', { x: 344, y: totTop - 80, size: 10, font: fonts.sansBold, color: c(255, 255, 255) });
  drawText(page, '€ 3.416,00', { x: 445, y: totTop - 80, size: 12, font: fonts.sansBold, color: c(255, 255, 255), align: 'right', maxWidth: 94 });

  page.drawRectangle({ x: 44, y: totTop - 94, width: 270, height: 94, color: c(255, 255, 255), borderColor: border, borderWidth: 1 });
  drawText(page, 'COORDINATE BANCARIE PER IL SALDO', { x: 56, y: totTop - 18, size: 8, font: fonts.sansBold, color: blue });
  drawText(page, 'Banca: [Nome Istituto Bancario]', { x: 56, y: totTop - 36, size: 9, font: fonts.sans, color: dark });
  drawText(page, 'IBAN: IT60 X054 2811 1010 0000 0123 456', { x: 56, y: totTop - 52, size: 9, font: fonts.mono, color: dark });
  drawText(page, 'Intestatario: [Nome Studio / Azienda S.r.l.]', { x: 56, y: totTop - 68, size: 9, font: fonts.sans, color: dark });
  drawText(page, 'Causale: Saldo Fattura FT-2026/042', { x: 56, y: totTop - 83, size: 8.5, font: fonts.sans, color: muted });

  page.drawLine({ start: { x: 44, y: 126 }, end: { x: 551, y: 126 }, thickness: 0.7, color: border });
  drawText(page, 'Note legali e condizioni:', { x: 44, y: 108, size: 8.5, font: fonts.sansBold, color: dark });
  drawText(
    page,
    'Copia di cortesia: il documento originale elettronico e stato trasmesso tramite Sistema di Interscambio (SdI).',
    { x: 44, y: 94, size: 8, font: fonts.sans, color: muted }
  );

  return doc.save();
}

/** 10. PREVENTIVO */
export async function buildPreventivo(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const fonts = await embedFonts(doc);
  const page = doc.addPage([PAGE_W, PAGE_H]);

  const violet = c(109, 40, 217);
  const dark = c(15, 23, 42);
  const muted = c(71, 85, 105);
  const border = c(221, 214, 254);

  page.drawRectangle({ x: 0, y: PAGE_H - 110, width: PAGE_W, height: 110, color: violet });
  drawText(page, 'PREVENTIVO COMMERCIALE', { x: 44, y: PAGE_H - 46, size: 20, font: fonts.sansBold, color: c(255, 255, 255) });
  drawText(page, 'Proposta economica personalizzata - Rif. PREV-2026/118', { x: 44, y: PAGE_H - 68, size: 10, font: fonts.sans, color: c(237, 233, 254) });
  drawText(page, 'Data: 15 Marzo 2026 | Validita: 30 giorni', { x: 44, y: PAGE_H - 86, size: 9, font: fonts.sansBold, color: c(255, 255, 255) });

  const infoTop = PAGE_H - 134;
  drawText(page, 'PROPOSTO DA:', { x: 44, y: infoTop, size: 8, font: fonts.sansBold, color: violet });
  drawText(page, '[Azienda Proponente S.r.l.]', { x: 44, y: infoTop - 16, size: 10.5, font: fonts.sansBold, color: dark });
  drawText(page, 'Via Giuseppe Garibaldi, 18 - 40124 Bologna', { x: 44, y: infoTop - 32, size: 9, font: fonts.sans, color: muted });
  drawText(page, 'Referente: [Nome Cognome] - Tel: +39 051 987654', { x: 44, y: infoTop - 46, size: 9, font: fonts.sans, color: muted });

  drawText(page, 'DESTINATO A:', { x: 318, y: infoTop, size: 8, font: fonts.sansBold, color: violet });
  drawText(page, '[Nome Cliente / Societa]', { x: 318, y: infoTop - 16, size: 10.5, font: fonts.sansBold, color: dark });
  drawText(page, 'Viale della Repubblica, 72 - 50129 Firenze', { x: 318, y: infoTop - 32, size: 9, font: fonts.sans, color: muted });
  drawText(page, 'Email: acquisti@clienteesempio.it', { x: 318, y: infoTop - 46, size: 9, font: fonts.sans, color: muted });

  const scopeTop = infoTop - 80;
  page.drawRectangle({ x: 44, y: scopeTop - 48, width: 507, height: 48, color: c(245, 243, 255), borderColor: border, borderWidth: 1 });
  drawText(page, 'OGGETTO DELL OFFERTA', { x: 56, y: scopeTop - 16, size: 8.5, font: fonts.sansBold, color: violet });
  drawText(
    page,
    'Progettazione identita visiva, impaginazione catalogo digitale e ottimizzazione flussi operativi chiavi in mano.',
    { x: 56, y: scopeTop - 33, size: 9.5, font: fonts.sans, color: dark }
  );

  const tTop = scopeTop - 70;
  page.drawRectangle({ x: 44, y: tTop - 24, width: 507, height: 24, color: c(30, 41, 59) });
  drawText(page, 'ATTIVITA INCLUSE', { x: 54, y: tTop - 15, size: 8.5, font: fonts.sansBold, color: c(255, 255, 255) });
  drawText(page, 'TEMPI STIMATI', { x: 335, y: tTop - 15, size: 8.5, font: fonts.sansBold, color: c(255, 255, 255) });
  drawText(page, 'IMPORTO NETTO', { x: 448, y: tTop - 15, size: 8.5, font: fonts.sansBold, color: c(255, 255, 255), align: 'right', maxWidth: 92 });

  const items = [
    ['1. Analisi requisiti e definizione architettura progetto', '3 giorni lav.', '€ 650,00'],
    ['2. Design interfaccia e materiali grafici coordinati', '7 giorni lav.', '€ 1.450,00'],
    ['3. Sviluppo tecnico, test qualita e consegna finale', '10 giorni lav.', '€ 1.900,00'],
    ['4. Garanzia correttiva e affiancamento post-lancio (60 gg)', 'Inclusa', '€ 0,00'],
  ];

  let cy = tTop - 24;
  items.forEach((it, idx) => {
    const rh = 34;
    if (idx % 2 === 1) page.drawRectangle({ x: 44, y: cy - rh, width: 507, height: rh, color: c(248, 250, 252) });
    page.drawLine({ start: { x: 44, y: cy - rh }, end: { x: 551, y: cy - rh }, thickness: 0.6, color: c(226, 232, 240) });
    drawText(page, it[0], { x: 54, y: cy - 20, size: 9.5, font: fonts.sans, color: dark });
    drawText(page, it[1], { x: 335, y: cy - 20, size: 9, font: fonts.sans, color: muted });
    drawText(page, it[2], { x: 448, y: cy - 20, size: 9.5, font: fonts.sansBold, color: dark, align: 'right', maxWidth: 92 });
    cy -= rh;
  });

  const sumTop = cy - 20;
  drawText(page, 'Totale lordo prestazioni:', { x: 330, y: sumTop - 16, size: 9.5, font: fonts.sans, color: muted });
  drawText(page, '€ 4.000,00', { x: 448, y: sumTop - 16, size: 9.5, font: fonts.sansBold, color: dark, align: 'right', maxWidth: 92 });
  drawText(page, 'Sconto dedicato cliente (-10%):', { x: 330, y: sumTop - 34, size: 9.5, font: fonts.sans, color: violet });
  drawText(page, '- € 400,00', { x: 448, y: sumTop - 34, size: 9.5, font: fonts.sansBold, color: violet, align: 'right', maxWidth: 92 });

  page.drawRectangle({ x: 320, y: sumTop - 74, width: 231, height: 30, color: violet });
  drawText(page, 'TOTALE PROPOSTA (IVA esc.)', { x: 330, y: sumTop - 62, size: 9, font: fonts.sansBold, color: c(255, 255, 255) });
  drawText(page, '€ 3.600,00', { x: 452, y: sumTop - 62, size: 11, font: fonts.sansBold, color: c(255, 255, 255), align: 'right', maxWidth: 88 });

  const accTop = 198;
  page.drawRectangle({ x: 44, y: 66, width: 507, height: accTop - 66, color: c(255, 255, 255), borderColor: c(203, 213, 225), borderWidth: 1 });
  drawText(page, 'CONDIZIONI COMMERCIALI E ACCETTAZIONE', { x: 56, y: accTop - 20, size: 8.5, font: fonts.sansBold, color: violet });
  drawText(page, 'Pagamento: 40% alla conferma d ordine, 60% alla consegna finale concordata.', { x: 56, y: accTop - 38, size: 9, font: fonts.sans, color: dark });

  drawCheckbox(page, 56, accTop - 62, false, violet);
  drawText(page, 'Accetto integralmente la presente proposta economica e le relative condizioni.', { x: 72, y: accTop - 60, size: 9, font: fonts.sans, color: dark });

  drawText(page, 'Luogo e Data: ________________________', { x: 56, y: 92, size: 9, font: fonts.sans, color: muted });
  drawText(page, 'Timbro e Firma per Accettazione: ________________________', { x: 278, y: 92, size: 9, font: fonts.sans, color: muted });

  return doc.save();
}

/** 11. RICEVUTA PER PRESTAZIONE OCCASIONALE */
export async function buildRicevutaOccasionale(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const fonts = await embedFonts(doc);
  const page = doc.addPage([PAGE_W, PAGE_H]);

  const amber = c(180, 83, 9);
  const dark = c(15, 23, 42);
  const muted = c(71, 85, 105);
  const border = c(203, 213, 225);

  page.drawRectangle({ x: 44, y: PAGE_H - 92, width: 507, height: 50, color: amber });
  drawText(page, 'RICEVUTA PER PRESTAZIONE OCCASIONALE', { x: 58, y: PAGE_H - 64, size: 14, font: fonts.sansBold, color: c(255, 255, 255) });
  drawText(page, 'Ricevuta N. 03/2026 | Data: 15/03/2026', { x: 350, y: PAGE_H - 64, size: 9.2, font: fonts.sansBold, color: c(254, 243, 199), align: 'right', maxWidth: 186 });

  const top = PAGE_H - 114;
  page.drawRectangle({ x: 44, y: top - 88, width: 246, height: 88, color: c(248, 250, 252), borderColor: border, borderWidth: 1 });
  drawText(page, 'PRESTATORE (RICEVENTE)', { x: 56, y: top - 16, size: 8, font: fonts.sansBold, color: amber });
  drawText(page, '[Nome Cognome Prestatore]', { x: 56, y: top - 34, size: 10, font: fonts.sansBold, color: dark });
  drawText(page, 'Residente in [Via, CAP Citta]', { x: 56, y: top - 50, size: 9, font: fonts.sans, color: muted });
  drawText(page, 'Codice Fiscale: [RSSMRA85M01H501Z]', { x: 56, y: top - 66, size: 9, font: fonts.mono, color: dark });

  page.drawRectangle({ x: 305, y: top - 88, width: 246, height: 88, color: c(248, 250, 252), borderColor: border, borderWidth: 1 });
  drawText(page, 'COMMITTENTE (PAGANTE)', { x: 317, y: top - 16, size: 8, font: fonts.sansBold, color: amber });
  drawText(page, '[Ragione Sociale Committente S.r.l.]', { x: 317, y: top - 34, size: 10, font: fonts.sansBold, color: dark });
  drawText(page, 'Sede in [Via, CAP Citta]', { x: 317, y: top - 50, size: 9, font: fonts.sans, color: muted });
  drawText(page, 'P.IVA / C.F.: [01234567890]', { x: 317, y: top - 66, size: 9, font: fonts.mono, color: dark });

  let y = top - 120;
  drawText(page, 'DESCRIZIONE DELLA PRESTAZIONE SVOLTA', { x: 44, y, size: 9, font: fonts.sansBold, color: amber });
  y -= 10;
  page.drawRectangle({ x: 44, y: y - 62, width: 507, height: 62, color: c(255, 255, 255), borderColor: border, borderWidth: 1 });
  drawText(page, 'Il/La sottoscritto/a dichiara di ricevere la somma sotto indicata a titolo di compenso per attivita', { x: 56, y: y - 22, size: 9.5, font: fonts.sans, color: dark });
  drawText(page, 'di lavoro autonomo occasionale: [consulenza editoriale / supporto evento / elaborazione grafica].', { x: 56, y: y - 40, size: 9.5, font: fonts.sans, color: dark });

  y -= 92;
  page.drawRectangle({ x: 44, y: y - 102, width: 507, height: 102, color: c(248, 250, 252), borderColor: border, borderWidth: 1 });
  drawText(page, 'Compenso lordo concordato', { x: 58, y: y - 24, size: 10, font: fonts.sans, color: dark });
  drawText(page, '€ 1.000,00', { x: 440, y: y - 24, size: 10, font: fonts.sansBold, color: dark, align: 'right', maxWidth: 96 });

  drawText(page, 'Ritenuta d acconto IRPEF (20% art. 25 DPR 600/73)', { x: 58, y: y - 48, size: 10, font: fonts.sans, color: muted });
  drawText(page, '- € 200,00', { x: 440, y: y - 48, size: 10, font: fonts.sansBold, color: amber, align: 'right', maxWidth: 96 });

  page.drawRectangle({ x: 44, y: y - 102, width: 507, height: 34, color: amber });
  drawText(page, 'IMPORTO NETTO CORRISPOSTO', { x: 58, y: y - 89, size: 10.5, font: fonts.sansBold, color: c(255, 255, 255) });
  drawText(page, '€ 800,00', { x: 440, y: y - 89, size: 12, font: fonts.sansBold, color: c(255, 255, 255), align: 'right', maxWidth: 96 });

  y -= 136;
  drawText(page, 'DICHIARAZIONE FISCALE', { x: 44, y, size: 9, font: fonts.sansBold, color: amber });
  drawText(page, '- Prestazione di carattere meramente occasionale ai sensi dell art. 67, comma 1, lett. l) del TUIR.', { x: 44, y: y - 18, size: 9, font: fonts.sans, color: muted });
  drawText(page, '- Esente IVA per carenza del presupposto soggettivo ai sensi dell art. 5 DPR 633/72.', { x: 44, y: y - 34, size: 9, font: fonts.sans, color: muted });
  drawText(page, '- Reddito complessivo annuo da lavoro autonomo occasionale inferiore al limite di EUR 5.000.', { x: 44, y: y - 50, size: 9, font: fonts.sans, color: muted });

  drawText(page, 'IBAN per accredito: IT60 X054 2811 1010 0000 0123 456', { x: 44, y: 122, size: 9.5, font: fonts.mono, color: dark });
  drawText(page, 'Luogo e Data: ______________________', { x: 44, y: 80, size: 9.5, font: fonts.sans, color: dark });
  drawText(page, 'Firma del Prestatore: ______________________________', { x: 278, y: 80, size: 9.5, font: fonts.sans, color: dark });

  return doc.save();
}

/** 12. BONIFICO PARLANTE (Agevolazioni Fiscali) */
export async function buildBonificoParlante(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const fonts = await embedFonts(doc);
  const page = doc.addPage([PAGE_W, PAGE_H]);

  const sky = c(3, 105, 161);
  const dark = c(15, 23, 42);
  const muted = c(71, 85, 105);
  const border = c(186, 230, 253);

  page.drawRectangle({ x: 44, y: PAGE_H - 92, width: 507, height: 50, color: sky });
  drawText(page, 'MODULO GUIDA BONIFICO PARLANTE', { x: 58, y: PAGE_H - 63, size: 15, font: fonts.sansBold, color: c(255, 255, 255) });
  drawText(page, 'Prospetto dati obbligatori per detrazioni fiscali (Ristrutturazione / Ecobonus / Bonus Mobili)', {
    x: 58,
    y: PAGE_H - 80,
    size: 8.5,
    font: fonts.sans,
    color: c(224, 242, 254),
  });

  let y = PAGE_H - 116;
  drawText(page, '1. TIPOLOGIA DI AGEVOLAZIONE FISCALE SELEZIONATA', { x: 44, y, size: 9.5, font: fonts.sansBold, color: sky });
  y -= 18;
  drawCheckbox(page, 48, y - 1, true, sky, 9);
  drawText(page, 'Ristrutturazione edilizia (art. 16-bis TUIR)', { x: 63, y, size: 9, font: fonts.sansBold, color: dark });
  drawCheckbox(page, 290, y - 1, false, sky, 9);
  drawText(page, 'Riqualificazione energetica (Ecobonus)', { x: 305, y, size: 9, font: fonts.sans, color: dark });
  y -= 20;
  drawCheckbox(page, 48, y - 1, false, sky, 9);
  drawText(page, 'Bonus Mobili ed Elettrodomestici', { x: 63, y, size: 9, font: fonts.sans, color: dark });
  drawCheckbox(page, 290, y - 1, false, sky, 9);
  drawText(page, 'Abbattimento barriere architettoniche', { x: 305, y, size: 9, font: fonts.sans, color: dark });

  y -= 28;
  page.drawRectangle({ x: 44, y: y - 92, width: 246, height: 92, color: c(248, 250, 252), borderColor: c(203, 213, 225), borderWidth: 1 });
  drawText(page, '2. ORDINANTE (CHI BENEFICIA DETRAZIONE)', { x: 54, y: y - 16, size: 8, font: fonts.sansBold, color: sky });
  drawText(page, 'Nome Cognome: [Mario Rossi]', { x: 54, y: y - 34, size: 9.2, font: fonts.sansBold, color: dark });
  drawText(page, 'C.F. Ordinante: [RSSMRA80A01H501Z]', { x: 54, y: y - 50, size: 9, font: fonts.mono, color: dark });
  drawText(page, 'Comproprietario (event.): [________________]', { x: 54, y: y - 66, size: 8.5, font: fonts.sans, color: muted });
  drawText(page, 'IBAN addebito: [IT00 ____ ____ ____ ____]', { x: 54, y: y - 81, size: 8.2, font: fonts.mono, color: muted });

  page.drawRectangle({ x: 305, y: y - 92, width: 246, height: 92, color: c(248, 250, 252), borderColor: c(203, 213, 225), borderWidth: 1 });
  drawText(page, '3. BENEFICIARIO (IMPRESA / FORNITORE)', { x: 315, y: y - 16, size: 8, font: fonts.sansBold, color: sky });
  drawText(page, 'Ragione Sociale: [Impresa Edile Alfa S.r.l.]', { x: 315, y: y - 34, size: 9.2, font: fonts.sansBold, color: dark });
  drawText(page, 'P.IVA / C.F.: [01234567890]', { x: 315, y: y - 50, size: 9, font: fonts.mono, color: dark });
  drawText(page, 'IBAN accredito: [IT60 X054 2811 1010 0000 0123 456]', { x: 315, y: y - 66, size: 8.2, font: fonts.mono, color: dark });
  drawText(page, 'Importo bonifico: € [4.880,00]', { x: 315, y: y - 81, size: 9, font: fonts.sansBold, color: sky });

  y -= 118;
  page.drawRectangle({ x: 44, y: y - 94, width: 507, height: 94, color: c(240, 249, 255), borderColor: border, borderWidth: 1 });
  drawText(page, '4. CAUSALE OBBLIGATORIA DA COPIARE NEL CAMPO CAUSALE DEL BONIFICO', { x: 56, y: y - 18, size: 8.5, font: fonts.sansBold, color: sky });
  drawText(
    page,
    '"Bonifico relativo a lavori edilizi che danno diritto alla detrazione prevista dall art. 16-bis del D.P.R. 917/1986.',
    { x: 56, y: y - 38, size: 9.2, font: fonts.sansBold, color: dark }
  );
  drawText(
    page,
    'Pagamento fattura n. [FT-2026/15] del [10/03/2026] a favore di [Impresa Edile Alfa S.r.l. - P.IVA 01234567890].',
    { x: 56, y: y - 56, size: 9.2, font: fonts.sans, color: dark }
  );
  drawText(
    page,
    'Beneficiario detrazione: [Mario Rossi - Codice Fiscale RSSMRA80A01H501Z]."',
    { x: 56, y: y - 74, size: 9.2, font: fonts.sans, color: dark }
  );

  y -= 122;
  drawText(page, '5. RIEPILOGO FATTURA DI RIFERIMENTO & CHECKLIST SPORTELLO / HOME BANKING', { x: 44, y, size: 9.2, font: fonts.sansBold, color: sky });
  y -= 18;
  drawText(page, 'Numero Fattura: [FT-2026/15]   |   Data Fattura: [10/03/2026]   |   Data Bonifico: [15/03/2026]', { x: 48, y, size: 9, font: fonts.sans, color: dark });
  y -= 24;
  drawCheckbox(page, 48, y - 1, true, sky, 8.5);
  drawText(page, 'Selezionata l apposita funzione "Bonifico per detrazioni fiscali / agevolazioni" (non bonifico ordinario SEPA).', { x: 63, y, size: 8.8, font: fonts.sans, color: muted });
  y -= 18;
  drawCheckbox(page, 48, y - 1, false, sky, 8.5);
  drawText(page, 'Verificata corrispondenza esatta tra Codice Fiscale ordinante, P.IVA beneficiario e importo fattura.', { x: 63, y, size: 8.8, font: fonts.sans, color: muted });
  y -= 18;
  drawCheckbox(page, 48, y - 1, false, sky, 8.5);
  drawText(page, 'Conservare ricevuta del bonifico eseguito insieme alla fattura per la dichiarazione dei redditi (730 / PF).', { x: 63, y, size: 8.8, font: fonts.sans, color: muted });

  drawText(page, 'Documento riepilogativo personale modificabile con Hi.PDF - Modelli.PDF', { x: 44, y: 46, size: 8, font: fonts.sans, color: muted });

  return doc.save();
}

/** 13. ORGANIGRAMMA AZIENDALE (Gerarchia Vettoriale) */
export async function buildOrganigrammaAziendale(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const fonts = await embedFonts(doc);
  const page = doc.addPage([PAGE_W, PAGE_H]);

  const indigo = c(67, 56, 202);
  const dark = c(15, 23, 42);
  const muted = c(71, 85, 105);
  const lineCol = c(148, 163, 184);

  // Header
  page.drawRectangle({ x: 36, y: PAGE_H - 84, width: 523, height: 48, color: indigo });
  drawText(page, 'ORGANIGRAMMA AZIENDALE', { x: 50, y: PAGE_H - 57, size: 16, font: fonts.sansBold, color: c(255, 255, 255) });
  drawText(page, '[Nome Azienda S.p.A.] - Anno 2026', { x: 340, y: PAGE_H - 57, size: 9.5, font: fonts.sansBold, color: c(224, 231, 255), align: 'right', maxWidth: 205 });

  // Helper to draw org node box
  const drawNode = (
    x: number,
    yTop: number,
    w: number,
    h: number,
    role: string,
    person: string,
    fill = c(248, 250, 252),
    accent = indigo,
    isTop = false
  ) => {
    page.drawRectangle({
      x,
      y: yTop - h,
      width: w,
      height: h,
      color: fill,
      borderColor: accent,
      borderWidth: isTop ? 1.5 : 1,
    });
    page.drawRectangle({ x, y: yTop - 4, width: w, height: 4, color: accent });
    drawText(page, role, {
      x: x + 6,
      y: yTop - 19,
      size: isTop ? 9.5 : 8.2,
      font: fonts.sansBold,
      color: isTop ? c(255, 255, 255) : accent,
      align: 'center',
      maxWidth: w - 12,
    });
    drawText(page, person, {
      x: x + 6,
      y: yTop - 34,
      size: isTop ? 9.5 : 8,
      font: fonts.sans,
      color: isTop ? c(224, 231, 255) : dark,
      align: 'center',
      maxWidth: w - 12,
    });
  };

  // Level 1: Direzione Generale / CEO
  const ceoX = 197;
  const ceoW = 200;
  const ceoTop = PAGE_H - 120;
  const ceoH = 48;
  drawNode(ceoX, ceoTop, ceoW, ceoH, 'DIREZIONE GENERALE / CEO', '[Dott. Marco Rossi]', dark, indigo, true);

  // Level 1.5: Staff / Assistenza / Legal
  const staffTop = ceoTop - 68;
  drawNode(388, staffTop, 162, 42, 'Staff & Legal / Compliance', '[Avv. Elena Conti]', c(241, 245, 249), c(100, 116, 139));
  page.drawLine({ start: { x: 297, y: ceoTop - ceoH }, end: { x: 297, y: ceoTop - 118 }, thickness: 1.3, color: lineCol });
  page.drawLine({ start: { x: 297, y: staffTop - 21 }, end: { x: 388, y: staffTop - 21 }, thickness: 1.1, color: lineCol, dashArray: [3, 3] });

  // Horizontal Bus at y = ceoTop - 118
  const busY = ceoTop - 118;
  const deptCols = [
    { x: 36, role: 'OPERAZIONI', head: '[L. Bianchi]', color: c(37, 99, 235), teams: ['Logistica & Acquisti', 'Qualita & Processi', 'Customer Care'] },
    { x: 169, role: 'AMMINISTRAZIONE', head: '[A. Verdi]', color: c(15, 118, 110), teams: ['Contabilita & Bilancio', 'Controllo Gestione', 'Risorse Umane (HR)'] },
    { x: 302, role: 'COMMERCIALE', head: '[S. Moretti]', color: c(109, 40, 217), teams: ['Vendite Italia / Estero', 'Marketing & Brand', 'Partnership B2B'] },
    { x: 435, role: 'IT & PRODOTTO', head: '[F. Gallo]', color: c(180, 83, 9), teams: ['Sviluppo Software', 'Infrastruttura Cloud', 'Design UX / UI'] },
  ];
  const cardW = 122;

  page.drawLine({ start: { x: deptCols[0].x + cardW / 2, y: busY }, end: { x: deptCols[3].x + cardW / 2, y: busY }, thickness: 1.3, color: lineCol });

  const deptTop = busY - 24;
  deptCols.forEach((col) => {
    const cx = col.x + cardW / 2;
    page.drawLine({ start: { x: cx, y: busY }, end: { x: cx, y: deptTop }, thickness: 1.2, color: lineCol });
    drawNode(col.x, deptTop, cardW, 48, col.role, col.head, c(248, 250, 252), col.color);

    // Sub-teams vertical trunk
    let ty = deptTop - 72;
    page.drawLine({ start: { x: col.x + 10, y: deptTop - 48 }, end: { x: col.x + 10, y: ty - 2 * 58 - 22 }, thickness: 1, color: lineCol });
    col.teams.forEach((teamName, idx) => {
      const boxY = ty - idx * 58;
      page.drawLine({ start: { x: col.x + 10, y: boxY - 21 }, end: { x: col.x + 20, y: boxY - 21 }, thickness: 1, color: lineCol });
      page.drawRectangle({
        x: col.x + 20,
        y: boxY - 42,
        width: cardW - 20,
        height: 42,
        color: c(255, 255, 255),
        borderColor: c(203, 213, 225),
        borderWidth: 0.9,
      });
      drawText(page, teamName, { x: col.x + 26, y: boxY - 17, size: 7.6, font: fonts.sansBold, color: dark });
      drawText(page, '[Referente Team]', { x: col.x + 26, y: boxY - 31, size: 7.2, font: fonts.sans, color: muted });
    });
  });

  // Legend / Footer note
  page.drawRectangle({ x: 36, y: 48, width: 523, height: 48, color: c(248, 250, 252), borderColor: c(203, 213, 225), borderWidth: 0.8 });
  drawText(page, 'NOTE STRUTTURA ORGANIZZATIVA', { x: 48, y: 80, size: 8, font: fonts.sansBold, color: indigo });
  drawText(
    page,
    'Totale collaboratori: [42] | Revisione: [Q1 2026]. Tutti i nomi, ruoli e team sono direttamente modificabili in Edita.PDF.',
    { x: 48, y: 62, size: 8.5, font: fonts.sans, color: muted }
  );

  return doc.save();
}

/** 14. COMUNICATO STAMPA */
export async function buildComunicatoStampa(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const fonts = await embedFonts(doc);
  const page = doc.addPage([PAGE_W, PAGE_H]);

  const dark = c(15, 23, 42);
  const muted = c(71, 85, 105);
  const accent = c(37, 99, 235);

  page.drawRectangle({ x: 48, y: PAGE_H - 72, width: 136, height: 22, color: dark });
  drawText(page, 'COMUNICATO STAMPA', { x: 54, y: PAGE_H - 64, size: 9, font: fonts.sansBold, color: c(255, 255, 255), align: 'center', maxWidth: 124 });
  drawText(page, 'RILASCIO IMMEDIATO  |  15 Marzo 2026', { x: 260, y: PAGE_H - 64, size: 8.8, font: fonts.sansBold, color: accent, align: 'right', maxWidth: 287 });
  page.drawLine({ start: { x: 48, y: PAGE_H - 82 }, end: { x: PAGE_W - 48, y: PAGE_H - 82 }, thickness: 1.5, color: dark });

  let y = PAGE_H - 118;
  drawText(page, '[Titolo Principale d Impatto: Nuova Iniziativa o Lancio Prodotto Aziendale]', { x: 48, y, size: 16, font: fonts.sansBold, color: dark });
  y -= 24;
  drawText(page, '[Sottotitolo descrittivo che riassume in una frase il valore della notizia per stampa e mercato]', {
    x: 48,
    y,
    size: 10.5,
    font: fonts.serif,
    color: muted,
  });

  y -= 34;
  const body = [
    'MILANO, 15 Marzo 2026 - [Nome Azienda S.r.l.], realta leader nel settore [settore di riferimento], annuncia oggi',
    'ufficialmente il lancio di [nome progetto / iniziativa / servizio], pensato per offrire a clienti e partner',
    'un esperienza ancora piu rapida, sostenibile e accessibile su tutto il territorio nazionale.',
    '',
    'L iniziativa nasce da un investimento strategico avviato negli ultimi 12 mesi e risponde alla crescente domanda',
    'di soluzioni digitali affidabili, riducendo i tempi operativi medi del [35%] fin dal primo trimestre di adozione.',
  ];
  for (const line of body) {
    if (line) drawText(page, line, { x: 48, y, size: 10.2, font: fonts.serif, color: dark });
    y -= 16;
  }

  y -= 16;
  page.drawRectangle({ x: 48, y: y - 72, width: PAGE_W - 96, height: 72, color: c(241, 245, 249) });
  page.drawRectangle({ x: 48, y: y - 72, width: 4, height: 72, color: accent });
  drawText(
    page,
    '"Questo traguardo rappresenta un passo decisivo nella nostra strategia di crescita: mettiamo al centro',
    { x: 64, y: y - 22, size: 10, font: fonts.serifBold, color: dark }
  );
  drawText(
    page,
    'qualita, trasparenza e innovazione concreta al servizio delle persone."',
    { x: 64, y: y - 38, size: 10, font: fonts.serifBold, color: dark }
  );
  drawText(page, '- [Nome Cognome], CEO & Founder di [Nome Azienda]', { x: 64, y: y - 58, size: 9, font: fonts.sansBold, color: accent });

  y -= 104;
  drawText(page, 'Disponibilita e prossimi appuntamenti', { x: 48, y, size: 11, font: fonts.sansBold, color: dark });
  y -= 18;
  drawText(page, 'Il servizio sara attivo a partire dal [01 Aprile 2026]. Maggiori dettagli e materiale fotografico ad alta', { x: 48, y, size: 10, font: fonts.serif, color: dark });
  y -= 16;
  drawText(page, 'risoluzione sono disponibili nella sala stampa ufficiale sul sito [www.aziendaesempio.it/press].', { x: 48, y, size: 10, font: fonts.serif, color: dark });

  y -= 36;
  page.drawLine({ start: { x: 48, y }, end: { x: PAGE_W - 48, y }, thickness: 0.7, color: c(203, 213, 225) });
  y -= 20;
  drawText(page, 'CHI SIAMO ([NOME AZIENDA])', { x: 48, y, size: 9, font: fonts.sansBold, color: dark });
  y -= 15;
  drawText(
    page,
    'Fondata nel [2018] a [Milano], [Nome Azienda] sviluppa soluzioni innovative per [descrizione breve in 2 righe].',
    { x: 48, y, size: 9, font: fonts.sans, color: muted }
  );

  page.drawRectangle({ x: 48, y: 48, width: PAGE_W - 96, height: 64, color: c(248, 250, 252), borderColor: c(203, 213, 225), borderWidth: 0.8 });
  drawText(page, 'CONTATTI UFFICIO STAMPA', { x: 60, y: 94, size: 8.5, font: fonts.sansBold, color: accent });
  drawText(page, 'Referente Media: [Nome Cognome]  |  Email: press@aziendaesempio.it', { x: 60, y: 76, size: 9, font: fonts.sans, color: dark });
  drawText(page, 'Telefono diretto: +39 02 1234567  |  Sito web: www.aziendaesempio.it', { x: 60, y: 60, size: 9, font: fonts.sans, color: muted });

  return doc.save();
}

/** 15. LETTERA DI DIMISSIONI VOLONTARIE */
export async function buildLetteraDimissioni(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const fonts = await embedFonts(doc);
  const page = doc.addPage([PAGE_W, PAGE_H]);

  const slate = c(51, 65, 85);
  const dark = c(15, 23, 42);
  const muted = c(71, 85, 105);

  drawText(page, 'COMUNICAZIONE DI DIMISSIONI VOLONTARIE', { x: 48, y: PAGE_H - 54, size: 15, font: fonts.sansBold, color: dark });
  page.drawLine({ start: { x: 48, y: PAGE_H - 64 }, end: { x: PAGE_W - 48, y: PAGE_H - 64 }, thickness: 1.5, color: slate });

  // Sender & Recipient
  drawText(page, 'MITTENTE (LAVORATORE)', { x: 48, y: PAGE_H - 94, size: 8, font: fonts.sansBold, color: slate });
  drawText(page, '[Nome e Cognome Dipendente]', { x: 48, y: PAGE_H - 110, size: 10, font: fonts.sansBold, color: dark });
  drawText(page, '[Via, CAP Citta] | C.F.: [________________]', { x: 48, y: PAGE_H - 126, size: 9, font: fonts.sans, color: muted });
  drawText(page, 'Qualifica / Livello: [Impiegato - CCNL Commercio]', { x: 48, y: PAGE_H - 140, size: 9, font: fonts.sans, color: muted });

  drawText(page, 'Spett.le Azienda / Datore di Lavoro', { x: 325, y: PAGE_H - 94, size: 8.5, font: fonts.sansBold, color: slate });
  drawText(page, '[Ragione Sociale Azienda S.r.l.]', { x: 325, y: PAGE_H - 110, size: 10, font: fonts.sansBold, color: dark });
  drawText(page, 'Alla c.a. Ufficio Risorse Umane / Direzione', { x: 325, y: PAGE_H - 126, size: 9, font: fonts.sans, color: dark });
  drawText(page, '[Via, CAP Citta (PR)]', { x: 325, y: PAGE_H - 140, size: 9, font: fonts.sans, color: muted });

  drawText(page, '[Citta], [15 Marzo 2026]', { x: 48, y: PAGE_H - 180, size: 10, font: fonts.serif, color: dark });

  page.drawRectangle({ x: 48, y: PAGE_H - 224, width: PAGE_W - 96, height: 28, color: c(241, 245, 249) });
  drawText(page, 'Oggetto: Dimissioni volontarie dal rapporto di lavoro subordinato', { x: 58, y: PAGE_H - 214, size: 10, font: fonts.sansBold, color: dark });

  let y = PAGE_H - 260;
  const paras = [
    'Gentili Signori / Egregio Direttore,',
    '',
    'con la presente comunico formalmente la mia volonta di recedere dal contratto di lavoro in essere con la',
    'Vostra Societa, instaurato in data [01/06/2023], presentando le mie dimissioni volontarie.',
    '',
    'Nel pieno rispetto dei termini di preavviso previsti dal CCNL [Commercio / Metalmeccanico] vigente pari',
    'a [20 giorni di calendario], il mio ultimo giorno di servizio effettivo sara il [04 Aprile 2026]',
    '(data di decorrenza delle dimissioni dal [05 Aprile 2026]).',
    '',
    'Provvedero contestualmente a trasmettere la comunicazione telematica obbligatoria tramite il portale',
    'ministeriale INPS / ClicLavoro ai sensi dell art. 26 del D.Lgs. 151/2015, nei casi previsti dalla legge.',
    '',
    'Ringrazio per l opportunita di crescita professionale e la collaborazione ricevuta durante il periodo',
    'trascorso in azienda, restando disponibile per un ordinato passaggio di consegne.',
  ];
  for (const p of paras) {
    if (p) drawText(page, p, { x: 48, y, size: 10.2, font: fonts.serif, color: dark });
    y -= 17;
  }

  page.drawRectangle({ x: 48, y: 170, width: PAGE_W - 96, height: 48, color: c(254, 243, 199), borderColor: c(217, 119, 6), borderWidth: 0.7 });
  drawText(page, 'PROMEMORIA TELEMATICO: Salvo periodo di prova o categorie esenti, le dimissioni vanno inviate anche', { x: 58, y: 201, size: 8.5, font: fonts.sansBold, color: c(146, 64, 14) });
  drawText(page, 'tramite procedura online sul sito del Ministero del Lavoro / INPS (SPID/CIE) o tramite Patronato.', { x: 58, y: 185, size: 8.5, font: fonts.sans, color: c(146, 64, 14) });

  drawText(page, 'Distinti saluti,', { x: 48, y: 132, size: 10, font: fonts.serif, color: dark });
  drawText(page, 'Firma del Lavoratore: ______________________', { x: 48, y: 84, size: 9.5, font: fonts.sansBold, color: dark });
  drawText(page, 'Per ricevuta Azienda (Data e Firma): ______________________', { x: 292, y: 84, size: 9.2, font: fonts.sans, color: muted });

  return doc.save();
}

/** 16. LETTERA FORMALE */
export async function buildLetteraFormale(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const fonts = await embedFonts(doc);
  const page = doc.addPage([PAGE_W, PAGE_H]);

  const dark = c(15, 23, 42);
  const muted = c(71, 85, 105);
  const accent = c(29, 78, 216);

  page.drawRectangle({ x: 48, y: PAGE_H - 64, width: 6, height: 42, color: accent });
  drawText(page, '[NOME AZIENDA / MITTENTE]', { x: 64, y: PAGE_H - 36, size: 13.5, font: fonts.sansBold, color: dark });
  drawText(page, 'Via Nazionale, 54 - 00184 Roma (RM)  |  Tel. +39 06 5550192  |  info@aziendaesempio.it', {
    x: 64,
    y: PAGE_H - 54,
    size: 8.5,
    font: fonts.sans,
    color: muted,
  });

  drawText(page, 'Roma, 15 Marzo 2026', { x: 48, y: PAGE_H - 110, size: 10, font: fonts.serif, color: muted });

  drawText(page, 'Spett.le', { x: 330, y: PAGE_H - 128, size: 10, font: fonts.serif, color: dark });
  drawText(page, '[Societa / Ente / Destinatario]', { x: 330, y: PAGE_H - 144, size: 10.5, font: fonts.serifBold, color: dark });
  drawText(page, 'Alla c.a. di [Nome e Qualifica]', { x: 330, y: PAGE_H - 160, size: 10, font: fonts.serif, color: dark });
  drawText(page, '[Indirizzo completo destinatario]', { x: 330, y: PAGE_H - 176, size: 10, font: fonts.serif, color: muted });

  page.drawRectangle({ x: 48, y: PAGE_H - 236, width: PAGE_W - 96, height: 32, color: c(241, 245, 249) });
  drawText(page, 'Oggetto: [Comunicazione ufficiale / Richiesta formale di aggiornamento]', { x: 58, y: PAGE_H - 224, size: 10, font: fonts.sansBold, color: dark });

  let y = PAGE_H - 274;
  const lines = [
    'Gentile [Nome Destinatario],',
    '',
    'con la presente desideriamo ringraziarVi per la fiducia accordataci nel corso dell ultimo anno e',
    'condividere gli aggiornamenti operativi previsti per il prossimo trimestre.',
    '',
    'A partire dal [01 Aprile 2026], i nostri uffici saranno operativi con il nuovo canale dedicato di',
    'assistenza prioritaria, garantendo tempi di risposta ridotti e reportistica mensile dettagliata.',
    '',
    'Restiamo a completa disposizione per concordare un incontro di approfondimento nelle modalita che',
    'riterrete piu opportune, telefonicamente oppure tramite videoconferenza.',
    '',
    'Con i piu cordiali saluti,',
  ];

  for (const line of lines) {
    if (line) drawText(page, line, { x: 48, y, size: 10.5, font: fonts.serif, color: dark });
    y -= 18;
  }

  y -= 22;
  drawText(page, '[Nome Cognome]', { x: 48, y, size: 10.5, font: fonts.sansBold, color: dark });
  drawText(page, '[Qualifica / Direzione]', { x: 48, y: y - 16, size: 9.5, font: fonts.sans, color: muted });

  page.drawLine({ start: { x: 48, y: 66 }, end: { x: PAGE_W - 48, y: 66 }, thickness: 0.6, color: c(203, 213, 225) });
  drawText(page, 'P.IVA 01234567890 - PEC: pec@aziendaesempio.it - www.aziendaesempio.it', { x: 48, y: 48, size: 8, font: fonts.sans, color: muted });

  return doc.save();
}

/** 17. MODULO DISDETTA CONTRATTO INTERNET */
export async function buildModuloDisdettaInternet(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const fonts = await embedFonts(doc);
  const page = doc.addPage([PAGE_W, PAGE_H]);

  const red = c(220, 38, 38);
  const dark = c(15, 23, 42);
  const muted = c(71, 85, 105);
  const border = c(203, 213, 225);

  page.drawRectangle({ x: 44, y: PAGE_H - 92, width: 507, height: 50, color: red });
  drawText(page, 'MODULO DISDETTA CONTRATTO INTERNET & TELEFONO', { x: 56, y: PAGE_H - 63, size: 14, font: fonts.sansBold, color: c(255, 255, 255) });
  drawText(page, 'Comunicazione di recesso / cessazione utenza fissa, fibra o ADSL (Raccomandata A/R o PEC)', {
    x: 56,
    y: PAGE_H - 80,
    size: 8.5,
    font: fonts.sans,
    color: c(254, 226, 226),
  });

  let y = PAGE_H - 116;
  drawText(page, 'Spett.le Operatore: [Fastweb S.p.A. / TIM / Vodafone / WindTre - Servizio Clienti]', { x: 44, y, size: 9.8, font: fonts.sansBold, color: dark });
  drawText(page, 'Indirizzo PEC o Raccomandata A/R: [casella.pec@operatore.it / Casella Postale n. ___]', { x: 44, y: y - 16, size: 9, font: fonts.sans, color: muted });

  y -= 40;
  page.drawRectangle({ x: 44, y: y - 96, width: 507, height: 96, color: c(248, 250, 252), borderColor: border, borderWidth: 1 });
  drawText(page, 'DATI DELL INTESTATARIO DEL CONTRATTO', { x: 56, y: y - 16, size: 8.5, font: fonts.sansBold, color: red });
  drawText(page, 'Nome e Cognome / Ragione Sociale: [Mario Rossi]', { x: 56, y: y - 34, size: 9.5, font: fonts.sansBold, color: dark });
  drawText(page, 'Codice Fiscale / P.IVA: [RSSMRA80A01H501Z]   |   Tel. contatto: [+39 333 1234567]', { x: 56, y: y - 52, size: 9, font: fonts.sans, color: dark });
  drawText(page, 'Indirizzo fornitura linea: [Via Roma, 12 - 20121 Milano (MI)]', { x: 56, y: y - 68, size: 9, font: fonts.sans, color: dark });
  drawText(page, 'Codice Cliente: [12345678]   |   Numero Linea / Codice Migrazione: [02________ / OLO________]', { x: 56, y: y - 84, size: 8.8, font: fonts.mono, color: muted });

  y -= 122;
  drawText(page, 'OGGETTO DELLA RICHIESTA (barrare l opzione desiderata)', { x: 44, y, size: 9.5, font: fonts.sansBold, color: red });
  y -= 20;
  drawCheckbox(page, 48, y - 1, true, red, 9.5);
  drawText(page, 'Disdetta definitiva del contratto con cessazione della linea entro 30 giorni dal ricevimento.', { x: 64, y, size: 9.2, font: fonts.sansBold, color: dark });
  y -= 22;
  drawCheckbox(page, 48, y - 1, false, red, 9.5);
  drawText(page, 'Recesso immediato per modifica unilaterale delle condizioni contrattuali (senza penali).', { x: 64, y, size: 9.2, font: fonts.sans, color: dark });
  y -= 22;
  drawCheckbox(page, 48, y - 1, false, red, 9.5);
  drawText(page, 'Diritto di ripensamento entro 14 giorni dalla stipula a distanza (art. 52 Codice del Consumo).', { x: 64, y, size: 9.2, font: fonts.sans, color: dark });

  y -= 32;
  page.drawRectangle({ x: 44, y: y - 82, width: 507, height: 82, color: c(255, 255, 255), borderColor: border, borderWidth: 1 });
  drawText(page, 'RESTITUZIONE APPARATI E FATTURAZIONE FINALE', { x: 56, y: y - 16, size: 8.5, font: fonts.sansBold, color: red });
  drawText(page, '- Mi impegno a restituire eventuale modem/router fornito in comodato d uso secondo le istruzioni dell Operatore.', { x: 56, y: y - 34, size: 8.8, font: fonts.sans, color: dark });
  drawText(page, '- Chiedo la disattivazione della domiciliazione bancaria solo dopo l emissione dell ultima fattura di chiusura.', { x: 56, y: y - 50, size: 8.8, font: fonts.sans, color: dark });
  drawText(page, '- Indirizzo email/PEC per eventuali comunicazioni di chiusura: [mario.rossi@email.it]', { x: 56, y: y - 66, size: 8.8, font: fonts.sans, color: muted });

  y -= 108;
  drawText(page, 'Allegato obbligatorio: copia fronte/retro di un documento di identita valido dell intestatario.', { x: 44, y, size: 9.2, font: fonts.sansBold, color: dark });

  drawText(page, 'Luogo e Data: [Milano], [15/03/2026]', { x: 44, y: 92, size: 9.5, font: fonts.sans, color: dark });
  drawText(page, 'Firma dell Intestatario: ______________________________', { x: 278, y: 92, size: 9.5, font: fonts.sansBold, color: dark });

  return doc.save();
}

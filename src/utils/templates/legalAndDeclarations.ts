import { PDFDocument, type PDFPage } from 'pdf-lib';
import {
  c,
  drawCheckbox,
  drawText,
  embedFonts,
  PAGE_H,
  PAGE_W,
} from './core';

/** 1. MODULO CAI (Constatazione Amichevole di Incidente) */
export async function buildModuloCai(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const fonts = await embedFonts(doc);
  const page = doc.addPage([PAGE_W, PAGE_H]);

  const blue = c(29, 78, 216);
  const amber = c(180, 83, 9);
  const dark = c(15, 23, 42);
  const muted = c(71, 85, 105);
  const border = c(148, 163, 184);

  // Classic Blue Header
  page.drawRectangle({ x: 32, y: PAGE_H - 74, width: 531, height: 42, color: blue });
  drawText(page, 'CONSTATAZIONE AMICHEVOLE DI INCIDENTE (MODULO CAI)', {
    x: 42,
    y: PAGE_H - 50,
    size: 13.5,
    font: fonts.sansBold,
    color: c(255, 255, 255),
  });
  drawText(page, 'Denuncia di sinistro stradale tra due veicoli', {
    x: 42,
    y: PAGE_H - 64,
    size: 8.5,
    font: fonts.sans,
    color: c(219, 234, 254),
  });

  // Top Metadata Row (Date, Place, Injuries, Witnesses)
  const metaY = PAGE_H - 82;
  page.drawRectangle({ x: 32, y: metaY - 64, width: 531, height: 64, color: c(248, 250, 252), borderColor: border, borderWidth: 0.8 });
  drawText(page, '1. Data incidente: [__/__/2026]   Ora: [__:__]', { x: 40, y: metaY - 16, size: 8.5, font: fonts.sansBold, color: dark });
  drawText(page, '2. Luogo / Comune / Via: [Via / Piazza, Comune, Provincia]', { x: 255, y: metaY - 16, size: 8.5, font: fonts.sans, color: dark });

  drawText(page, '3. Feriti anche lievi?', { x: 40, y: metaY - 36, size: 8.5, font: fonts.sansBold, color: dark });
  drawCheckbox(page, 136, metaY - 38, true, blue, 8);
  drawText(page, 'NO', { x: 147, y: metaY - 36, size: 8, font: fonts.sans, color: dark });
  drawCheckbox(page, 170, metaY - 38, false, blue, 8);
  drawText(page, 'SI', { x: 181, y: metaY - 36, size: 8, font: fonts.sans, color: dark });

  drawText(page, '4. Danni materiali altri veicoli/cose?', { x: 255, y: metaY - 36, size: 8.5, font: fonts.sansBold, color: dark });
  drawCheckbox(page, 415, metaY - 38, true, blue, 8);
  drawText(page, 'NO', { x: 426, y: metaY - 36, size: 8, font: fonts.sans, color: dark });
  drawCheckbox(page, 449, metaY - 38, false, blue, 8);
  drawText(page, 'SI', { x: 460, y: metaY - 36, size: 8, font: fonts.sans, color: dark });

  drawText(page, '5. Testimoni (Nome, Indirizzo, Telefono): [Nessun testimone / Indicare nominativi]', {
    x: 40,
    y: metaY - 54,
    size: 8.2,
    font: fonts.sans,
    color: muted,
  });

  // Two Columns: Veicolo A (Left Blue) & Veicolo B (Right Amber) + Circostanze in Center?
  // Clean 3-column layout: Veicolo A (175w) | Circostanze (165w) | Veicolo B (175w)
  const colY = metaY - 72;
  const colH = 382;
  const wSide = 174;
  const wMid = 171;
  const xA = 32;
  const xMid = xA + wSide + 6;
  const xB = xMid + wMid + 6;

  // Veicolo A Box
  page.drawRectangle({ x: xA, y: colY - colH, width: wSide, height: colH, color: c(239, 246, 255), borderColor: blue, borderWidth: 1 });
  page.drawRectangle({ x: xA, y: colY - 22, width: wSide, height: 22, color: blue });
  drawText(page, 'VEICOLO A', { x: xA + 8, y: colY - 15, size: 9.5, font: fonts.sansBold, color: c(255, 255, 255) });

  const fieldsA = [
    ['6. Contraente / Assicurato', '[Nome Cognome]', '[Via, CAP Citta]', 'CF: [________________]'],
    ['7. Veicolo', 'Marca/Modello: [__________]', 'Targa: [AA 000 BB]', 'Stato: [Italia]'],
    ['8. Compagnia Assicuratrice', 'Impresa: [Assicurazione A]', 'Polizza N.: [____________]', 'Scadenza: [__/__/2026]'],
    ['9. Conducente', 'Nome: [Nome Conducente A]', 'Patente N.: [____________]', 'Cat.: [B] Valida: [2030]'],
    ['10. Danni visibili Veicolo A', '[Paraurti ant. / Parafango sx]', '[________________________]', ''],
  ];
  let fy = colY - 36;
  for (const blk of fieldsA) {
    drawText(page, blk[0], { x: xA + 7, y: fy, size: 7.8, font: fonts.sansBold, color: blue });
    fy -= 12;
    drawText(page, blk[1], { x: xA + 7, y: fy, size: 7.8, font: fonts.sans, color: dark });
    fy -= 11;
    drawText(page, blk[2], { x: xA + 7, y: fy, size: 7.8, font: fonts.sans, color: muted });
    if (blk[3]) {
      fy -= 11;
      drawText(page, blk[3], { x: xA + 7, y: fy, size: 7.8, font: fonts.sans, color: muted });
    }
    fy -= 18;
    page.drawLine({ start: { x: xA + 6, y: fy + 8 }, end: { x: xA + wSide - 6, y: fy + 8 }, thickness: 0.5, color: c(191, 219, 254) });
  }
  drawText(page, 'Punto d urto iniziale: [Anteriore dx]', { x: xA + 7, y: colY - colH + 22, size: 7.8, font: fonts.sansBold, color: dark });
  drawText(page, 'Osservazioni A: [__________________]', { x: xA + 7, y: colY - colH + 9, size: 7.6, font: fonts.sans, color: muted });

  // Center Circostanze Box
  page.drawRectangle({ x: xMid, y: colY - colH, width: wMid, height: colH, color: c(255, 255, 255), borderColor: border, borderWidth: 0.9 });
  page.drawRectangle({ x: xMid, y: colY - 22, width: wMid, height: 22, color: c(30, 41, 59) });
  drawText(page, '12. CIRCOSTANZE (A / B)', { x: xMid + 6, y: colY - 15, size: 8.2, font: fonts.sansBold, color: c(255, 255, 255), align: 'center', maxWidth: wMid - 12 });

  const circ = [
    '1. In fermata / in sosta',
    '2. Ripartiva dopo sosta',
    '3. Stava parcheggiando',
    '4. Usciva da parcheggio/area',
    '5. Entrava in parcheggio/area',
    '6. Immetteva in rotatoria',
    '7. Circolava su rotatoria',
    '8. Tamponava stesso senso',
    '9. Procedeva stessa corsia',
    '10. Cambiava corsia',
    '11. Sorpassava',
    '12. Svoltava a destra',
    '13. Svoltava a sinistra',
    '14. Retrocedeva',
    '15. Invadeva corsia opposta',
    '16. Proveniva da destra',
    '17. Non rispettava segnale',
  ];
  let cy = colY - 35;
  circ.forEach((label, idx) => {
    drawCheckbox(page, xMid + 5, cy - 1, false, blue, 7.5);
    drawText(page, label, { x: xMid + 16, y: cy, size: 7.1, font: fonts.sans, color: dark });
    drawCheckbox(page, xMid + wMid - 13, cy - 1, false, amber, 7.5);
    if (idx < circ.length - 1) {
      page.drawLine({ start: { x: xMid + 4, y: cy - 5.5 }, end: { x: xMid + wMid - 4, y: cy - 5.5 }, thickness: 0.35, color: c(226, 232, 240) });
    }
    cy -= 19;
  });
  drawText(page, 'Caselle A: [__]   |   Caselle B: [__]', {
    x: xMid + 6,
    y: colY - colH + 10,
    size: 7.5,
    font: fonts.sansBold,
    color: dark,
    align: 'center',
    maxWidth: wMid - 12,
  });

  // Veicolo B Box
  page.drawRectangle({ x: xB, y: colY - colH, width: wSide, height: colH, color: c(255, 251, 235), borderColor: amber, borderWidth: 1 });
  page.drawRectangle({ x: xB, y: colY - 22, width: wSide, height: 22, color: amber });
  drawText(page, 'VEICOLO B', { x: xB + 8, y: colY - 15, size: 9.5, font: fonts.sansBold, color: c(255, 255, 255) });

  const fieldsB = [
    ['6. Contraente / Assicurato', '[Nome Cognome]', '[Via, CAP Citta]', 'CF: [________________]'],
    ['7. Veicolo', 'Marca/Modello: [__________]', 'Targa: [CC 000 DD]', 'Stato: [Italia]'],
    ['8. Compagnia Assicuratrice', 'Impresa: [Assicurazione B]', 'Polizza N.: [____________]', 'Scadenza: [__/__/2026]'],
    ['9. Conducente', 'Nome: [Nome Conducente B]', 'Patente N.: [____________]', 'Cat.: [B] Valida: [2030]'],
    ['10. Danni visibili Veicolo B', '[Fiancata post. / Portiera dx]', '[________________________]', ''],
  ];
  fy = colY - 36;
  for (const blk of fieldsB) {
    drawText(page, blk[0], { x: xB + 7, y: fy, size: 7.8, font: fonts.sansBold, color: amber });
    fy -= 12;
    drawText(page, blk[1], { x: xB + 7, y: fy, size: 7.8, font: fonts.sans, color: dark });
    fy -= 11;
    drawText(page, blk[2], { x: xB + 7, y: fy, size: 7.8, font: fonts.sans, color: muted });
    if (blk[3]) {
      fy -= 11;
      drawText(page, blk[3], { x: xB + 7, y: fy, size: 7.8, font: fonts.sans, color: muted });
    }
    fy -= 18;
    page.drawLine({ start: { x: xB + 6, y: fy + 8 }, end: { x: xB + wSide - 6, y: fy + 8 }, thickness: 0.5, color: c(253, 230, 138) });
  }
  drawText(page, 'Punto d urto iniziale: [Posteriore sx]', { x: xB + 7, y: colY - colH + 22, size: 7.8, font: fonts.sansBold, color: dark });
  drawText(page, 'Osservazioni B: [__________________]', { x: xB + 7, y: colY - colH + 9, size: 7.6, font: fonts.sans, color: muted });

  // Sketch Box + Signatures at bottom
  const sketchTop = colY - colH - 10;
  page.drawRectangle({ x: 32, y: 122, width: 531, height: sketchTop - 122, color: c(255, 255, 255), borderColor: border, borderWidth: 0.9 });
  drawText(page, '13. SCHIZZO DELL INCIDENTE AL MOMENTO DELL URTO (indicare direzione A e B, segnaletica e nomi vie)', {
    x: 42,
    y: sketchTop - 16,
    size: 8.2,
    font: fonts.sansBold,
    color: dark,
  });
  // Light vector road cross lines as helpful guide
  page.drawLine({ start: { x: 60, y: 205 }, end: { x: 535, y: 205 }, thickness: 0.4, color: c(226, 232, 240), dashArray: [4, 4] });
  page.drawLine({ start: { x: 297, y: 136 }, end: { x: 297, y: sketchTop - 28 }, thickness: 0.4, color: c(226, 232, 240), dashArray: [4, 4] });

  // Signature strip
  page.drawRectangle({ x: 32, y: 38, width: 258, height: 74, color: c(239, 246, 255), borderColor: blue, borderWidth: 0.8 });
  drawText(page, '15. FIRMA CONDUCENTE VEICOLO A', { x: 42, y: 96, size: 8.2, font: fonts.sansBold, color: blue });
  drawText(page, 'Firma: ____________________________________', { x: 42, y: 54, size: 8.5, font: fonts.sans, color: dark });

  page.drawRectangle({ x: 305, y: 38, width: 258, height: 74, color: c(255, 251, 235), borderColor: amber, borderWidth: 0.8 });
  drawText(page, '15. FIRMA CONDUCENTE VEICOLO B', { x: 315, y: 96, size: 8.2, font: fonts.sansBold, color: amber });
  drawText(page, 'Firma: ____________________________________', { x: 315, y: 54, size: 8.5, font: fonts.sans, color: dark });

  return doc.save();
}

/** 2. DELEGA */
export async function buildDelega(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const fonts = await embedFonts(doc);
  const page = doc.addPage([PAGE_W, PAGE_H]);

  const slate = c(51, 65, 85);
  const dark = c(15, 23, 42);
  const muted = c(71, 85, 105);
  const border = c(203, 213, 225);

  page.drawRectangle({ x: 48, y: PAGE_H - 96, width: PAGE_W - 96, height: 52, color: slate });
  drawText(page, 'ATTO DI DELEGA', { x: 64, y: PAGE_H - 66, size: 17, font: fonts.sansBold, color: c(255, 255, 255) });
  drawText(page, 'Autorizzazione al ritiro documenti, pratiche o disbrigo commissioni', {
    x: 64,
    y: PAGE_H - 83,
    size: 9,
    font: fonts.sans,
    color: c(226, 232, 240),
  });

  let y = PAGE_H - 134;
  drawText(page, 'Il/La sottoscritto/a (DELEGANTE):', { x: 48, y, size: 10.5, font: fonts.sansBold, color: slate });
  y -= 10;
  page.drawRectangle({ x: 48, y: y - 92, width: PAGE_W - 96, height: 92, color: c(248, 250, 252), borderColor: border, borderWidth: 1 });
  drawText(page, 'Nome e Cognome: [Nome Cognome Delegante]', { x: 60, y: y - 20, size: 9.8, font: fonts.sansBold, color: dark });
  drawText(page, 'Nato/a a: [Citta (PR)] il [__/__/____] | Codice Fiscale: [RSSMRA80A01H501Z]', { x: 60, y: y - 38, size: 9.2, font: fonts.sans, color: dark });
  drawText(page, 'Residente in: [Via / Piazza, n. - CAP Citta (PR)]', { x: 60, y: y - 56, size: 9.2, font: fonts.sans, color: dark });
  drawText(page, 'Documento d identita: [Carta d Identita / Patente] n. [CA00000AA] rilasciato il [__/__/____]', { x: 60, y: y - 74, size: 9, font: fonts.sans, color: muted });

  y -= 126;
  drawText(page, 'DELEGA', { x: 48, y, size: 13, font: fonts.sansBold, color: slate, align: 'center', maxWidth: PAGE_W - 96 });
  y -= 24;

  drawText(page, 'Il/La Sig./Sig.ra (DELEGATO):', { x: 48, y, size: 10.5, font: fonts.sansBold, color: slate });
  y -= 10;
  page.drawRectangle({ x: 48, y: y - 92, width: PAGE_W - 96, height: 92, color: c(248, 250, 252), borderColor: border, borderWidth: 1 });
  drawText(page, 'Nome e Cognome: [Nome Cognome Delegato]', { x: 60, y: y - 20, size: 9.8, font: fonts.sansBold, color: dark });
  drawText(page, 'Nato/a a: [Citta (PR)] il [__/__/____] | Codice Fiscale: [VRDLGU85B12F205K]', { x: 60, y: y - 38, size: 9.2, font: fonts.sans, color: dark });
  drawText(page, 'Residente in: [Via / Piazza, n. - CAP Citta (PR)]', { x: 60, y: y - 56, size: 9.2, font: fonts.sans, color: dark });
  drawText(page, 'Documento d identita: [Carta d Identita / Patente] n. [CA11111BB] rilasciato il [__/__/____]', { x: 60, y: y - 74, size: 9, font: fonts.sans, color: muted });

  y -= 128;
  drawText(page, 'OGGETTO DELL INCARICO / OPERAZIONE DELEGATA', { x: 48, y, size: 10, font: fonts.sansBold, color: slate });
  y -= 10;
  page.drawRectangle({ x: 48, y: y - 108, width: PAGE_W - 96, height: 108, color: c(255, 255, 255), borderColor: border, borderWidth: 1 });
  drawText(page, 'a compiere in mio nome e per mio conto le seguenti operazioni presso [Ente / Ufficio / Corriere / Banca]:', {
    x: 60,
    y: y - 22,
    size: 9.5,
    font: fonts.sans,
    color: dark,
  });
  drawText(page, '- [Ritiro di raccomandata / pacco / certificato / documento originale n. _______________]', {
    x: 60,
    y: y - 44,
    size: 9.5,
    font: fonts.sansBold,
    color: dark,
  });
  drawText(page, '- [Presentazione o sottoscrizione della pratica amministrativa relativa a _______________]', {
    x: 60,
    y: y - 64,
    size: 9.5,
    font: fonts.sans,
    color: dark,
  });
  drawText(page, 'Validita della delega: [Singola operazione del __/__/2026 | Fino a revoca scritta]', {
    x: 60,
    y: y - 88,
    size: 9,
    font: fonts.sans,
    color: muted,
  });

  y -= 136;
  drawText(
    page,
    'Si solleva l ente o l ufficio destinatario da ogni responsabilita conseguente all adempimento della presente delega.',
    { x: 48, y, size: 9.2, font: fonts.serif, color: muted }
  );
  drawText(
    page,
    'Allegati: copia fronte/retro di un documento d identita in corso di validita del Delegante (e del Delegato).',
    { x: 48, y: y - 18, size: 9.2, font: fonts.serifBold, color: dark }
  );

  drawText(page, 'Luogo e Data: [Citta], [15/03/2026]', { x: 48, y: 120, size: 10, font: fonts.sans, color: dark });
  drawText(page, 'Firma del Delegante: __________________________', { x: 300, y: 120, size: 10, font: fonts.sansBold, color: dark });
  drawText(page, 'Firma del Delegato (per presa visione): __________________________', { x: 245, y: 74, size: 9.5, font: fonts.sans, color: muted });

  return doc.save();
}

/** 3. TESTAMENTO OLOGRAFO */
export async function buildTestamentoOlografo(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const fonts = await embedFonts(doc);
  const page = doc.addPage([PAGE_W, PAGE_H]);

  const slate = c(71, 85, 105);
  const dark = c(15, 23, 42);
  const muted = c(100, 116, 139);

  page.drawRectangle({ x: 48, y: PAGE_H - 96, width: PAGE_W - 96, height: 52, color: c(248, 250, 252), borderColor: slate, borderWidth: 1.2 });
  drawText(page, 'TESTAMENTO OLOGRAFO', { x: 48, y: PAGE_H - 64, size: 16, font: fonts.serifBold, color: dark, align: 'center', maxWidth: PAGE_W - 96 });
  drawText(page, 'Schema guidato ai sensi dell art. 602 del Codice Civile', {
    x: 48,
    y: PAGE_H - 82,
    size: 9,
    font: fonts.serif,
    color: slate,
    align: 'center',
    maxWidth: PAGE_W - 96,
  });

  // Legal Notice Banner
  page.drawRectangle({ x: 48, y: PAGE_H - 146, width: PAGE_W - 96, height: 38, color: c(254, 243, 199), borderColor: c(217, 119, 6), borderWidth: 0.8 });
  drawText(page, 'AVVERTENZA DI LEGGE (ART. 602 C.C.): Per avere piena validita legale, il testamento olografo deve essere', {
    x: 58,
    y: PAGE_H - 124,
    size: 8.5,
    font: fonts.sansBold,
    color: c(146, 64, 14),
  });
  drawText(page, 'integralmente scritto di proprio pugno a mano, datato e sottoscritto dal testatore. Usa questo modello come traccia.', {
    x: 58,
    y: PAGE_H - 137,
    size: 8.3,
    font: fonts.sans,
    color: c(146, 64, 14),
  });

  let y = PAGE_H - 182;
  const write = (txt: string, bold = false, gap = 18) => {
    drawText(page, txt, { x: 52, y, size: 10.5, font: bold ? fonts.serifBold : fonts.serif, color: dark });
    y -= gap;
  };

  write('Io sottoscritto/a [Nome e Cognome], nato/a a [Citta (PR)] il [__/__/____],', false, 18);
  write('residente in [Via, n. - CAP Citta (PR)], Codice Fiscale [____________________],', false, 18);
  write('nel pieno possesso delle mie facolta mentali e in assoluta liberta, dispongo quanto segue:', false, 28);

  write('1. REVOCA DELLE DISPOSIZIONI PRECEDENTI', true, 18);
  write('Revoco espressamente ogni mio precedente testamento o disposizione di ultima volonta.', false, 28);

  write('2. NOMINA DEGLI EREDI UNIVERSALI', true, 18);
  write('Nel rispetto delle quote di legge spettanti ai legittimari, nomino miei eredi universali:', false, 18);
  write('- [Nome Cognome / Grado di parentela], nato/a a [_____] il [__/__/____], per la quota di [1/2];', false, 18);
  write('- [Nome Cognome / Grado di parentela], nato/a a [_____] il [__/__/____], per la quota di [1/2].', false, 28);

  write('3. DISPOSIZIONI PARTICOLARI E LEGATI', true, 18);
  write('Lascio a titolo di legato particolare a [Nome Cognome del legatario]:', false, 18);
  write('[Descrizione dettagliata del bene mobile, immobile, somma o ricordo personale].', false, 28);

  write('4. ESECUTORE TESTAMENTARIO E VOLONTA FINALI', true, 18);
  write('Nomino esecutore delle mie volonta il/la Sig./Sig.ra [Nome Cognome / Studio notarile].', false, 18);
  write('Altre disposizioni personali: [Eventuali indicazioni su sepoltura, donazione o archivio digitale].', false, 36);

  page.drawLine({ start: { x: 52, y: y + 12 }, end: { x: PAGE_W - 52, y: y + 12 }, thickness: 0.7, color: c(203, 213, 225) });
  drawText(page, 'Luogo e Data (scritta per esteso): [Citta], [quindici marzo duemilaventisei]', {
    x: 52,
    y: y - 10,
    size: 10.5,
    font: fonts.serif,
    color: dark,
  });

  drawText(page, 'Firma per esteso del Testatore:', { x: 310, y: 112, size: 10, font: fonts.serifBold, color: dark });
  drawText(page, '______________________________________', { x: 310, y: 84, size: 10.5, font: fonts.serif, color: muted });

  return doc.save();
}

/** 4. SCRITTURA PRIVATA (2 pagine) */
export async function buildScritturaPrivata(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const fonts = await embedFonts(doc);

  const slate = c(30, 41, 59);
  const dark = c(15, 23, 42);
  const muted = c(71, 85, 105);
  const border = c(203, 213, 225);

  const p1 = doc.addPage([PAGE_W, PAGE_H]);
  p1.drawRectangle({ x: 48, y: PAGE_H - 94, width: PAGE_W - 96, height: 50, color: c(248, 250, 252), borderColor: slate, borderWidth: 1.1 });
  drawText(p1, 'SCRITTURA PRIVATA TRA LE PARTI', {
    x: 48,
    y: PAGE_H - 65,
    size: 14,
    font: fonts.serifBold,
    color: dark,
    align: 'center',
    maxWidth: PAGE_W - 96,
  });
  drawText(p1, 'Accordo contrattuale modificabile ai sensi degli artt. 1321 e seguenti c.c.', {
    x: 48,
    y: PAGE_H - 82,
    size: 9,
    font: fonts.serif,
    color: muted,
    align: 'center',
    maxWidth: PAGE_W - 96,
  });

  let y = PAGE_H - 126;
  const wp = (pg: PDFPage, text: string, size = 10, font = fonts.serif, color = dark, gap = 15) => {
    drawText(pg, text, { x: 48, y, size, font, color });
    y -= gap;
  };

  wp(p1, 'TRA LA PRIMA PARTE', 10, fonts.serifBold, slate, 16);
  wp(p1, '[Nome Cognome / Ragione Sociale S.r.l.], residente / con sede in [Citta], Via [Indirizzo n.],', 10);
  wp(p1, 'Codice Fiscale / P.IVA [01234567890], di seguito denominata "Parte A",', 10, fonts.serif, dark, 22);

  wp(p1, 'E LA SECONDA PARTE', 10, fonts.serifBold, slate, 16);
  wp(p1, '[Nome Cognome / Ragione Sociale], residente / con sede in [Citta], Via [Indirizzo n.],', 10);
  wp(p1, 'Codice Fiscale / P.IVA [09876543210], di seguito denominata "Parte B",', 10, fonts.serif, dark, 22);

  wp(p1, 'PREMESSO CHE', 10.5, fonts.serifBold, slate, 16);
  wp(p1, '- Le Parti intendono regolare in maniera chiara e vincolante i reciproci diritti ed obblighi;', 10);
  wp(p1, '- [Inserire eventuale premessa specifica relativa a prestazione, vendita, prestito o accordo];', 10, fonts.serif, dark, 24);

  wp(p1, 'SI CONVIENE E SI STIPULA QUANTO SEGUE', 10.5, fonts.serifBold, slate, 22);

  wp(p1, 'Art. 1 - Oggetto della scrittura', 10.5, fonts.serifBold, dark, 16);
  wp(p1, 'La Parte A e la Parte B concordano di eseguire quanto segue: [descrizione dettagliata dell oggetto', 10);
  wp(p1, 'dell accordo, beni ceduti, servizi affidati o impegni assunti reciprocamente].', 10, fonts.serif, dark, 22);

  wp(p1, 'Art. 2 - Corrispettivo, modalita e scadenze', 10.5, fonts.serifBold, dark, 16);
  wp(p1, 'Il corrispettivo pattuito e fissato in EUR [2.500,00], da corrispondersi mediante bonifico su IBAN', 10);
  wp(p1, '[IT60 X054 2811 1010 0000 0123 456] entro il [30/04/2026], secondo le scadenze concordate.', 10, fonts.serif, dark, 22);

  wp(p1, 'Art. 3 - Durata e adempimenti', 10.5, fonts.serifBold, dark, 16);
  wp(p1, 'Il presente accordo ha efficacia dalla data di sottoscrizione fino al completo adempimento degli obblighi.', 10);
  wp(p1, 'Ogni modifica alla presente scrittura dovra risultare da atto scritto firmato da entrambe le Parti.', 10, fonts.serif, dark, 22);

  wp(p1, 'Art. 4 - Riservatezza', 10.5, fonts.serifBold, dark, 16);
  wp(p1, 'Le Parti si impegnano a mantenere riservate le informazioni economiche e personali oggetto del accordo.', 10);

  drawText(p1, 'Pagina 1 di 2 - Sigla delle Parti: _________ / _________', { x: 48, y: 42, size: 8.5, font: fonts.sans, color: muted });

  // Page 2
  const p2 = doc.addPage([PAGE_W, PAGE_H]);
  y = PAGE_H - 64;

  wp(p2, 'Art. 5 - Recesso, inadempimento e penali', 10.5, fonts.serifBold, dark, 16);
  wp(p2, 'In caso di mancato adempimento di una delle obbligazioni previste dagli artt. 1 e 2, la Parte adempiente', 10);
  wp(p2, 'potra intimare per iscritto la regolarizzazione entro [15] giorni, decorsi i quali il contratto si intendera risolto.', 10, fonts.serif, dark, 24);

  wp(p2, 'Art. 6 - Trattamento dati personali (GDPR)', 10.5, fonts.serifBold, dark, 16);
  wp(p2, 'I dati personali indicati saranno trattati esclusivamente per l esecuzione della presente scrittura e per gli', 10);
  wp(p2, 'adempimenti di legge in conformita al Regolamento (UE) 2016/679.', 10, fonts.serif, dark, 24);

  wp(p2, 'Art. 7 - Foro competente', 10.5, fonts.serifBold, dark, 16);
  wp(p2, 'Per qualunque controversia derivante dall interpretazione o esecuzione della presente scrittura sara competente', 10);
  wp(p2, 'in via esclusiva il Foro di [Milano], previo tentativo amichevole di conciliazione.', 10, fonts.serif, dark, 36);

  p2.drawLine({ start: { x: 48, y: y + 12 }, end: { x: PAGE_W - 48, y: y + 12 }, thickness: 0.8, color: border });
  wp(p2, 'Letto, approvato e sottoscritto in doppio originale a [Citta], il [15/03/2026].', 10, fonts.serifBold, dark, 40);

  p2.drawRectangle({ x: 48, y: y - 80, width: 232, height: 86, color: c(248, 250, 252), borderColor: border, borderWidth: 1 });
  drawText(p2, 'PRIMA PARTE (PARTE A)', { x: 60, y: y - 14, size: 9, font: fonts.sansBold, color: slate });
  drawText(p2, '[Nome Cognome]', { x: 60, y: y - 30, size: 8.5, font: fonts.sans, color: muted });
  drawText(p2, 'Firma: __________________________', { x: 60, y: y - 64, size: 9, font: fonts.sans, color: dark });

  p2.drawRectangle({ x: 315, y: y - 80, width: 232, height: 86, color: c(248, 250, 252), borderColor: border, borderWidth: 1 });
  drawText(p2, 'SECONDA PARTE (PARTE B)', { x: 327, y: y - 14, size: 9, font: fonts.sansBold, color: slate });
  drawText(p2, '[Nome Cognome]', { x: 327, y: y - 30, size: 8.5, font: fonts.sans, color: muted });
  drawText(p2, 'Firma: __________________________', { x: 327, y: y - 64, size: 9, font: fonts.sans, color: dark });

  drawText(p2, 'Pagina 2 di 2 - Scrittura Privata Master modificabile con Hi.PDF', { x: 48, y: 42, size: 8.5, font: fonts.sans, color: muted });

  return doc.save();
}

/** 5. DAT (Disposizioni Anticipate di Trattamento - Testamento Biologico) */
export async function buildDat(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const fonts = await embedFonts(doc);
  const page = doc.addPage([PAGE_W, PAGE_H]);

  const teal = c(15, 118, 110);
  const dark = c(15, 23, 42);
  const muted = c(71, 85, 105);
  const border = c(203, 213, 225);

  page.drawRectangle({ x: 44, y: PAGE_H - 92, width: 507, height: 50, color: teal });
  drawText(page, 'DISPOSIZIONI ANTICIPATE DI TRATTAMENTO (DAT)', { x: 56, y: PAGE_H - 63, size: 13.5, font: fonts.sansBold, color: c(255, 255, 255) });
  drawText(page, 'Testamento Biologico ai sensi dell art. 4 della Legge 22 dicembre 2017, n. 219', {
    x: 56,
    y: PAGE_H - 80,
    size: 8.8,
    font: fonts.sans,
    color: c(204, 251, 241),
  });

  let y = PAGE_H - 114;
  page.drawRectangle({ x: 44, y: y - 82, width: 507, height: 82, color: c(248, 250, 252), borderColor: border, borderWidth: 1 });
  drawText(page, 'DATI DEL DISPONENTE', { x: 56, y: y - 16, size: 8.5, font: fonts.sansBold, color: teal });
  drawText(page, 'Io sottoscritto/a: [Nome e Cognome], nato/a a [Citta] il [__/__/____]', { x: 56, y: y - 34, size: 9.5, font: fonts.sansBold, color: dark });
  drawText(page, 'Residente in: [Via, n. - CAP Citta (PR)] | C.F.: [____________________]', { x: 56, y: y - 50, size: 9, font: fonts.sans, color: dark });
  drawText(page, 'Acquisite adeguate informazioni mediche sulle conseguenze delle mie scelte, dichiaro quanto segue:', { x: 56, y: y - 68, size: 8.8, font: fonts.sans, color: muted });

  y -= 108;
  drawText(page, '1. VOLONTA IN MATERIA DI TRATTAMENTI SANITARI', { x: 44, y, size: 10, font: fonts.sansBold, color: teal });
  y -= 14;
  drawText(page, 'Nel caso di perdita permanente della capacita di intendere e volere e di malattia grave o terminale:', { x: 44, y, size: 9, font: fonts.sans, color: muted });
  y -= 20;

  const choices = [
    ['Chiedo di NON iniziare o di sospendere trattamenti di sostegno vitale meccanico o artificiale.', true],
    ['Chiedo di ricevere esclusivamente cure palliative e terapia del dolore per evitare ogni sofferenza.', true],
    ['Rifiuto alimentazione e idratazione artificiali ove non strettamente palliative.', false],
    ['Autorizzo eventuale donazione di organi e tessuti secondo le normative vigenti.', false],
  ] as const;

  for (const [label, checked] of choices) {
    drawCheckbox(page, 48, y - 1, checked, teal, 9.5);
    drawText(page, label, { x: 64, y, size: 9.2, font: fonts.sans, color: dark });
    y -= 22;
  }

  y -= 6;
  drawText(page, 'Ulteriori disposizioni personali: [Spazio modificabile per volonta specifiche o precisazioni]', {
    x: 48,
    y,
    size: 9,
    font: fonts.sans,
    color: muted,
  });

  y -= 34;
  drawText(page, '2. NOMINA DEL FIDUCIARIO (ART. 4 COMMA 2 L. 219/2017)', { x: 44, y, size: 10, font: fonts.sansBold, color: teal });
  y -= 10;
  page.drawRectangle({ x: 44, y: y - 96, width: 507, height: 96, color: c(248, 250, 252), borderColor: border, borderWidth: 1 });
  drawText(page, 'Nomino quale mio Fiduciario, che mi rappresenti nelle relazioni con il medico e le strutture sanitarie:', { x: 56, y: y - 18, size: 9, font: fonts.sans, color: dark });
  drawText(page, 'Nome e Cognome Fiduciario: [Nome Cognome]  |  Grado/Rapporto: [Coniuge / Figlio / Amico]', { x: 56, y: y - 36, size: 9.2, font: fonts.sansBold, color: dark });
  drawText(page, 'Nato/a a [Citta] il [__/__/____] | Residente in [Via, CAP Citta] | Tel: [+39 ___ _______]', { x: 56, y: y - 54, size: 8.8, font: fonts.sans, color: muted });
  drawText(page, 'Fiduciario supplente (facoltativo): [Nome Cognome - Telefono]', { x: 56, y: y - 72, size: 8.8, font: fonts.sans, color: muted });

  y -= 130;
  drawText(page, 'Luogo e Data: [Citta], [15/03/2026]', { x: 44, y, size: 9.5, font: fonts.sans, color: dark });
  drawText(page, 'Firma del Disponente: __________________________', { x: 44, y: 74, size: 9.5, font: fonts.sansBold, color: dark });
  drawText(page, 'Firma per accettazione Fiduciario: _______________________', { x: 300, y: 74, size: 9.2, font: fonts.sans, color: muted });

  return doc.save();
}

/** 6. AUTOCERTIFICAZIONE (Art. 46 DPR 445/2000) */
export async function buildAutocertificazione(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const fonts = await embedFonts(doc);
  const page = doc.addPage([PAGE_W, PAGE_H]);

  const blue = c(30, 64, 175);
  const dark = c(15, 23, 42);
  const muted = c(71, 85, 105);
  const border = c(203, 213, 225);

  page.drawRectangle({ x: 44, y: PAGE_H - 92, width: 507, height: 50, color: blue });
  drawText(page, 'DICHIARAZIONE SOSTITUTIVA DI CERTIFICAZIONE', { x: 44, y: PAGE_H - 63, size: 14, font: fonts.sansBold, color: c(255, 255, 255), align: 'center', maxWidth: 507 });
  drawText(page, 'Autocertificazione ai sensi dell art. 46 del D.P.R. 28 dicembre 2000, n. 445', {
    x: 44,
    y: PAGE_H - 80,
    size: 8.8,
    font: fonts.sans,
    color: c(219, 234, 254),
    align: 'center',
    maxWidth: 507,
  });

  let y = PAGE_H - 118;
  drawText(page, 'Il/La sottoscritto/a [Nome e Cognome]', { x: 48, y, size: 10.5, font: fonts.sansBold, color: dark });
  y -= 18;
  drawText(page, 'nato/a a [Citta (PR)] il [__/__/____], residente in [Citta (PR)], Via [Indirizzo, n. - CAP],', { x: 48, y, size: 9.5, font: fonts.sans, color: dark });
  y -= 16;
  drawText(page, 'Codice Fiscale [____________________], Telefono / Email [______________________],', { x: 48, y, size: 9.5, font: fonts.sans, color: dark });

  y -= 26;
  page.drawRectangle({ x: 44, y: y - 40, width: 507, height: 40, color: c(239, 246, 255), borderColor: c(147, 197, 253), borderWidth: 0.8 });
  drawText(page, 'consapevole delle sanzioni penali previste dall art. 76 del D.P.R. 445/2000 in caso di dichiarazioni mendaci,', {
    x: 54,
    y: y - 16,
    size: 8.8,
    font: fonts.sansBold,
    color: blue,
  });
  drawText(page, 'nonche della decadenza dai benefici eventualmente conseguiti (art. 75 D.P.R. 445/2000), sotto la propria responsabilita,', {
    x: 54,
    y: y - 30,
    size: 8.5,
    font: fonts.sans,
    color: dark,
  });

  y -= 66;
  drawText(page, 'DICHIARA', { x: 44, y, size: 13, font: fonts.sansBold, color: blue, align: 'center', maxWidth: 507 });
  y -= 24;

  const items = [
    ['di essere residente nel Comune di [Citta (PR)] in [Via / Piazza, n. - CAP];', true],
    ['di essere in possesso del seguente titolo di studio: [Laurea / Diploma conseguito presso _______];', false],
    ['di essere cittadino/a italiano/a (ovvero di altro Stato: [______________]);', true],
    ['che il proprio stato civile e: [Celibe / Nubile / Coniugato/a];', false],
    ['che il proprio stato di famiglia anagrafico e composto da: [indicare componenti];', false],
    ['di non aver riportato condanne penali e di non avere procedimenti penali pendenti;', false],
    ['Altra dichiarazione: [Spazio editabile per specifica qualifica, iscrizione albo o stato].', false],
  ] as const;

  for (const [text, checked] of items) {
    drawCheckbox(page, 48, y - 1, checked, blue, 9);
    drawText(page, text, { x: 64, y, size: 9.3, font: fonts.sans, color: dark });
    y -= 26;
  }

  y -= 10;
  page.drawRectangle({ x: 44, y: y - 48, width: 507, height: 48, color: c(248, 250, 252), borderColor: border, borderWidth: 0.8 });
  drawText(page, 'Informativa privacy: I dati raccolti saranno trattati ai sensi del Reg. UE 2016/679 esclusivamente per il procedimento richiesto.', {
    x: 54,
    y: y - 18,
    size: 8.3,
    font: fonts.sans,
    color: muted,
  });
  drawText(page, 'Esente da imposta di bollo ai sensi dell art. 37 del D.P.R. 445/2000. Allegare copia documento di identita se spedita.', {
    x: 54,
    y: y - 34,
    size: 8.3,
    font: fonts.sansBold,
    color: dark,
  });

  drawText(page, 'Luogo e Data: [Citta], [15/03/2026]', { x: 48, y: 112, size: 10, font: fonts.sans, color: dark });
  drawText(page, 'Il/La Dichiarante: ______________________________', { x: 295, y: 112, size: 10, font: fonts.sansBold, color: dark });

  return doc.save();
}

/** 7. DICHIARAZIONE DI OSPITALITA */
export async function buildDichiarazioneOspitalita(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const fonts = await embedFonts(doc);
  const page = doc.addPage([PAGE_W, PAGE_H]);

  const teal = c(15, 118, 110);
  const dark = c(15, 23, 42);
  const muted = c(71, 85, 105);
  const border = c(203, 213, 225);

  page.drawRectangle({ x: 44, y: PAGE_H - 92, width: 507, height: 50, color: teal });
  drawText(page, 'DICHIARAZIONE DI OSPITALITA / CESSIONE FABBRICATO', { x: 54, y: PAGE_H - 63, size: 13.5, font: fonts.sansBold, color: c(255, 255, 255) });
  drawText(page, 'Comunicazione all Autorita Locale di Pubblica Sicurezza (Art. 7 D.Lgs. 286/1998 e Art. 12 D.L. 59/78)', {
    x: 54,
    y: PAGE_H - 80,
    size: 8.3,
    font: fonts.sans,
    color: c(204, 251, 241),
  });

  let y = PAGE_H - 116;
  drawText(page, 'ALL UFFICIO DI POLIZIA LOCALE / QUESTURA / COMMISSARIATO DI [CITTA]', { x: 44, y, size: 9.5, font: fonts.sansBold, color: teal });

  y -= 14;
  page.drawRectangle({ x: 44, y: y - 102, width: 507, height: 102, color: c(248, 250, 252), borderColor: border, borderWidth: 1 });
  drawText(page, 'DATI DELL OSPITANTE (PROPRIETARIO / CONDUTTORE)', { x: 56, y: y - 16, size: 8.5, font: fonts.sansBold, color: teal });
  drawText(page, 'Il/La sottoscritto/a: [Nome e Cognome Ospitante]', { x: 56, y: y - 34, size: 9.8, font: fonts.sansBold, color: dark });
  drawText(page, 'Nato/a a [Citta] il [__/__/____] | C.F.: [____________________]', { x: 56, y: y - 50, size: 9, font: fonts.sans, color: dark });
  drawText(page, 'Residente in [Via, n. - CAP Citta (PR)] | Tel: [+39 ___ _______]', { x: 56, y: y - 66, size: 9, font: fonts.sans, color: dark });
  drawText(page, 'Documento identita n. [__________] rilasciato da [Comune] il [__/__/____]', { x: 56, y: y - 82, size: 8.8, font: fonts.sans, color: muted });

  y -= 124;
  page.drawRectangle({ x: 44, y: y - 114, width: 507, height: 114, color: c(255, 255, 255), borderColor: border, borderWidth: 1 });
  drawText(page, 'DICHIARA DI FORNIRE ALLOGGIO / OSPITALITA GRATUITA AL CITTADINO', { x: 56, y: y - 16, size: 8.5, font: fonts.sansBold, color: teal });
  drawText(page, 'Nome e Cognome Ospitato: [Nome e Cognome]', { x: 56, y: y - 34, size: 9.8, font: fonts.sansBold, color: dark });
  drawText(page, 'Nato/a a [Citta / Stato Estero] il [__/__/____] | Cittadinanza: [______________]', { x: 56, y: y - 52, size: 9, font: fonts.sans, color: dark });
  drawText(page, 'Passaporto / Carta Identita n.: [______________] rilasciato il [__/__/____] da [________]', { x: 56, y: y - 70, size: 9, font: fonts.sans, color: dark });
  drawText(page, 'Titolo di soggiorno (se presente): [Permesso / Visto n. ______________ scadenza __/__/____]', { x: 56, y: y - 88, size: 8.8, font: fonts.sans, color: muted });

  y -= 136;
  page.drawRectangle({ x: 44, y: y - 88, width: 507, height: 88, color: c(248, 250, 252), borderColor: border, borderWidth: 1 });
  drawText(page, 'IMMOBILE OGGETTO DI OSPITALITA E DURATA', { x: 56, y: y - 16, size: 8.5, font: fonts.sansBold, color: teal });
  drawText(page, 'L immobile e situato in: [Via / Piazza, n. - Scala/Interno - CAP Citta (PR)]', { x: 56, y: y - 34, size: 9.5, font: fonts.sansBold, color: dark });
  drawText(page, 'Inizio ospitalita: dal giorno [__/__/2026] fino al [__/__/2026 (o a tempo indeterminato)]', { x: 56, y: y - 52, size: 9, font: fonts.sans, color: dark });
  drawText(page, 'Titolo disponibilita ospitante: [Proprietario] / [Locatario con contratto registrato]', { x: 56, y: y - 70, size: 8.8, font: fonts.sans, color: muted });

  y -= 114;
  drawText(page, 'ALLEGATI OBBLIGATORI (da presentare entro 48 ore dall inizio dell ospitalita):', { x: 44, y, size: 8.8, font: fonts.sansBold, color: dark });
  drawText(page, '- Copia documento d identita del dichiarante (ospitante) e del cittadino ospitato (passaporto / visto).', { x: 48, y: y - 16, size: 8.6, font: fonts.sans, color: muted });
  drawText(page, '- Copia contratto di locazione / atto di proprieta dell immobile.', { x: 48, y: y - 30, size: 8.6, font: fonts.sans, color: muted });

  drawText(page, 'Luogo e Data: [Citta], [15/03/2026]', { x: 44, y: 102, size: 9.5, font: fonts.sans, color: dark });
  drawText(page, 'Firma del Dichiarante (Ospitante): __________________________', { x: 270, y: 102, size: 9.5, font: fonts.sansBold, color: dark });

  return doc.save();
}

/** 8. DICHIARAZIONE SOSTITUTIVA DI ATTO NOTORIO (Eredi per Banca) */
export async function buildDichiarazioneAttoNotorio(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const fonts = await embedFonts(doc);
  const page = doc.addPage([PAGE_W, PAGE_H]);

  const slate = c(51, 65, 85);
  const dark = c(15, 23, 42);
  const muted = c(71, 85, 105);
  const border = c(203, 213, 225);

  page.drawRectangle({ x: 44, y: PAGE_H - 92, width: 507, height: 50, color: slate });
  drawText(page, 'DICHIARAZIONE SOSTITUTIVA DI ATTO DI NOTORIETA', { x: 44, y: PAGE_H - 63, size: 13.5, font: fonts.sansBold, color: c(255, 255, 255), align: 'center', maxWidth: 507 });
  drawText(page, 'Modello Eredi per Istituto Bancario / Ente (Art. 47 D.P.R. 28 dicembre 2000, n. 445)', {
    x: 44,
    y: PAGE_H - 80,
    size: 8.5,
    font: fonts.sans,
    color: c(226, 232, 240),
    align: 'center',
    maxWidth: 507,
  });

  let y = PAGE_H - 116;
  drawText(page, 'Spett.le Banca / Ente: [Denominazione Istituto Bancario / Filiale di Citta]', { x: 44, y, size: 9.5, font: fonts.sansBold, color: slate });
  y -= 20;
  drawText(page, 'Il/La sottoscritto/a [Nome Cognome Dichiarante], nato/a a [Citta] il [__/__/____],', { x: 44, y, size: 9.5, font: fonts.sans, color: dark });
  y -= 15;
  drawText(page, 'residente in [Via, CAP Citta], C.F. [________________], nella qualita di [Coniuge / Figlio / Erede],', { x: 44, y, size: 9.5, font: fonts.sans, color: dark });
  y -= 15;
  drawText(page, 'consapevole della responsabilita penale ex art. 76 D.P.R. 445/2000 in caso di falsita in atti,', { x: 44, y, size: 9, font: fonts.sans, color: muted });

  y -= 24;
  page.drawRectangle({ x: 44, y: y - 74, width: 507, height: 74, color: c(248, 250, 252), borderColor: border, borderWidth: 1 });
  drawText(page, 'DICHIARA CHE IN DATA [__/__/____] IN [CITTA]', { x: 56, y: y - 16, size: 9, font: fonts.sansBold, color: slate });
  drawText(page, 'e deceduto/a il/la Sig./Sig.ra [Nome Cognome del De Cuius], nato/a a [Citta] il [__/__/____],', { x: 56, y: y - 34, size: 9.5, font: fonts.sansBold, color: dark });
  drawText(page, 'ultimo domicilio in [Via, CAP Citta], C.F. [________________].', { x: 56, y: y - 50, size: 9, font: fonts.sans, color: dark });

  y -= 98;
  drawCheckbox(page, 48, y - 1, true, slate, 8.5);
  drawText(page, 'Il defunto NON ha lasciato testamento (successione legittima).', { x: 63, y, size: 9, font: fonts.sans, color: dark });
  drawCheckbox(page, 330, y - 1, false, slate, 8.5);
  drawText(page, 'Ha lasciato testamento pubblico/olografo.', { x: 345, y, size: 9, font: fonts.sans, color: dark });

  y -= 26;
  drawText(page, 'ELENCO COMPLETO DEGLI UNICI EREDI LEGITTIMI / TESTAMENTARI', { x: 44, y, size: 9.5, font: fonts.sansBold, color: slate });
  y -= 10;

  page.drawRectangle({ x: 44, y: y - 22, width: 507, height: 22, color: slate });
  drawText(page, 'NOME E COGNOME', { x: 52, y: y - 15, size: 8, font: fonts.sansBold, color: c(255, 255, 255) });
  drawText(page, 'PARENTELA', { x: 228, y: y - 15, size: 8, font: fonts.sansBold, color: c(255, 255, 255) });
  drawText(page, 'DATA NASCITA', { x: 332, y: y - 15, size: 8, font: fonts.sansBold, color: c(255, 255, 255) });
  drawText(page, 'QUOTA', { x: 440, y: y - 15, size: 8, font: fonts.sansBold, color: c(255, 255, 255), align: 'right', maxWidth: 100 });

  const heirs = [
    ['1. [Nome Cognome Erede 1]', 'Coniuge', '[__/__/____]', '1/3'],
    ['2. [Nome Cognome Erede 2]', 'Figlio/a', '[__/__/____]', '1/3'],
    ['3. [Nome Cognome Erede 3]', 'Figlio/a', '[__/__/____]', '1/3'],
    ['4. [Eventuale altro erede]', '[Grado]', '[__/__/____]', '[Quota]'],
  ];
  let ty = y - 22;
  heirs.forEach((row, idx) => {
    const rh = 30;
    if (idx % 2 === 1) page.drawRectangle({ x: 44, y: ty - rh, width: 507, height: rh, color: c(248, 250, 252) });
    page.drawLine({ start: { x: 44, y: ty - rh }, end: { x: 551, y: ty - rh }, thickness: 0.6, color: border });
    drawText(page, row[0], { x: 52, y: ty - 18, size: 9, font: fonts.sansBold, color: dark });
    drawText(page, row[1], { x: 228, y: ty - 18, size: 9, font: fonts.sans, color: dark });
    drawText(page, row[2], { x: 332, y: ty - 18, size: 9, font: fonts.sans, color: muted });
    drawText(page, row[3], { x: 440, y: ty - 18, size: 9, font: fonts.sansBold, color: dark, align: 'right', maxWidth: 100 });
    ty -= rh;
  });

  drawText(
    page,
    'Dichiara inoltre che non esistono altri eredi aventi diritto a quota di riserva o legittima e che nessun erede ha rinunciato.',
    { x: 44, y: ty - 24, size: 8.8, font: fonts.sans, color: muted }
  );

  drawText(page, 'Luogo e Data: [Citta], [15/03/2026]', { x: 44, y: 112, size: 9.5, font: fonts.sans, color: dark });
  drawText(page, 'Firma del Dichiarante: ______________________________', { x: 280, y: 112, size: 9.5, font: fonts.sansBold, color: dark });
  drawText(page, 'Spazio per autenticazione firma (Comune / Notaio / Funzionario abilitato)', { x: 44, y: 62, size: 8, font: fonts.sans, color: muted });

  return doc.save();
}

import { PDFDocument } from 'pdf-lib';
import {
  c,
  drawCheckbox,
  drawText,
  drawVectorStar,
  embedFonts,
  PAGE_H,
  PAGE_W,
} from './core';

/** 18. CURRICULUM VITAE (CV) */
export async function buildCv(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const fonts = await embedFonts(doc);
  const page = doc.addPage([PAGE_W, PAGE_H]);

  const teal = c(15, 118, 110);
  const dark = c(15, 23, 42);
  const muted = c(71, 85, 105);
  const lineCol = c(203, 213, 225);

  page.drawRectangle({ x: 0, y: PAGE_H - 122, width: PAGE_W, height: 122, color: teal });
  drawText(page, '[NOME COGNOME]', { x: 44, y: PAGE_H - 46, size: 22, font: fonts.sansBold, color: c(255, 255, 255) });
  drawText(page, 'Senior Project & Operations Manager', { x: 44, y: PAGE_H - 68, size: 11.5, font: fonts.sans, color: c(204, 251, 241) });
  drawText(
    page,
    'Milano, Italia  |  +39 333 1234567  |  nome.cognome@email.it  |  linkedin.com/in/profilo',
    { x: 44, y: PAGE_H - 96, size: 9, font: fonts.sans, color: c(240, 253, 250) }
  );

  let y = PAGE_H - 156;
  const sectionTitle = (label: string) => {
    drawText(page, label, { x: 44, y, size: 10.5, font: fonts.sansBold, color: teal });
    page.drawLine({ start: { x: 44, y: y - 5 }, end: { x: 551, y: y - 5 }, thickness: 1, color: teal });
    y -= 24;
  };

  sectionTitle('PROFILO PROFESSIONALE');
  drawText(
    page,
    'Professionista con oltre 8 anni di esperienza nella gestione di progetti digitali, coordinamento team multidisciplinari',
    { x: 44, y, size: 9.5, font: fonts.sans, color: dark }
  );
  y -= 14;
  drawText(
    page,
    'e ottimizzazione dei processi aziendali. Orientato a risultati misurabili, qualita esecutiva e crescita sostenibile.',
    { x: 44, y, size: 9.5, font: fonts.sans, color: dark }
  );
  y -= 32;

  sectionTitle('ESPERIENZE LAVORATIVE');
  drawText(page, 'Project Manager Lead - [Azienda Innovazione S.p.A.]', { x: 44, y, size: 10.5, font: fonts.sansBold, color: dark });
  drawText(page, 'Gen 2022 - Presente | Milano', { x: 370, y, size: 9, font: fonts.sansBold, color: muted, align: 'right', maxWidth: 181 });
  y -= 16;
  drawText(page, '- Coordinamento di un team di 12 specialisti su roadmap trimestrali B2B e SaaS.', { x: 52, y, size: 9.2, font: fonts.sans, color: muted });
  y -= 14;
  drawText(page, '- Riduzione del 28% dei tempi di consegna grazie a nuovi flussi di revisione e KPI condivisi.', { x: 52, y, size: 9.2, font: fonts.sans, color: muted });
  y -= 14;
  drawText(page, '- Gestione budget annuale superiore a EUR 450.000 e relazioni dirette con clienti direzionali.', { x: 52, y, size: 9.2, font: fonts.sans, color: muted });
  y -= 26;

  drawText(page, 'Operations Specialist - [Gruppo Consulenza Italia]', { x: 44, y, size: 10.5, font: fonts.sansBold, color: dark });
  drawText(page, 'Mar 2019 - Dic 2021 | Bologna', { x: 370, y, size: 9, font: fonts.sansBold, color: muted, align: 'right', maxWidth: 181 });
  y -= 16;
  drawText(page, '- Analisi processi interni e digitalizzazione archivi contrattuali e fatturazione.', { x: 52, y, size: 9.2, font: fonts.sans, color: muted });
  y -= 14;
  drawText(page, '- Supporto operativo al lancio di 6 linee di prodotto sul mercato italiano ed europeo.', { x: 52, y, size: 9.2, font: fonts.sans, color: muted });
  y -= 32;

  sectionTitle('FORMAZIONE E CERTIFICAZIONI');
  drawText(page, 'Laurea Magistrale in Ingegneria Gestionale - Politecnico di Milano', { x: 44, y, size: 10, font: fonts.sansBold, color: dark });
  drawText(page, '2014 - 2019', { x: 440, y, size: 9, font: fonts.sans, color: muted, align: 'right', maxWidth: 111 });
  y -= 16;
  drawText(page, 'Certificazione PMP (Project Management Professional) & Agile Scrum Master', { x: 44, y, size: 9.2, font: fonts.sans, color: muted });
  y -= 32;

  sectionTitle('COMPETENZE CHIAVE & LINGUE');
  page.drawRectangle({ x: 44, y: y - 72, width: 245, height: 78, color: c(248, 250, 252), borderColor: lineCol, borderWidth: 0.8 });
  drawText(page, 'COMPETENZE TECNICHE', { x: 54, y: y - 10, size: 8.5, font: fonts.sansBold, color: teal });
  drawText(page, 'Pianificazione Agile & Waterfall', { x: 54, y: y - 27, size: 9, font: fonts.sans, color: dark });
  drawText(page, 'Analisi KPI, Budget & Controllo Gestione', { x: 54, y: y - 43, size: 9, font: fonts.sans, color: dark });
  drawText(page, 'Suite Office, CRM, Jira & ERP aziendali', { x: 54, y: y - 59, size: 9, font: fonts.sans, color: dark });

  page.drawRectangle({ x: 306, y: y - 72, width: 245, height: 78, color: c(248, 250, 252), borderColor: lineCol, borderWidth: 0.8 });
  drawText(page, 'LINGUE CONOSCIUTE', { x: 316, y: y - 10, size: 8.5, font: fonts.sansBold, color: teal });
  drawText(page, 'Italiano: Madrelingua', { x: 316, y: y - 27, size: 9, font: fonts.sans, color: dark });
  drawText(page, 'Inglese: Fluente (Livello C1)', { x: 316, y: y - 43, size: 9, font: fonts.sans, color: dark });
  drawText(page, 'Francese / Spagnolo: Intermedio (B1)', { x: 316, y: y - 59, size: 9, font: fonts.sans, color: dark });

  drawText(
    page,
    'Autorizzo il trattamento dei dati personali ai sensi del Regolamento UE 2016/679 (GDPR).',
    { x: 44, y: 52, size: 8, font: fonts.sans, color: muted }
  );

  return doc.save();
}

/** 19. LETTERA DI PRESENTAZIONE */
export async function buildLetteraPresentazione(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const fonts = await embedFonts(doc);
  const page = doc.addPage([PAGE_W, PAGE_H]);

  const blue = c(37, 99, 235);
  const dark = c(15, 23, 42);
  const muted = c(71, 85, 105);

  page.drawRectangle({ x: 0, y: PAGE_H - 92, width: PAGE_W, height: 92, color: dark });
  page.drawRectangle({ x: 0, y: PAGE_H - 92, width: PAGE_W, height: 4, color: blue });
  drawText(page, '[NOME COGNOME CANDIDATO]', { x: 48, y: PAGE_H - 42, size: 17, font: fonts.sansBold, color: c(255, 255, 255) });
  drawText(page, 'Milano, Italia  |  +39 333 1234567  |  nome.cognome@email.it', { x: 48, y: PAGE_H - 64, size: 9.2, font: fonts.sans, color: c(203, 213, 225) });

  drawText(page, 'Milano, 15 Marzo 2026', { x: 48, y: PAGE_H - 130, size: 10, font: fonts.sans, color: muted });
  drawText(page, 'Spett.le [Nome Azienda S.p.A.]', { x: 48, y: PAGE_H - 156, size: 10.5, font: fonts.sansBold, color: dark });
  drawText(page, 'Alla c.a. Direzione Risorse Umane / [Nome Selezionatore]', { x: 48, y: PAGE_H - 172, size: 9.8, font: fonts.sans, color: muted });

  page.drawRectangle({ x: 48, y: PAGE_H - 224, width: PAGE_W - 96, height: 30, color: c(239, 246, 255) });
  drawText(page, 'Oggetto: Candidatura per la posizione di [Titolo Posizione / Rif. Annuncio]', { x: 58, y: PAGE_H - 213, size: 10, font: fonts.sansBold, color: blue });

  let y = PAGE_H - 262;
  const paras = [
    'Gentile [Nome / Team Selezione],',
    '',
    'scrivo per sottoporre la mia candidatura in risposta alla posizione aperta per [Ruolo Ricercato] presso la',
    'Vostra azienda. Seguo da tempo la crescita di [Nome Azienda] e condivido pienamente il Vostro approccio',
    'orientato alla qualita e all innovazione continua.',
    '',
    'Negli ultimi [5] anni presso [Azienda Precedente], ho gestito direttamente progetti complessi in ambito',
    '[area di competenza], contribuendo a migliorare del [25%] l efficienza dei flussi operativi e coordinando',
    'con successo team interfunzionali orientati al risultato.',
    '',
    'In abbinamento al Curriculum Vitae allegato, vorrei mettere al servizio del Vostro gruppo le mie competenze',
    'in [competenza chiave 1], [competenza chiave 2] e la capacita di collaborare in contesti dinamici.',
    '',
    'Sarei lieto/a di approfondire il mio profilo in un colloquio conoscitivo, anche da remoto.',
    'Ringrazio sin d ora per l attenzione e porgo i piu cordiali saluti.',
  ];
  for (const line of paras) {
    if (line) drawText(page, line, { x: 48, y, size: 10.2, font: fonts.sans, color: dark });
    y -= 17;
  }

  y -= 24;
  drawText(page, 'Cordiali saluti,', { x: 48, y, size: 10, font: fonts.sans, color: muted });
  drawText(page, '[Nome Cognome]', { x: 48, y: y - 22, size: 11, font: fonts.sansBold, color: dark });
  drawText(page, 'Allegato: Curriculum Vitae aggiornato', { x: 48, y: 64, size: 8.8, font: fonts.sans, color: muted });

  return doc.save();
}

/** 20. LETTERA MOTIVAZIONALE */
export async function buildLetteraMotivazionale(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const fonts = await embedFonts(doc);
  const page = doc.addPage([PAGE_W, PAGE_H]);

  const indigo = c(79, 70, 229);
  const dark = c(15, 23, 42);
  const muted = c(71, 85, 105);

  page.drawRectangle({ x: 48, y: PAGE_H - 70, width: 5, height: 38, color: indigo });
  drawText(page, '[NOME COGNOME]', { x: 62, y: PAGE_H - 44, size: 15, font: fonts.sansBold, color: dark });
  drawText(page, '[Via, CAP Citta]  |  nome.cognome@email.it  |  +39 333 1234567', { x: 62, y: PAGE_H - 61, size: 8.8, font: fonts.sans, color: muted });

  drawText(page, 'Spett.le Commissione / Direzione di [Universita / Ente / Azienda]', { x: 48, y: PAGE_H - 112, size: 10, font: fonts.sansBold, color: dark });
  drawText(page, 'Oggetto: Lettera motivazionale per l ammissione a [Master / Programma / Posizione]', { x: 48, y: PAGE_H - 134, size: 10, font: fonts.sansBold, color: indigo });

  let y = PAGE_H - 174;
  const blocks = [
    ['PERCHE QUESTO PERCORSO', 'Con la presente desidero esprimere la mia forte motivazione nel candidarmi al percorso [Nome Programma / Ruolo]. Il programma rappresenta il naturale proseguimento dei miei studi in [Disciplina] e della mia passione per [Settore].'],
    ['ESPERIENZE E TRAGUARDI FORMATIVI', 'Durante il mio percorso presso [Universita / Azienda], ho approfondito metodologie analitiche e guidato un progetto di ricerca su [Tema], sviluppando autonomia, spirito critico e capacita di problem solving in gruppo.'],
    ['OBIETTIVI E CONTRIBUTO PERSONALE', 'Nel medio termine intendo specializzarmi in [Area Specifica] per portare valore concreto in progetti internazionali ad alto impatto. Porto con me curiosita intellettuale, rigore metodologico ed entusiasmo collaborativo.'],
  ];

  for (const [heading, text] of blocks) {
    drawText(page, heading, { x: 48, y, size: 9.2, font: fonts.sansBold, color: indigo });
    y -= 16;
    // Wrap text neatly ~88 chars per line
    const words = text.split(' ');
    let line = '';
    for (const w of words) {
      if ((line + ' ' + w).trim().length > 86) {
        drawText(page, line.trim(), { x: 48, y, size: 10, font: fonts.serif, color: dark });
        y -= 15.5;
        line = w;
      } else {
        line = (line + ' ' + w).trim();
      }
    }
    if (line) {
      drawText(page, line, { x: 48, y, size: 10, font: fonts.serif, color: dark });
      y -= 15.5;
    }
    y -= 18;
  }

  drawText(page, 'RingraziandoVi per la considerazione accordata alla mia domanda, porgo i piu cordiali saluti.', { x: 48, y: y - 10, size: 10, font: fonts.serif, color: dark });
  drawText(page, '[Citta], 15 Marzo 2026', { x: 48, y: 124, size: 9.5, font: fonts.sans, color: muted });
  drawText(page, '[Nome e Cognome]', { x: 48, y: 92, size: 11, font: fonts.sansBold, color: dark });

  return doc.save();
}

/** 21. PLANNER SETTIMANALE */
export async function buildPlannerSettimanale(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const fonts = await embedFonts(doc);
  const page = doc.addPage([PAGE_W, PAGE_H]);

  const violet = c(124, 58, 237);
  const dark = c(15, 23, 42);
  const muted = c(100, 116, 139);
  const border = c(203, 213, 225);

  page.drawRectangle({ x: 36, y: PAGE_H - 82, width: 523, height: 46, color: violet });
  drawText(page, 'PLANNER SETTIMANALE', { x: 50, y: PAGE_H - 56, size: 16, font: fonts.sansBold, color: c(255, 255, 255) });
  drawText(page, 'Settimana dal [16/03/2026] al [22/03/2026]', { x: 320, y: PAGE_H - 56, size: 10, font: fonts.sansBold, color: c(237, 233, 254), align: 'right', maxWidth: 225 });

  // Left: 7 Day cards (Mon-Sun), Right: Priorities Top 5 + Habits + Notes
  const leftW = 338;
  const rightX = 388;
  const rightW = 171;
  let dy = PAGE_H - 98;

  const days = [
    ['LUNEDI', '09:00 Allineamento settimanale team | 14:30 Revisione bozze'],
    ['MARTEDI', '10:00 Chiamata fornitore | 16:00 Aggiornamento budget'],
    ['MERCOLEDI', '09:30 Sessione focus progetto | 18:00 Palestra / Corsetta'],
    ['GIOVEDI', '11:00 Presentazione cliente | 15:00 Verifica consegne'],
    ['VENERDI', '09:00 Chiusura ticket | 16:30 Riepilogo obiettivi settimana'],
    ['SABATO', 'Commissioni personali e tempo libero'],
    ['DOMENICA', 'Relax, famiglia e preparazione settimana successiva'],
  ];

  days.forEach(([day, sample]) => {
    const h = 92;
    page.drawRectangle({ x: 36, y: dy - h, width: leftW, height: h, color: c(255, 255, 255), borderColor: border, borderWidth: 0.9 });
    page.drawRectangle({ x: 36, y: dy - 20, width: leftW, height: 20, color: c(245, 243, 255) });
    drawText(page, day, { x: 46, y: dy - 13, size: 8.5, font: fonts.sansBold, color: violet });
    drawText(page, sample, { x: 46, y: dy - 38, size: 8.8, font: fonts.sans, color: dark });
    page.drawLine({ start: { x: 46, y: dy - 56 }, end: { x: 364, y: dy - 56 }, thickness: 0.4, color: c(226, 232, 240) });
    page.drawLine({ start: { x: 46, y: dy - 74 }, end: { x: 364, y: dy - 74 }, thickness: 0.4, color: c(226, 232, 240) });
    dy -= h + 8;
  });

  // Right Column: Top Priorities + Habits + Notes
  let ry = PAGE_H - 98;
  page.drawRectangle({ x: rightX, y: ry - 250, width: rightW, height: 250, color: c(248, 250, 252), borderColor: border, borderWidth: 0.9 });
  page.drawRectangle({ x: rightX, y: ry - 22, width: rightW, height: 22, color: dark });
  drawText(page, 'PRIORITA TOP 5', { x: rightX + 10, y: ry - 15, size: 8.5, font: fonts.sansBold, color: c(255, 255, 255) });

  const priorities = [
    ['Inviare preventivo cliente', true],
    ['Completare report Q1', true],
    ['Prenotare visita medica', false],
    ['Aggiornare documenti', false],
    ['Riordinare archivio PDF', false],
  ] as const;
  let py = ry - 42;
  for (const [pLabel, done] of priorities) {
    drawCheckbox(page, rightX + 10, py - 1, done, violet, 8.5);
    drawText(page, pLabel, { x: rightX + 24, y: py, size: 8.5, font: fonts.sans, color: dark });
    page.drawLine({ start: { x: rightX + 10, y: py - 12 }, end: { x: rightX + rightW - 10, y: py - 12 }, thickness: 0.4, color: c(226, 232, 240) });
    py -= 38;
  }

  // Habits tracker box
  const hy = ry - 264;
  page.drawRectangle({ x: rightX, y: hy - 180, width: rightW, height: 180, color: c(255, 255, 255), borderColor: border, borderWidth: 0.9 });
  page.drawRectangle({ x: rightX, y: hy - 22, width: rightW, height: 22, color: violet });
  drawText(page, 'ABITUDINI (L M M G V S D)', { x: rightX + 8, y: hy - 15, size: 8, font: fonts.sansBold, color: c(255, 255, 255) });

  const habits = ['Acqua 2L', 'Lettura 20m', 'Sport / Camminata', 'Zero zuccheri'];
  let habY = hy - 44;
  habits.forEach((hb, hIdx) => {
    drawText(page, hb, { x: rightX + 10, y: habY, size: 8, font: fonts.sansBold, color: dark });
    for (let d = 0; d < 7; d++) {
      drawCheckbox(page, rightX + 10 + d * 21, habY - 15, d < 2 && hIdx === 0, violet, 8);
    }
    habY -= 35;
  });

  // Notes Box
  const ny = hy - 194;
  page.drawRectangle({ x: rightX, y: 52, width: rightW, height: ny - 52, color: c(245, 243, 255), borderColor: c(196, 181, 253), borderWidth: 0.9 });
  drawText(page, 'NOTE & OBIETTIVI', { x: rightX + 10, y: ny - 18, size: 8.5, font: fonts.sansBold, color: violet });
  drawText(page, '[Appunti rapidi, idee o promemoria]', { x: rightX + 10, y: ny - 38, size: 8, font: fonts.sans, color: muted });

  return doc.save();
}

/** 22. AGENDA VISIVA */
export async function buildAgendaVisiva(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const fonts = await embedFonts(doc);
  const page = doc.addPage([PAGE_W, PAGE_H]);

  const sky = c(2, 132, 199);
  const amber = c(217, 119, 6);
  const indigo = c(67, 56, 202);
  const dark = c(15, 23, 42);
  const muted = c(71, 85, 105);

  page.drawRectangle({ x: 40, y: PAGE_H - 86, width: 515, height: 48, color: sky });
  drawText(page, 'AGENDA VISIVA GIORNALIERA', { x: 54, y: PAGE_H - 59, size: 16, font: fonts.sansBold, color: c(255, 255, 255) });
  drawText(page, 'Giorno: [Lunedi 16 Marzo 2026]', { x: 350, y: PAGE_H - 59, size: 9.5, font: fonts.sansBold, color: c(224, 242, 254), align: 'right', maxWidth: 190 });

  const blocks = [
    {
      title: 'MATTINA (07:30 - 12:30)',
      accent: amber,
      bg: c(255, 251, 235),
      iconShape: 'sun',
      tasks: [
        ['07:30 - Risveglio, colazione e preparazione', true],
        ['09:00 - Attivita principale / Scuola o Lavoro focus', true],
        ['11:15 - Pausa breve e verifica messaggi urgenti', false],
      ] as const,
    },
    {
      title: 'POMERIGGIO (13:00 - 18:30)',
      accent: sky,
      bg: c(240, 249, 255),
      iconShape: 'clock',
      tasks: [
        ['13:00 - Pranzo equilibrato e riposo 20 minuti', false],
        ['14:30 - Riunioni / Compiti / Commissioni esterne', false],
        ['17:00 - Sport o passeggiata all aria aperta', false],
      ] as const,
    },
    {
      title: 'SERA (19:00 - 22:30)',
      accent: indigo,
      bg: c(238, 242, 255),
      iconShape: 'star',
      tasks: [
        ['19:30 - Cena e riordino veloce casa / scrivania', false],
        ['21:00 - Tempo libero, lettura o hobby creativo', false],
        ['22:15 - Preparazione vestiti e zaino per domani', false],
      ] as const,
    },
  ];

  let y = PAGE_H - 110;
  for (const blk of blocks) {
    const h = 192;
    page.drawRectangle({ x: 40, y: y - h, width: 515, height: h, color: blk.bg, borderColor: blk.accent, borderWidth: 1.1 });
    page.drawRectangle({ x: 40, y: y - 28, width: 515, height: 28, color: blk.accent });
    drawText(page, blk.title, { x: 54, y: y - 18, size: 10.5, font: fonts.sansBold, color: c(255, 255, 255) });

    // Left visual icon badge inside block
    const ix = 76;
    const iy = y - 108;
    page.drawRectangle({ x: 54, y: iy - 34, width: 66, height: 68, color: c(255, 255, 255), borderColor: blk.accent, borderWidth: 0.9 });
    if (blk.iconShape === 'sun') {
      page.drawCircle({ x: ix + 11, y: iy, size: 14, color: amber });
    } else if (blk.iconShape === 'clock') {
      page.drawCircle({ x: ix + 11, y: iy, size: 15, borderColor: sky, borderWidth: 2, color: c(255, 255, 255) });
      page.drawLine({ start: { x: ix + 11, y: iy }, end: { x: ix + 11, y: iy + 9 }, thickness: 1.8, color: sky });
      page.drawLine({ start: { x: ix + 11, y: iy }, end: { x: ix + 19, y: iy }, thickness: 1.8, color: sky });
    } else {
      drawVectorStar(page, ix + 11, iy, 15, indigo);
    }

    // 3 Task Cards inside row
    let ty = y - 54;
    for (const [label, done] of blk.tasks) {
      page.drawRectangle({ x: 134, y: ty - 28, width: 405, height: 32, color: c(255, 255, 255), borderColor: c(203, 213, 225), borderWidth: 0.7 });
      drawCheckbox(page, 146, ty - 17, done, blk.accent, 11);
      drawText(page, label, { x: 168, y: ty - 14, size: 10, font: fonts.sans, color: dark });
      ty -= 46;
    }

    y -= h + 18;
  }

  page.drawRectangle({ x: 40, y: 42, width: 515, height: 48, color: c(248, 250, 252), borderColor: c(203, 213, 225), borderWidth: 0.8 });
  drawText(page, 'UMORE / ENERGIA DELLA GIORNATA:  [ Ottima ]   [ Buona ]   [ Da ricaricare ]', { x: 54, y: 62, size: 9.5, font: fonts.sansBold, color: muted });

  return doc.save();
}

/** 23. MENU SETTIMANALE */
export async function buildMenuSettimanale(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const fonts = await embedFonts(doc);
  const page = doc.addPage([PAGE_W, PAGE_H]);

  const emerald = c(5, 150, 105);
  const dark = c(15, 23, 42);
  const muted = c(71, 85, 105);
  const border = c(203, 213, 225);

  page.drawRectangle({ x: 36, y: PAGE_H - 84, width: 523, height: 48, color: emerald });
  drawText(page, 'MENU SETTIMANALE & LISTA DELLA SPESA', { x: 50, y: PAGE_H - 57, size: 15.5, font: fonts.sansBold, color: c(255, 255, 255) });
  drawText(page, 'Pianificazione pasti equilibrati (Lun - Dom)', { x: 340, y: PAGE_H - 57, size: 9.5, font: fonts.sansBold, color: c(209, 250, 229), align: 'right', maxWidth: 205 });

  // Table Header
  const tTop = PAGE_H - 102;
  page.drawRectangle({ x: 36, y: tTop - 24, width: 523, height: 24, color: dark });
  drawText(page, 'GIORNO', { x: 44, y: tTop - 15, size: 8.2, font: fonts.sansBold, color: c(255, 255, 255) });
  drawText(page, 'COLAZIONE', { x: 112, y: tTop - 15, size: 8.2, font: fonts.sansBold, color: c(255, 255, 255) });
  drawText(page, 'PRANZO', { x: 256, y: tTop - 15, size: 8.2, font: fonts.sansBold, color: c(255, 255, 255) });
  drawText(page, 'CENA', { x: 410, y: tTop - 15, size: 8.2, font: fonts.sansBold, color: c(255, 255, 255) });

  const meals = [
    ['Lunedi', 'Yogurt, avena e frutta', 'Pasta al pomodoro e basilico', 'Salmone al forno con zucchine'],
    ['Martedi', 'Pane integrale e marmellata', 'Insalata di farro e ceci', 'Frittata agli spinaci e pane'],
    ['Mercoledi', 'Latte, caffe e biscotti', 'Riso basmati con pollo e curry', 'Vellutata di zucca e crostini'],
    ['Giovedi', 'Porridge con miele e noci', 'Pasta pesto e fagiolini', 'Petto di tacchino e insalata'],
    ['Venerdi', 'Spremuta e toast integrale', 'Orata al limone e patate', 'Pizza fatta in casa / Margherita'],
    ['Sabato', 'Cappuccino e brioche', 'Tagliatelle ai funghi porcini', 'Zuppa di legumi e cereali'],
    ['Domenica', 'Pancake con frutta fresca', 'Lasagne / Pranzo in famiglia', 'Passato di verdure leggero'],
  ];

  let cy = tTop - 24;
  meals.forEach((m, idx) => {
    const rh = 52;
    if (idx % 2 === 1) page.drawRectangle({ x: 36, y: cy - rh, width: 523, height: rh, color: c(240, 253, 244) });
    page.drawRectangle({ x: 36, y: cy - rh, width: 523, height: rh, borderColor: border, borderWidth: 0.6 });
    drawText(page, m[0], { x: 44, y: cy - 28, size: 9.2, font: fonts.sansBold, color: emerald });
    drawText(page, m[1], { x: 112, y: cy - 28, size: 8.4, font: fonts.sans, color: dark });
    drawText(page, m[2], { x: 256, y: cy - 28, size: 8.4, font: fonts.sans, color: dark });
    drawText(page, m[3], { x: 410, y: cy - 28, size: 8.4, font: fonts.sans, color: dark });
    cy -= rh;
  });

  // Grocery List Box
  const shopTop = cy - 18;
  page.drawRectangle({ x: 36, y: 42, width: 523, height: shopTop - 42, color: c(248, 250, 252), borderColor: emerald, borderWidth: 1 });
  page.drawRectangle({ x: 36, y: shopTop - 24, width: 523, height: 24, color: emerald });
  drawText(page, 'LISTA DELLA SPESA SETTIMANALE', { x: 48, y: shopTop - 16, size: 9, font: fonts.sansBold, color: c(255, 255, 255) });

  const cats = [
    ['FRUTTA & VERDURA', ['Zucchine, spinaci, zucca', 'Pomodori e insalata mista', 'Mele, banane, limoni']],
    ['PROTEINE & FRESCHI', ['Salmone / Filetti di orata', 'Petto di pollo / tacchino', 'Uova (6 pz) e yogurt greco']],
    ['DISPENSA & CEREALI', ['Pasta integrale & Riso', 'Farro, ceci e legumi secchi', 'Olio EVO, pane, farina']],
  ] as const;

  cats.forEach(([title, list], idx) => {
    const bx = 48 + idx * 172;
    drawText(page, title, { x: bx, y: shopTop - 42, size: 8, font: fonts.sansBold, color: emerald });
    list.forEach((item, i) => {
      const iy = shopTop - 62 - i * 24;
      drawCheckbox(page, bx, iy - 1, false, emerald, 8);
      drawText(page, item, { x: bx + 13, y: iy, size: 8.2, font: fonts.sans, color: dark });
    });
  });

  drawText(page, 'Note dieta / allergie: [Modificabile direttamente in Edita.PDF]', { x: 48, y: 52, size: 8, font: fonts.sans, color: muted });

  return doc.save();
}

/** 24. CALENDARIO 2026 (12 mesi reali esatti su griglia 3x4) */
export async function buildCalendario2026(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const fonts = await embedFonts(doc);
  const page = doc.addPage([PAGE_W, PAGE_H]);

  const blue = c(37, 99, 235);
  const red = c(220, 38, 38);
  const dark = c(15, 23, 42);
  const muted = c(100, 116, 139);
  const border = c(203, 213, 225);

  page.drawRectangle({ x: 32, y: PAGE_H - 76, width: 531, height: 44, color: blue });
  drawText(page, 'CALENDARIO ANNUALE 2026', { x: 46, y: PAGE_H - 52, size: 17, font: fonts.sansBold, color: c(255, 255, 255) });
  drawText(page, 'Tutti i 12 mesi con festivita italiane - Modificabile in Edita.PDF', {
    x: 270,
    y: PAGE_H - 52,
    size: 8.8,
    font: fonts.sans,
    color: c(219, 234, 254),
    align: 'right',
    maxWidth: 280,
  });

  const months = [
    'GENNAIO', 'FEBBRAIO', 'MARZO', 'APRILE',
    'MAGGIO', 'GIUGNO', 'LUGLIO', 'AGOSTO',
    'SETTEMBRE', 'OTTOBRE', 'NOVEMBRE', 'DICEMBRE',
  ];
  // Italian fixed holidays + Easter Monday 2026 (Pasqua 5 Aprile, Pasquetta 6 Aprile)
  const holidays = new Set([
    '0-1', '0-6', '3-5', '3-6', '3-25', '4-1', '5-2', '7-15', '10-1', '11-8', '11-25', '11-26',
  ]);

  const cols = 3;
  const cardW = 169;
  const cardH = 152;
  const gapX = 12;
  const gapY = 12;
  const startX = 32;
  const startY = PAGE_H - 92;

  for (let m = 0; m < 12; m++) {
    const col = m % cols;
    const row = Math.floor(m / cols);
    const x = startX + col * (cardW + gapX);
    const yTop = startY - row * (cardH + gapY);

    page.drawRectangle({ x, y: yTop - cardH, width: cardW, height: cardH, color: c(255, 255, 255), borderColor: border, borderWidth: 0.8 });
    page.drawRectangle({ x, y: yTop - 20, width: cardW, height: 20, color: c(239, 246, 255) });
    drawText(page, `${months[m]} 2026`, { x: x + 8, y: yTop - 13, size: 8.5, font: fonts.sansBold, color: blue });

    const wdLabels = ['L', 'M', 'M', 'G', 'V', 'S', 'D'];
    const cellW = (cardW - 12) / 7;
    wdLabels.forEach((lbl, wi) => {
      drawText(page, lbl, {
        x: x + 6 + wi * cellW,
        y: yTop - 33,
        size: 7,
        font: fonts.sansBold,
        color: wi === 6 ? red : muted,
        align: 'center',
        maxWidth: cellW,
      });
    });

    const firstDayJs = new Date(2026, m, 1).getDay(); // 0=Sun..6=Sat
    const mondayOffset = (firstDayJs + 6) % 7; // 0=Mon..6=Sun
    const daysInMonth = new Date(2026, m + 1, 0).getDate();

    for (let d = 1; d <= daysInMonth; d++) {
      const idx = mondayOffset + (d - 1);
      const dCol = idx % 7;
      const dRow = Math.floor(idx / 7);
      const isHoliday = dCol === 6 || holidays.has(`${m}-${d}`);
      const dx = x + 6 + dCol * cellW;
      const dy = yTop - 50 - dRow * 17;
      drawText(page, String(d), {
        x: dx,
        y: dy,
        size: 7.5,
        font: isHoliday ? fonts.sansBold : fonts.sans,
        color: isHoliday ? red : dark,
        align: 'center',
        maxWidth: cellW,
      });
    }
  }

  // Footer holiday/notes bar
  page.drawRectangle({ x: 32, y: 36, width: 531, height: 54, color: c(248, 250, 252), borderColor: border, borderWidth: 0.8 });
  drawText(page, 'PRINCIPALI FESTIVITA 2026 & NOTE PERSONALI', { x: 42, y: 74, size: 8, font: fonts.sansBold, color: blue });
  drawText(
    page,
    '1 Gen (Capodanno) | 6 Gen (Epifania) | 5-6 Apr (Pasqua e Pasquetta) | 25 Apr | 1 Mag | 2 Giu | 15 Ago | 1 Nov | 8 Dic | 25-26 Dic',
    { x: 42, y: 58, size: 7.8, font: fonts.sans, color: dark }
  );
  drawText(page, 'Ricorrenze / ferie personali: [Inserire date importanti qui in Edita.PDF]', { x: 42, y: 44, size: 7.8, font: fonts.sans, color: muted });

  return doc.save();
}

/** 25. ETICHETTE A4 (Griglia 2x5 = 10 etichette fustellate) */
export async function buildEtichette(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const fonts = await embedFonts(doc);
  const page = doc.addPage([PAGE_W, PAGE_H]);

  const indigo = c(79, 70, 229);
  const dark = c(15, 23, 42);
  const muted = c(100, 116, 139);

  drawText(page, 'MODELLO ETICHETTE ADESIVE A4 (10 RIQUADRI 2x5)', {
    x: 34,
    y: PAGE_H - 34,
    size: 10.5,
    font: fonts.sansBold,
    color: indigo,
  });

  const labelW = 256;
  const labelH = 142;
  const gapX = 15;
  const gapY = 14;
  const startX = 34;
  const startY = PAGE_H - 50;

  const samples = [
    ['ARCHIVIO FATTURE 2026', 'COD-001', 'Documenti fiscali Q1 - Q2'],
    ['CONTRATTI FORNITORI', 'COD-002', 'Accordi commerciali attivi'],
    ['SPEDIZIONE PRIORITARIA', 'BOX-003', 'Destinatario: [Nome Cognome]'],
    ['CAMPIONARIO PRODOTTI', 'BOX-004', 'Linea Estate / Autunno'],
    ['DOCUMENTI PERSONALI', 'ARC-005', 'Assicurazioni e garanzie'],
    ['FARINA TIPO 00 (BIO)', 'CUC-006', 'Scadenza: 12/2026'],
    ['CAFFE MACINATO', 'CUC-007', 'Tostatura media arabica'],
    ['MATERIALE UFFICIO', 'UFF-008', 'Cancelleria e toner'],
    ['ARCHIVIO BANCARIO', 'FIN-009', 'Estratti conto mensili'],
    ['ETICHETTA LIBERA', 'TAG-010', 'Testo personalizzabile'],
  ];

  samples.forEach(([title, code, desc], idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const x = startX + col * (labelW + gapX);
    const yTop = startY - row * (labelH + gapY);

    page.drawRectangle({
      x,
      y: yTop - labelH,
      width: labelW,
      height: labelH,
      color: c(255, 255, 255),
      borderColor: c(148, 163, 184),
      borderWidth: 0.9,
      borderDashArray: [4, 3],
    });
    page.drawRectangle({ x: x + 1, y: yTop - 30, width: labelW - 2, height: 29, color: c(238, 242, 255) });
    drawText(page, code, { x: x + 12, y: yTop - 19, size: 8.5, font: fonts.mono, color: indigo });
    drawText(page, 'EDITABILE', { x: x + labelW - 72, y: yTop - 19, size: 7.5, font: fonts.sansBold, color: muted, align: 'right', maxWidth: 60 });

    drawText(page, title, { x: x + 12, y: yTop - 62, size: 12, font: fonts.sansBold, color: dark });
    page.drawLine({ start: { x: x + 12, y: yTop - 74 }, end: { x: x + labelW - 12, y: yTop - 74 }, thickness: 0.6, color: c(226, 232, 240) });
    drawText(page, desc, { x: x + 12, y: yTop - 96, size: 9.5, font: fonts.sans, color: muted });
    drawText(page, 'Note: [____________________________]', { x: x + 12, y: yTop - 122, size: 8.2, font: fonts.sans, color: muted });
  });

  return doc.save();
}

/** 26. BIGLIETTO DI NATALE */
export async function buildBigliettoNatale(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const fonts = await embedFonts(doc);
  const page = doc.addPage([PAGE_W, PAGE_H]);

  const red = c(185, 28, 28);
  const gold = c(217, 119, 6);
  const green = c(21, 128, 61);
  const cream = c(255, 251, 245);
  const dark = c(30, 41, 59);

  page.drawRectangle({ x: 0, y: 0, width: PAGE_W, height: PAGE_H, color: cream });
  page.drawRectangle({ x: 26, y: 26, width: PAGE_W - 52, height: PAGE_H - 52, borderColor: red, borderWidth: 2.5 });
  page.drawRectangle({ x: 34, y: 34, width: PAGE_W - 68, height: PAGE_H - 68, borderColor: gold, borderWidth: 1 });

  // Top Header Stars
  drawVectorStar(page, 90, PAGE_H - 86, 12, gold);
  drawVectorStar(page, PAGE_W - 90, PAGE_H - 86, 12, gold);

  // Vector Stylized Christmas Tree in Center Top
  const tx = PAGE_W / 2;
  const ty = PAGE_H - 280;
  // Trunk
  page.drawRectangle({ x: tx - 14, y: ty - 34, width: 28, height: 36, color: c(146, 64, 14) });
  // 3 Green Layers built with horizontal stepped triangles/bars
  for (let i = 0; i < 24; i++) {
    const w = 136 - i * 5;
    page.drawRectangle({ x: tx - w / 2, y: ty + i * 3, width: w, height: 3.5, color: green });
  }
  for (let i = 0; i < 20; i++) {
    const w = 104 - i * 4.8;
    page.drawRectangle({ x: tx - w / 2, y: ty + 56 + i * 3, width: w, height: 3.5, color: green });
  }
  for (let i = 0; i < 16; i++) {
    const w = 72 - i * 4.4;
    page.drawRectangle({ x: tx - w / 2, y: ty + 104 + i * 3, width: w, height: 3.5, color: green });
  }
  // Tree ornaments + top star
  page.drawCircle({ x: tx - 22, y: ty + 24, size: 6, color: red });
  page.drawCircle({ x: tx + 24, y: ty + 32, size: 6, color: gold });
  page.drawCircle({ x: tx - 12, y: ty + 74, size: 5.5, color: gold });
  page.drawCircle({ x: tx + 14, y: ty + 86, size: 5.5, color: red });
  drawVectorStar(page, tx, ty + 165, 16, gold);

  drawText(page, 'BUON NATALE', { x: 48, y: 440, size: 32, font: fonts.serifBold, color: red, align: 'center', maxWidth: PAGE_W - 96 });
  drawText(page, 'e Felice Anno Nuovo 2026!', { x: 48, y: 404, size: 18, font: fonts.serif, color: gold, align: 'center', maxWidth: PAGE_W - 96 });

  page.drawLine({ start: { x: 140, y: 378 }, end: { x: PAGE_W - 140, y: 378 }, thickness: 1, color: gold });

  drawText(page, 'Caro/a [Nome Destinatario],', { x: 64, y: 332, size: 14, font: fonts.serifBold, color: dark, align: 'center', maxWidth: PAGE_W - 128 });
  drawText(
    page,
    'che queste feste possano portare calore, serenita e momenti indimenticabili',
    { x: 64, y: 294, size: 12.5, font: fonts.serif, color: dark, align: 'center', maxWidth: PAGE_W - 128 }
  );
  drawText(
    page,
    'insieme alle persone che ami. Tantissimi auguri di cuore per un anno radioso!',
    { x: 64, y: 272, size: 12.5, font: fonts.serif, color: dark, align: 'center', maxWidth: PAGE_W - 128 }
  );

  drawText(page, 'Con affetto,', { x: 64, y: 182, size: 12, font: fonts.serif, color: c(100, 116, 139), align: 'center', maxWidth: PAGE_W - 128 });
  drawText(page, '[Il Tuo Nome / La Tua Famiglia]', { x: 64, y: 152, size: 15, font: fonts.serifBold, color: red, align: 'center', maxWidth: PAGE_W - 128 });

  return doc.save();
}

/** 27. BIGLIETTO PASQUALE */
export async function buildBigliettoPasquale(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const fonts = await embedFonts(doc);
  const page = doc.addPage([PAGE_W, PAGE_H]);

  const green = c(22, 163, 74);
  const yellow = c(234, 179, 8);
  const pink = c(219, 39, 119);
  const sky = c(14, 165, 233);
  const dark = c(30, 41, 59);

  page.drawRectangle({ x: 0, y: 0, width: PAGE_W, height: PAGE_H, color: c(247, 254, 249) });
  page.drawRectangle({ x: 28, y: 28, width: PAGE_W - 56, height: PAGE_H - 56, borderColor: green, borderWidth: 2 });
  page.drawRectangle({ x: 36, y: 36, width: PAGE_W - 72, height: PAGE_H - 72, borderColor: yellow, borderWidth: 1 });

  // 3 Decorative Pastel Vector Easter Eggs at Top
  const eggs = [
    { x: PAGE_W / 2 - 96, y: PAGE_H - 210, fill: c(253, 224, 71), stripe: pink },
    { x: PAGE_W / 2, y: PAGE_H - 195, fill: c(249, 168, 212), stripe: green },
    { x: PAGE_W / 2 + 96, y: PAGE_H - 210, fill: c(125, 211, 252), stripe: yellow },
  ];
  for (const egg of eggs) {
    page.drawEllipse({ x: egg.x, y: egg.y, xScale: 34, yScale: 46, color: egg.fill, borderColor: dark, borderWidth: 1 });
    page.drawRectangle({ x: egg.x - 30, y: egg.y - 5, width: 60, height: 10, color: egg.stripe });
    page.drawCircle({ x: egg.x - 12, y: egg.y + 18, size: 4, color: c(255, 255, 255) });
    page.drawCircle({ x: egg.x + 12, y: egg.y + 18, size: 4, color: c(255, 255, 255) });
  }

  drawText(page, 'BUONA PASQUA!', { x: 48, y: 472, size: 30, font: fonts.serifBold, color: green, align: 'center', maxWidth: PAGE_W - 96 });
  drawText(page, 'Auguri di gioia, rinascita e primavera', { x: 48, y: 438, size: 15, font: fonts.serif, color: pink, align: 'center', maxWidth: PAGE_W - 96 });

  page.drawLine({ start: { x: 150, y: 412 }, end: { x: PAGE_W - 150, y: 412 }, thickness: 1, color: yellow });

  drawText(page, 'A [Nome Destinatario],', { x: 64, y: 360, size: 14, font: fonts.serifBold, color: dark, align: 'center', maxWidth: PAGE_W - 128 });
  drawText(
    page,
    'ti auguro di trascorrere una Pasqua serena, circondata dal sorriso',
    { x: 64, y: 320, size: 12.5, font: fonts.serif, color: dark, align: 'center', maxWidth: PAGE_W - 128 }
  );
  drawText(
    page,
    'delle persone care e dalla luce di una splendida primavera.',
    { x: 64, y: 298, size: 12.5, font: fonts.serif, color: dark, align: 'center', maxWidth: PAGE_W - 128 }
  );

  drawText(page, 'Un abbraccio sincero,', { x: 64, y: 204, size: 12, font: fonts.serif, color: sky, align: 'center', maxWidth: PAGE_W - 128 });
  drawText(page, '[Il Tuo Nome]', { x: 64, y: 174, size: 15, font: fonts.serifBold, color: green, align: 'center', maxWidth: PAGE_W - 128 });

  return doc.save();
}

/** 28. BUONO REGALO (Gift Voucher) */
export async function buildBuonoRegalo(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const fonts = await embedFonts(doc);
  const page = doc.addPage([PAGE_W, PAGE_H]);

  const gold = c(217, 119, 6);
  const dark = c(15, 23, 42);
  const muted = c(71, 85, 105);

  // Decorative landscape-style voucher card centered prominently on A4
  const vx = 42;
  const vy = 220;
  const vw = PAGE_W - 84;
  const vh = 420;

  page.drawRectangle({ x: vx, y: vy, width: vw, height: vh, color: c(255, 251, 235), borderColor: gold, borderWidth: 2.5 });
  page.drawRectangle({ x: vx + 10, y: vy + 10, width: vw - 20, height: vh - 20, borderColor: dark, borderWidth: 0.8, color: c(255, 255, 255) });

  // Top Banner inside voucher
  page.drawRectangle({ x: vx + 10, y: vy + vh - 96, width: vw - 20, height: 86, color: dark });
  drawText(page, 'BUONO REGALO', { x: vx + 28, y: vy + vh - 52, size: 22, font: fonts.sansBold, color: c(255, 255, 255) });
  drawText(page, 'GIFT VOUCHER PERSONALE', { x: vx + 28, y: vy + vh - 72, size: 10, font: fonts.sansBold, color: c(253, 224, 71) });

  // Value Badge
  page.drawRectangle({ x: vx + vw - 165, y: vy + vh - 82, width: 138, height: 56, color: gold });
  drawText(page, 'VALORE', { x: vx + vw - 160, y: vy + vh - 44, size: 8.5, font: fonts.sansBold, color: c(255, 251, 235), align: 'center', maxWidth: 128 });
  drawText(page, '€ 100,00', { x: vx + vw - 160, y: vy + vh - 68, size: 19, font: fonts.sansBold, color: c(255, 255, 255), align: 'center', maxWidth: 128 });

  let y = vy + vh - 142;
  drawText(page, 'DEDICATO A:', { x: vx + 32, y, size: 9, font: fonts.sansBold, color: gold });
  drawText(page, '[Nome e Cognome Destinatario]', { x: vx + 140, y, size: 13, font: fonts.serifBold, color: dark });
  page.drawLine({ start: { x: vx + 140, y: y - 6 }, end: { x: vx + vw - 32, y: y - 6 }, thickness: 0.7, color: c(203, 213, 225) });

  y -= 44;
  drawText(page, 'OFFERTO DA:', { x: vx + 32, y, size: 9, font: fonts.sansBold, color: gold });
  drawText(page, '[Nome di chi regala]', { x: vx + 140, y, size: 12, font: fonts.serif, color: dark });
  page.drawLine({ start: { x: vx + 140, y: y - 6 }, end: { x: vx + vw - 32, y: y - 6 }, thickness: 0.7, color: c(203, 213, 225) });

  y -= 48;
  page.drawRectangle({ x: vx + 32, y: y - 74, width: vw - 64, height: 74, color: c(248, 250, 252), borderColor: c(226, 232, 240), borderWidth: 0.8 });
  drawText(page, 'VALIDO PER:', { x: vx + 44, y: y - 20, size: 8.5, font: fonts.sansBold, color: gold });
  drawText(page, '[Cena gourmet per due / Trattamento benessere / Acquisto libero in negozio]', { x: vx + 44, y: y - 40, size: 10.5, font: fonts.sansBold, color: dark });
  drawText(page, 'Presso: [Nome Attivita o Negozio - Indirizzo Citta]', { x: vx + 44, y: y - 58, size: 9.2, font: fonts.sans, color: muted });

  y -= 108;
  drawText(page, 'CODICE VOUCHER: GIFT-2026-8421', { x: vx + 32, y, size: 9.5, font: fonts.mono, color: dark });
  drawText(page, 'Valido fino al: [31/12/2026]', { x: vx + 280, y, size: 9.5, font: fonts.sansBold, color: gold, align: 'right', maxWidth: vw - 312 });

  drawText(page, 'Ritaglia lungo il bordo o invia il PDF personalizzato al destinatario.', {
    x: 48,
    y: 168,
    size: 9,
    font: fonts.sans,
    color: muted,
    align: 'center',
    maxWidth: PAGE_W - 96,
  });

  return doc.save();
}

/** 29. CARTELLA DELLA TOMBOLA (2 cartelle classiche 3x9 su un A4) */
export async function buildCartellaTombola(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const fonts = await embedFonts(doc);
  const page = doc.addPage([PAGE_W, PAGE_H]);

  const red = c(220, 38, 38);
  const dark = c(15, 23, 42);
  const muted = c(100, 116, 139);

  drawText(page, 'CARTELLE DELLA TOMBOLA TRADIZIONALE', {
    x: 36,
    y: PAGE_H - 46,
    size: 16,
    font: fonts.sansBold,
    color: red,
    align: 'center',
    maxWidth: PAGE_W - 72,
  });
  drawText(page, 'Ogni numero e ogni intestazione sono modificabili direttamente in Edita.PDF', {
    x: 36,
    y: PAGE_H - 64,
    size: 9,
    font: fonts.sans,
    color: muted,
    align: 'center',
    maxWidth: PAGE_W - 72,
  });

  const cards: { title: string; grid: (number | null)[][] }[] = [
    {
      title: 'CARTELLA N. 01 - SERIE ROSSA',
      grid: [
        [3, null, 24, 31, null, 52, null, 74, null],
        [null, 14, 28, null, 45, null, 63, null, 81],
        [9, 18, null, 37, null, 59, null, 78, 90],
      ],
    },
    {
      title: 'CARTELLA N. 02 - SERIE ORO',
      grid: [
        [5, 12, null, null, 41, null, 60, 72, null],
        [null, 19, 25, 34, null, 54, null, null, 86],
        [8, null, 29, null, 48, 57, 68, null, 89],
      ],
    },
  ];

  const cardW = 513;
  const cellW = cardW / 9;
  const cellH = 68;
  const cardX = 41;

  cards.forEach((card, cIdx) => {
    const topY = PAGE_H - 108 - cIdx * 330;
    const accent = cIdx === 0 ? red : c(217, 119, 6);
    const soft = cIdx === 0 ? c(254, 242, 242) : c(255, 251, 235);

    page.drawRectangle({
      x: cardX - 8,
      y: topY - (cellH * 3 + 50),
      width: cardW + 16,
      height: cellH * 3 + 58,
      color: c(255, 255, 255),
      borderColor: accent,
      borderWidth: 2,
    });
    page.drawRectangle({ x: cardX, y: topY - 26, width: cardW, height: 26, color: accent });
    drawText(page, card.title, { x: cardX + 12, y: topY - 17, size: 10, font: fonts.sansBold, color: c(255, 255, 255) });
    drawText(page, 'Giocatore: [________________]', {
      x: cardX + cardW - 190,
      y: topY - 17,
      size: 9,
      font: fonts.sansBold,
      color: c(255, 255, 255),
      align: 'right',
      maxWidth: 178,
    });

    const gridTop = topY - 34;
    for (let r = 0; r < 3; r++) {
      for (let col = 0; col < 9; col++) {
        const val = card.grid[r][col];
        const cx = cardX + col * cellW;
        const cy = gridTop - (r + 1) * cellH;
        page.drawRectangle({
          x: cx,
          y: cy,
          width: cellW,
          height: cellH,
          color: val === null ? soft : c(255, 255, 255),
          borderColor: accent,
          borderWidth: 1,
        });
        if (val !== null) {
          drawText(page, String(val), {
            x: cx,
            y: cy + 25,
            size: 20,
            font: fonts.sansBold,
            color: dark,
            align: 'center',
            maxWidth: cellW,
          });
        }
      }
    }
  });

  drawText(page, 'Premi classici: Ambo - Terno - Quaterna - Cinquina - Tombola!', {
    x: 36,
    y: 52,
    size: 9.5,
    font: fonts.sansBold,
    color: dark,
    align: 'center',
    maxWidth: PAGE_W - 72,
  });

  return doc.save();
}

/** 30. LETTERA A BABBO NATALE */
export async function buildLetteraBabboNatale(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const fonts = await embedFonts(doc);
  const page = doc.addPage([PAGE_W, PAGE_H]);

  const red = c(220, 38, 38);
  const green = c(21, 128, 61);
  const gold = c(217, 119, 6);
  const dark = c(30, 41, 59);
  const muted = c(100, 116, 139);

  page.drawRectangle({ x: 0, y: 0, width: PAGE_W, height: PAGE_H, color: c(255, 253, 249) });
  page.drawRectangle({ x: 28, y: 28, width: PAGE_W - 56, height: PAGE_H - 56, borderColor: red, borderWidth: 2 });
  page.drawRectangle({ x: 35, y: 35, width: PAGE_W - 70, height: PAGE_H - 70, borderColor: green, borderWidth: 1, borderDashArray: [6, 4] });

  // North Pole Stamp on top right
  page.drawCircle({ x: PAGE_W - 92, y: PAGE_H - 94, size: 32, borderColor: red, borderWidth: 1.5, color: c(254, 242, 242) });
  drawText(page, 'POLO NORD', { x: PAGE_W - 122, y: PAGE_H - 90, size: 8, font: fonts.sansBold, color: red, align: 'center', maxWidth: 60 });
  drawText(page, 'POSTA ELFI', { x: PAGE_W - 122, y: PAGE_H - 103, size: 7, font: fonts.sans, color: green, align: 'center', maxWidth: 60 });

  drawVectorStar(page, 82, PAGE_H - 94, 14, gold);
  drawText(page, 'LETTERA A BABBO NATALE', { x: 48, y: PAGE_H - 102, size: 22, font: fonts.serifBold, color: red, align: 'center', maxWidth: PAGE_W - 96 });
  drawText(page, 'Officina dei Regali - Circolo Polare Artico', { x: 48, y: PAGE_H - 124, size: 10, font: fonts.serif, color: green, align: 'center', maxWidth: PAGE_W - 96 });

  let y = PAGE_H - 178;
  drawText(page, 'Caro Babbo Natale,', { x: 58, y, size: 15, font: fonts.serifBold, color: red });
  y -= 28;
  drawText(page, 'Mi chiamo [Nome Bambino/a], ho [__] anni e ti scrivo dalla citta di [Citta].', { x: 58, y, size: 11, font: fonts.serif, color: dark });
  y -= 26;
  drawText(page, 'Quest anno mi sono comportato/a:', { x: 58, y, size: 10.5, font: fonts.sansBold, color: green });
  drawCheckbox(page, 258, y - 1, true, green, 10);
  drawText(page, 'Benissimo!', { x: 274, y, size: 10.5, font: fonts.sansBold, color: dark });
  drawCheckbox(page, 355, y - 1, false, gold, 10);
  drawText(page, 'Abbastanza bene', { x: 371, y, size: 10.5, font: fonts.sans, color: dark });

  y -= 32;
  page.drawRectangle({ x: 54, y: y - 110, width: PAGE_W - 108, height: 110, color: c(255, 255, 255), borderColor: c(226, 232, 240), borderWidth: 1 });
  drawText(page, 'ECCO COSA HO FATTO DI BELLO QUEST ANNO:', { x: 66, y: y - 20, size: 9, font: fonts.sansBold, color: green });
  drawText(page, '[Ho aiutato mamma e papa, mi sono impegnato/a a scuola e ho fatto tante belle scoperte...]', { x: 66, y: y - 42, size: 10.2, font: fonts.serif, color: dark });
  drawText(page, '[Spazio libero per scrivere un messaggio speciale alle renne e agli elfi.]', { x: 66, y: y - 72, size: 10, font: fonts.serif, color: muted });

  y -= 142;
  drawText(page, 'I MIEI DESIDERI PER NATALE', { x: 58, y, size: 11, font: fonts.sansBold, color: red });
  y -= 26;
  const wishes = [
    '1. [Primo desiderio speciale...]',
    '2. [Secondo desiderio speciale...]',
    '3. [Terzo desiderio o sorpresa per tutta la famiglia...]',
  ];
  for (const w of wishes) {
    drawVectorStar(page, 66, y + 4, 6, gold);
    drawText(page, w, { x: 82, y, size: 11, font: fonts.serif, color: dark });
    page.drawLine({ start: { x: 82, y: y - 7 }, end: { x: PAGE_W - 58, y: y - 7 }, thickness: 0.6, color: c(226, 232, 240) });
    y -= 34;
  }

  y -= 16;
  drawText(page, 'La sera della Vigilia ti lascero vicino all albero: [latte caldo, biscotti e una carota per Rudolph!]', {
    x: 58,
    y,
    size: 10,
    font: fonts.serif,
    color: dark,
  });

  drawText(page, 'Un grande abbraccio,', { x: 320, y: 120, size: 11, font: fonts.serif, color: muted });
  drawText(page, '[Firma / Nome Bambino/a]', { x: 320, y: 92, size: 13.5, font: fonts.serifBold, color: red });

  return doc.save();
}

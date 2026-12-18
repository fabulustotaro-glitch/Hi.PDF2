import { PDFDocument, type PDFFont, type PDFPage, rgb, StandardFonts } from 'pdf-lib';

export type PdfMasterCategory =
  | 'Documenti Legali'
  | 'Modelli Finanziari'
  | 'Candidature'
  | 'Dichiarazioni'
  | 'Modelli Aziendali'
  | 'Modelli di Lettera'
  | 'Moduli Disdetta'
  | 'Pianificazioni'
  | 'Biglietti Auguri';

export type PdfMasterTemplateId =
  // Documenti Legali (5)
  | 'modulo-cai'
  | 'delega'
  | 'testamento-olografo'
  | 'scrittura-privata'
  | 'dat-testamento-biologico'
  // Modelli Finanziari (4)
  | 'fattura'
  | 'preventivo'
  | 'ricevuta-prestazione-occasionale'
  | 'bonifico-parlante'
  // Candidature (3)
  | 'cv'
  | 'lettera-presentazione'
  | 'lettera-motivazionale'
  // Dichiarazioni (3)
  | 'autocertificazione'
  | 'dichiarazione-ospitalita'
  | 'dichiarazione-sostitutiva-notorio'
  // Modelli Aziendali (2)
  | 'organigramma-aziendale'
  | 'comunicato-stampa'
  // Modelli di Lettera (2)
  | 'lettera-dimissioni-volontarie'
  | 'lettera-formale'
  // Moduli Disdetta (1)
  | 'modulo-disdetta-internet'
  // Pianificazioni (5)
  | 'planner-settimanale'
  | 'agenda-visiva'
  | 'menu-settimanale'
  | 'calendario-2026'
  | 'etichette'
  // Biglietti Auguri (5)
  | 'biglietto-natale'
  | 'biglietto-pasquale'
  | 'buono-regalo'
  | 'cartella-tombola'
  | 'lettera-babbo-natale';

export interface PdfMasterTemplateSpec {
  id: PdfMasterTemplateId;
  title: string;
  category: PdfMasterCategory;
  filename: string;
  pageCount: number;
  accentColor: string;
  description: string;
  editableFieldsHint: string;
}

export const PDF_MASTER_CATEGORIES: readonly PdfMasterCategory[] = [
  'Documenti Legali',
  'Modelli Finanziari',
  'Candidature',
  'Dichiarazioni',
  'Modelli Aziendali',
  'Modelli di Lettera',
  'Moduli Disdetta',
  'Pianificazioni',
  'Biglietti Auguri',
];

export const PDF_MASTER_TEMPLATES: readonly PdfMasterTemplateSpec[] = [
  // Documenti Legali (5)
  {
    id: 'modulo-cai',
    title: 'Modulo CAI (Constatazione Amichevole)',
    category: 'Documenti Legali',
    filename: 'Modulo_CAI_Master.pdf',
    pageCount: 1,
    accentColor: '#1D4ED8',
    description:
      'Modulo blu di constatazione amichevole sinistro con sezioni Veicolo A e B, assicurazioni, circostanze e area schizzo.',
    editableFieldsHint: 'Veicoli, conducenti, polizze, circostanze e firme',
  },
  {
    id: 'delega',
    title: 'Delega',
    category: 'Documenti Legali',
    filename: 'Delega_Master.pdf',
    pageCount: 1,
    accentColor: '#334155',
    description:
      'Modulo formale per delegare terzi al ritiro di documenti, pacchi o pratiche amministrative con estremi identita.',
    editableFieldsHint: 'Delegante, delegato, documento, oggetto e data',
  },
  {
    id: 'testamento-olografo',
    title: 'Testamento Olografo',
    category: 'Documenti Legali',
    filename: 'Testamento_Olografo_Master.pdf',
    pageCount: 1,
    accentColor: '#475569',
    description:
      'Traccia strutturata conforme all art. 602 c.c. con revoca precedenti volonta, nomina eredi, legati e nota autografia.',
    editableFieldsHint: 'Testatore, eredi, quote, legati, luogo e data',
  },
  {
    id: 'scrittura-privata',
    title: 'Scrittura Privata',
    category: 'Documenti Legali',
    filename: 'Scrittura_Privata_Master.pdf',
    pageCount: 2,
    accentColor: '#1E293B',
    description:
      'Accordo contrattuale in 2 pagine con parti contraenti, premesse, articoli, corrispettivo, GDPR, foro e doppie firme.',
    editableFieldsHint: 'Parti, premesse, articoli, compenso e foro',
  },
  {
    id: 'dat-testamento-biologico',
    title: 'DAT (Testamento Biologico)',
    category: 'Documenti Legali',
    filename: 'DAT_Disposizioni_Anticipate_Master.pdf',
    pageCount: 1,
    accentColor: '#0F766E',
    description:
      'Disposizioni Anticipate di Trattamento (L. 219/2017) con volonta sanitarie selezionabili e nomina del Fiduciario.',
    editableFieldsHint: 'Disponente, volonta sanitarie, fiduciario e firme',
  },

  // Modelli Finanziari (4)
  {
    id: 'fattura',
    title: 'Fattura',
    category: 'Modelli Finanziari',
    filename: 'Fattura_Master.pdf',
    pageCount: 1,
    accentColor: '#1D4ED8',
    description:
      'Fattura commerciale con dati emittente, cliente, tabella voci IVA 22%, imponibile, totale, coordinate IBAN e note SdI.',
    editableFieldsHint: 'Emittente, P.IVA, articoli, importi e IBAN',
  },
  {
    id: 'preventivo',
    title: 'Preventivo',
    category: 'Modelli Finanziari',
    filename: 'Preventivo_Master.pdf',
    pageCount: 1,
    accentColor: '#6D28D9',
    description:
      'Proposta commerciale con descrizione attivita, tempi stimati, sconto dedicato, totale netto e riquadro firma accettazione.',
    editableFieldsHint: 'Cliente, validita offerta, servizi, prezzi e note',
  },
  {
    id: 'ricevuta-prestazione-occasionale',
    title: 'Ricevuta per Prestazione Occasionale',
    category: 'Modelli Finanziari',
    filename: 'Ricevuta_Prestazione_Occasionale_Master.pdf',
    pageCount: 1,
    accentColor: '#B45309',
    description:
      'Ricevuta fiscale per lavoro autonomo occasionale con calcolo lordo, ritenuta d acconto 20%, netto e dicitura TUIR.',
    editableFieldsHint: 'Prestatore, committente, compenso lordo e ritenuta',
  },
  {
    id: 'bonifico-parlante',
    title: 'Bonifico Parlante',
    category: 'Modelli Finanziari',
    filename: 'Bonifico_Parlante_Master.pdf',
    pageCount: 1,
    accentColor: '#0369A1',
    description:
      'Scheda guida precompilata per bonifici agevolati (ristrutturazione, ecobonus, bonus mobili) con causale normativa.',
    editableFieldsHint: 'Codice fiscale ordinante, P.IVA beneficiario e fattura',
  },

  // Candidature (3)
  {
    id: 'cv',
    title: 'Curriculum Vitae (CV)',
    category: 'Candidature',
    filename: 'Curriculum_Vitae_Master.pdf',
    pageCount: 1,
    accentColor: '#0F766E',
    description:
      'CV moderno e leggibile con banner superiore, profilo, esperienze lavorative, formazione, competenze tecniche e lingue.',
    editableFieldsHint: 'Nome, contatti, esperienze, titoli e lingue',
  },
  {
    id: 'lettera-presentazione',
    title: 'Lettera di Presentazione',
    category: 'Candidature',
    filename: 'Lettera_Presentazione_Master.pdf',
    pageCount: 1,
    accentColor: '#2563EB',
    description:
      'Lettera di accompagnamento al CV strutturata per evidenziare risultati chiave, allineamento al ruolo e disponibilita.',
    editableFieldsHint: 'Mittente, azienda, posizione ricercata e paragrafi',
  },
  {
    id: 'lettera-motivazionale',
    title: 'Lettera Motivazionale',
    category: 'Candidature',
    filename: 'Lettera_Motivazionale_Master.pdf',
    pageCount: 1,
    accentColor: '#4F46E5',
    description:
      'Lettera formale orientata a percorso accademico, borse di studio o posizioni strategiche con obiettivi e motivazioni.',
    editableFieldsHint: 'Candidato, ente/universita, motivazioni e firma',
  },

  // Dichiarazioni (3)
  {
    id: 'autocertificazione',
    title: 'Autocertificazione',
    category: 'Dichiarazioni',
    filename: 'Autocertificazione_Master.pdf',
    pageCount: 1,
    accentColor: '#1E40AF',
    description:
      'Dichiarazione sostitutiva di certificazione (art. 46 DPR 445/2000) con dati anagrafici, caselle frequenti e testo libero.',
    editableFieldsHint: 'Dati anagrafici, dichiarazioni, luogo e firma',
  },
  {
    id: 'dichiarazione-ospitalita',
    title: 'Dichiarazione di Ospitalita',
    category: 'Dichiarazioni',
    filename: 'Dichiarazione_Ospitalita_Master.pdf',
    pageCount: 1,
    accentColor: '#0F766E',
    description:
      'Comunicazione di ospitalita / cessione fabbricato per autorita di P.S. con dati ospitante, ospite, immobile e durata.',
    editableFieldsHint: 'Ospitante, ospite, indirizzo, periodo e firma',
  },
  {
    id: 'dichiarazione-sostitutiva-notorio',
    title: 'Dichiarazione Sostitutiva di Atto Notorio',
    category: 'Dichiarazioni',
    filename: 'Dichiarazione_Atto_Notorio_Eredi_Master.pdf',
    pageCount: 1,
    accentColor: '#334155',
    description:
      'Modello eredi per banca o ente (art. 47 DPR 445/2000) con dati de cuius, testamento e tabella elenco eredi con quote.',
    editableFieldsHint: 'Dichiarante, defunto, banca, tabella eredi e firma',
  },

  // Modelli Aziendali (2)
  {
    id: 'organigramma-aziendale',
    title: 'Organigramma Aziendale',
    category: 'Modelli Aziendali',
    filename: 'Organigramma_Aziendale_Master.pdf',
    pageCount: 1,
    accentColor: '#4338CA',
    description:
      'Mappa gerarchica vettoriale con direzione generale, 4 aree funzionali e team operativi collegati, tutta editabile.',
    editableFieldsHint: 'Nomi responsabili, direzioni, team e sigle',
  },
  {
    id: 'comunicato-stampa',
    title: 'Comunicato Stampa',
    category: 'Modelli Aziendali',
    filename: 'Comunicato_Stampa_Master.pdf',
    pageCount: 1,
    accentColor: '#1E293B',
    description:
      'Modello editoriale stampa con rilascio immediato, titolo, sottotitolo, corpo notizia, box citazione e contatti press.',
    editableFieldsHint: 'Titolo, data, corpo notizia, citazione e contatti',
  },

  // Modelli di Lettera (2)
  {
    id: 'lettera-dimissioni-volontarie',
    title: 'Lettera di Dimissioni Volontarie',
    category: 'Modelli di Lettera',
    filename: 'Lettera_Dimissioni_Volontarie_Master.pdf',
    pageCount: 1,
    accentColor: '#334155',
    description:
      'Comunicazione di recesso dal rapporto di lavoro con preavviso, ultimo giorno, nota telematica INPS e doppia firma.',
    editableFieldsHint: 'Lavoratore, datore, preavviso, date e firme',
  },
  {
    id: 'lettera-formale',
    title: 'Lettera Formale',
    category: 'Modelli di Lettera',
    filename: 'Lettera_Formale_Master.pdf',
    pageCount: 1,
    accentColor: '#1D4ED8',
    description:
      'Carta intestata elegante per comunicazioni ufficiali con mittente, destinatario, oggetto evidenziato, testo e firma.',
    editableFieldsHint: 'Intestazione, destinatario, oggetto, corpo e firma',
  },

  // Moduli Disdetta (1)
  {
    id: 'modulo-disdetta-internet',
    title: 'Modulo Disdetta Contratto Internet',
    category: 'Moduli Disdetta',
    filename: 'Modulo_Disdetta_Internet_Master.pdf',
    pageCount: 1,
    accentColor: '#DC2626',
    description:
      'Modulo completo per recesso o migrazione linea fibra e telefono con codice cliente, causale, apparati e delega firma.',
    editableFieldsHint: 'Operatore, codice cliente, causale, luogo e firma',
  },

  // Pianificazioni (5)
  {
    id: 'planner-settimanale',
    title: 'Planner Settimanale',
    category: 'Pianificazioni',
    filename: 'Planner_Settimanale_Master.pdf',
    pageCount: 1,
    accentColor: '#7C3AED',
    description:
      'Griglia settimanale Lunedi-Domenica affiancata da colonna Priorita Top 5 con caselle di spunta e sezione note.',
    editableFieldsHint: 'Settimana, impegni giornalieri, priorita e note',
  },
  {
    id: 'agenda-visiva',
    title: 'Agenda Visiva',
    category: 'Pianificazioni',
    filename: 'Agenda_Visiva_Master.pdf',
    pageCount: 1,
    accentColor: '#0284C7',
    description:
      'Agenda giornaliera visiva suddivisa in Mattina, Pomeriggio e Sera con riquadri colorati, simboli e checklist.',
    editableFieldsHint: 'Giorno, fasce orarie, attivita e spunte',
  },
  {
    id: 'menu-settimanale',
    title: 'Menu Settimanale',
    category: 'Pianificazioni',
    filename: 'Menu_Settimanale_Master.pdf',
    pageCount: 1,
    accentColor: '#059669',
    description:
      'Tabella pasti settimanale (Colazione, Pranzo, Cena) da Lunedi a Domenica con lista della spesa categorizzata in basso.',
    editableFieldsHint: 'Piatti giornalieri, porzioni e lista della spesa',
  },
  {
    id: 'calendario-2026',
    title: 'Calendario 2026',
    category: 'Pianificazioni',
    filename: 'Calendario_2026_Master.pdf',
    pageCount: 1,
    accentColor: '#2563EB',
    description:
      'Calendario annuale 2026 completo su unica pagina A4 con tutti i 12 mesi reali, domeniche evidenziate e note festività.',
    editableFieldsHint: 'Titolo anno, ricorrenze evidenziate e note',
  },
  {
    id: 'etichette',
    title: 'Etichette',
    category: 'Pianificazioni',
    filename: 'Etichette_A4_Master.pdf',
    pageCount: 1,
    accentColor: '#4F46E5',
    description:
      'Foglio A4 pronto stampa con griglia 2x5 (10 etichette uniformi) per archivi, barattoli, spedizioni e scatole.',
    editableFieldsHint: 'Titoli etichette, codici riferimento e categorie',
  },

  // Biglietti Auguri (5)
  {
    id: 'biglietto-natale',
    title: 'Biglietto di Natale',
    category: 'Biglietti Auguri',
    filename: 'Biglietto_Natale_Master.pdf',
    pageCount: 1,
    accentColor: '#B91C1C',
    description:
      'Cartolina augurale natalizia con decorazioni vettoriali rosso-oro, titolo festivo, dedica personalizzabile e firma.',
    editableFieldsHint: 'Destinatario, testo auguri, anno e mittente',
  },
  {
    id: 'biglietto-pasquale',
    title: 'Biglietto Pasquale',
    category: 'Biglietti Auguri',
    filename: 'Biglietto_Pasquale_Master.pdf',
    pageCount: 1,
    accentColor: '#16A34A',
    description:
      'Biglietto di auguri primaverile con uova decorate vettoriali, cornice pastello, messaggio dedicato e firma finale.',
    editableFieldsHint: 'Intestazione, dedica pasquale e firma',
  },
  {
    id: 'buono-regalo',
    title: 'Buono Regalo',
    category: 'Biglietti Auguri',
    filename: 'Buono_Regalo_Master.pdf',
    pageCount: 1,
    accentColor: '#D97706',
    description:
      'Voucher regalo elegante con valore evidenziato, campi destinatario e offerente, descrizione servizio e codice univoco.',
    editableFieldsHint: 'Importo/regalo, destinatario, codice e scadenza',
  },
  {
    id: 'cartella-tombola',
    title: 'Cartella della Tombola',
    category: 'Biglietti Auguri',
    filename: 'Cartella_Tombola_Master.pdf',
    pageCount: 1,
    accentColor: '#DC2626',
    description:
      'Coppia di cartelle classiche della Tombola (3x9 caselle, 15 numeri validi ciascuna) pronte per stampa o modifica.',
    editableFieldsHint: 'Numeri caselle, titolo serie e nome giocatore',
  },
  {
    id: 'lettera-babbo-natale',
    title: 'Lettera a Babbo Natale',
    category: 'Biglietti Auguri',
    filename: 'Lettera_Babbo_Natale_Master.pdf',
    pageCount: 1,
    accentColor: '#DC2626',
    description:
      'Lettera festiva illustrata con timbro Polo Nord, spazio per racconto dell anno, lista 3 desideri con caselle e firma.',
    editableFieldsHint: 'Nome, eta, citta, desideri natalizi e firma',
  },
];

export const PAGE_W = 595;
export const PAGE_H = 842;

export function c(r: number, g: number, b: number) {
  return rgb(r / 255, g / 255, b / 255);
}

/**
 * Normalizes text to safe WinAnsi characters (ASCII + Latin-1 + EUR).
 */
export function winAnsiSafe(text: string): string {
  return text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u2022/g, '-')
    .replace(/[^\x20-\x7E\xA0-\xFF\u20AC]/g, ' ');
}

export interface FontSet {
  sans: PDFFont;
  sansBold: PDFFont;
  serif: PDFFont;
  serifBold: PDFFont;
  mono: PDFFont;
}

export async function embedFonts(doc: PDFDocument): Promise<FontSet> {
  const [sans, sansBold, serif, serifBold, mono] = await Promise.all([
    doc.embedFont(StandardFonts.Helvetica),
    doc.embedFont(StandardFonts.HelveticaBold),
    doc.embedFont(StandardFonts.TimesRoman),
    doc.embedFont(StandardFonts.TimesRomanBold),
    doc.embedFont(StandardFonts.Courier),
  ]);
  return { sans, sansBold, serif, serifBold, mono };
}

export function drawText(
  page: PDFPage,
  text: string,
  opts: {
    x: number;
    y: number;
    size: number;
    font: PDFFont;
    color?: ReturnType<typeof rgb>;
    align?: 'left' | 'right' | 'center';
    maxWidth?: number;
  }
) {
  const clean = winAnsiSafe(text);
  let x = opts.x;
  if (opts.align === 'right' && opts.maxWidth !== undefined) {
    const w = opts.font.widthOfTextAtSize(clean, opts.size);
    x = opts.x + opts.maxWidth - w;
  } else if (opts.align === 'center' && opts.maxWidth !== undefined) {
    const w = opts.font.widthOfTextAtSize(clean, opts.size);
    x = opts.x + (opts.maxWidth - w) / 2;
  }
  page.drawText(clean, {
    x,
    y: opts.y,
    size: opts.size,
    font: opts.font,
    color: opts.color ?? c(15, 23, 42),
  });
}

export function drawCheckbox(
  page: PDFPage,
  x: number,
  y: number,
  checked = false,
  accent = c(29, 78, 216),
  size = 9
) {
  page.drawRectangle({
    x,
    y,
    width: size,
    height: size,
    borderColor: accent,
    borderWidth: 1,
    color: checked ? accent : c(255, 255, 255),
  });
  if (checked) {
    page.drawLine({
      start: { x: x + size * 0.22, y: y + size * 0.5 },
      end: { x: x + size * 0.44, y: y + size * 0.24 },
      thickness: 1.25,
      color: c(255, 255, 255),
    });
    page.drawLine({
      start: { x: x + size * 0.44, y: y + size * 0.24 },
      end: { x: x + size * 0.8, y: y + size * 0.75 },
      thickness: 1.25,
      color: c(255, 255, 255),
    });
  }
}

export function drawVectorStar(
  page: PDFPage,
  cx: number,
  cy: number,
  r: number,
  color: ReturnType<typeof rgb>
) {
  // Simple crisp 8-point star using crossed triangles/lines
  const inner = r * 0.45;
  page.drawLine({ start: { x: cx, y: cy - r }, end: { x: cx, y: cy + r }, thickness: 1.4, color });
  page.drawLine({ start: { x: cx - r, y: cy }, end: { x: cx + r, y: cy }, thickness: 1.4, color });
  page.drawLine({ start: { x: cx - inner, y: cy - inner }, end: { x: cx + inner, y: cy + inner }, thickness: 1.1, color });
  page.drawLine({ start: { x: cx - inner, y: cy + inner }, end: { x: cx + inner, y: cy - inner }, thickness: 1.1, color });
  page.drawCircle({ x: cx, y: cy, size: r * 0.22, color });
}

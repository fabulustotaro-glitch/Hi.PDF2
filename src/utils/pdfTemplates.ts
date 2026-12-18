export {
  PDF_MASTER_CATEGORIES,
  PDF_MASTER_TEMPLATES,
  type PdfMasterCategory,
  type PdfMasterTemplateId,
  type PdfMasterTemplateSpec,
} from './templates/core';

import type { PdfMasterTemplateId } from './templates/core';
import {
  buildAgendaVisiva,
  buildBigliettoNatale,
  buildBigliettoPasquale,
  buildBuonoRegalo,
  buildCalendario2026,
  buildCartellaTombola,
  buildCv,
  buildEtichette,
  buildLetteraBabboNatale,
  buildLetteraMotivazionale,
  buildLetteraPresentazione,
  buildMenuSettimanale,
  buildPlannerSettimanale,
} from './templates/careerPlannersAndCards';
import {
  buildBonificoParlante,
  buildComunicatoStampa,
  buildFattura,
  buildLetteraDimissioni,
  buildLetteraFormale,
  buildModuloDisdettaInternet,
  buildOrganigrammaAziendale,
  buildPreventivo,
  buildRicevutaOccasionale,
} from './templates/financeAndLetters';
import {
  buildAutocertificazione,
  buildDat,
  buildDelega,
  buildDichiarazioneAttoNotorio,
  buildDichiarazioneOspitalita,
  buildModuloCai,
  buildScritturaPrivata,
  buildTestamentoOlografo,
} from './templates/legalAndDeclarations';

const templateBytesCache = new Map<PdfMasterTemplateId, Uint8Array>();

export async function generateMasterPdfBytes(templateId: PdfMasterTemplateId): Promise<Uint8Array> {
  const cached = templateBytesCache.get(templateId);
  if (cached) {
    return new Uint8Array(cached);
  }

  let bytes: Uint8Array;
  switch (templateId) {
    // Documenti Legali (5)
    case 'modulo-cai':
      bytes = await buildModuloCai();
      break;
    case 'delega':
      bytes = await buildDelega();
      break;
    case 'testamento-olografo':
      bytes = await buildTestamentoOlografo();
      break;
    case 'scrittura-privata':
      bytes = await buildScritturaPrivata();
      break;
    case 'dat-testamento-biologico':
      bytes = await buildDat();
      break;

    // Modelli Finanziari (4)
    case 'fattura':
      bytes = await buildFattura();
      break;
    case 'preventivo':
      bytes = await buildPreventivo();
      break;
    case 'ricevuta-prestazione-occasionale':
      bytes = await buildRicevutaOccasionale();
      break;
    case 'bonifico-parlante':
      bytes = await buildBonificoParlante();
      break;

    // Candidature (3)
    case 'cv':
      bytes = await buildCv();
      break;
    case 'lettera-presentazione':
      bytes = await buildLetteraPresentazione();
      break;
    case 'lettera-motivazionale':
      bytes = await buildLetteraMotivazionale();
      break;

    // Dichiarazioni (3)
    case 'autocertificazione':
      bytes = await buildAutocertificazione();
      break;
    case 'dichiarazione-ospitalita':
      bytes = await buildDichiarazioneOspitalita();
      break;
    case 'dichiarazione-sostitutiva-notorio':
      bytes = await buildDichiarazioneAttoNotorio();
      break;

    // Modelli Aziendali (2)
    case 'organigramma-aziendale':
      bytes = await buildOrganigrammaAziendale();
      break;
    case 'comunicato-stampa':
      bytes = await buildComunicatoStampa();
      break;

    // Modelli di Lettera (2)
    case 'lettera-dimissioni-volontarie':
      bytes = await buildLetteraDimissioni();
      break;
    case 'lettera-formale':
      bytes = await buildLetteraFormale();
      break;

    // Moduli Disdetta (1)
    case 'modulo-disdetta-internet':
      bytes = await buildModuloDisdettaInternet();
      break;

    // Pianificazioni (5)
    case 'planner-settimanale':
      bytes = await buildPlannerSettimanale();
      break;
    case 'agenda-visiva':
      bytes = await buildAgendaVisiva();
      break;
    case 'menu-settimanale':
      bytes = await buildMenuSettimanale();
      break;
    case 'calendario-2026':
      bytes = await buildCalendario2026();
      break;
    case 'etichette':
      bytes = await buildEtichette();
      break;

    // Biglietti Auguri (5)
    case 'biglietto-natale':
      bytes = await buildBigliettoNatale();
      break;
    case 'biglietto-pasquale':
      bytes = await buildBigliettoPasquale();
      break;
    case 'buono-regalo':
      bytes = await buildBuonoRegalo();
      break;
    case 'cartella-tombola':
      bytes = await buildCartellaTombola();
      break;
    case 'lettera-babbo-natale':
      bytes = await buildLetteraBabboNatale();
      break;
  }

  templateBytesCache.set(templateId, bytes);
  return new Uint8Array(bytes);
}

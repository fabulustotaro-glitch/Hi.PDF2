import React from 'react';

interface IconProps {
  className?: string;
}

/**
 * Icona vettoriale personalizzata per Edita.PDF:
 * riquadro blu di selezione con maniglie agli angoli e matita di modifica.
 */
export const EditaPdfIcon: React.FC<IconProps> = ({ className = 'h-14 w-14' }) => (
  <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
    <defs>
      <linearGradient id="editaGrad" x1="8" y1="6" x2="56" y2="58" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#3B82F6" />
        <stop offset="100%" stopColor="#1D4ED8" />
      </linearGradient>
    </defs>
    <rect x="6" y="6" width="52" height="52" rx="14" fill="url(#editaGrad)" />
    {/* Bounding selection box inside */}
    <rect
      x="18"
      y="18"
      width="26"
      height="26"
      rx="2"
      stroke="white"
      strokeOpacity="0.55"
      strokeWidth="2"
      strokeDasharray="3 2.5"
    />
    {/* Corner anchor handles */}
    <rect x="15.5" y="15.5" width="5" height="5" rx="1" fill="white" />
    <rect x="41.5" y="15.5" width="5" height="5" rx="1" fill="white" />
    <rect x="15.5" y="41.5" width="5" height="5" rx="1" fill="white" />
    <rect x="41.5" y="41.5" width="5" height="5" rx="1" fill="white" />
    {/* Diagonal crisp edit pencil */}
    <path
      d="M27.5 39.5L24 41L25.5 37.5L39.8 23.2C40.6 22.4 41.9 22.4 42.7 23.2L43.8 24.3C44.6 25.1 44.6 26.4 43.8 27.2L29.5 41.5"
      fill="white"
      fillOpacity="0.2"
    />
    <path
      d="M25.5 38.5L24 42L27.5 40.5L42.8 25.2C43.6 24.4 43.6 23.1 42.8 22.3L41.7 21.2C40.9 20.4 39.6 20.4 38.8 21.2L25.5 38.5Z"
      fill="white"
    />
    <path d="M36.5 23.5L40.5 27.5" stroke="#1D4ED8" strokeWidth="1.8" strokeLinecap="round" />
  </svg>
);

/**
 * Icona vettoriale personalizzata per Unisci.PDF:
 * due moduli indaco/viola che convergono unendosi con frecce contrapposte.
 */
export const UnisciPdfIcon: React.FC<IconProps> = ({ className = 'h-14 w-14' }) => (
  <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
    <defs>
      <linearGradient id="unisciA" x1="8" y1="8" x2="34" y2="34" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#818CF8" />
        <stop offset="100%" stopColor="#4F46E5" />
      </linearGradient>
      <linearGradient id="unisciB" x1="30" y1="30" x2="56" y2="56" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#6366F1" />
        <stop offset="100%" stopColor="#3730A3" />
      </linearGradient>
    </defs>
    {/* Top-left page tile */}
    <rect x="8" y="8" width="27" height="27" rx="7" fill="url(#unisciA)" />
    {/* Bottom-right page tile */}
    <rect x="29" y="29" width="27" height="27" rx="7" fill="url(#unisciB)" />
    {/* Subtle dashed join seam */}
    <line
      x1="28"
      y1="36"
      x2="36"
      y2="28"
      stroke="white"
      strokeOpacity="0.65"
      strokeWidth="2"
      strokeDasharray="2.5 2.5"
      strokeLinecap="round"
    />
    {/* Inward arrow top-left -> center */}
    <path
      d="M17 17L26 26M26 26H19.5M26 26V19.5"
      stroke="white"
      strokeWidth="2.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    {/* Inward arrow bottom-right -> center */}
    <path
      d="M47 47L38 38M38 38H44.5M38 38V44.5"
      stroke="white"
      strokeWidth="2.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/**
 * Icona vettoriale personalizzata per Comprimi.PDF:
 * cornice tratteggiata esterna con freccia di riduzione verso il blocco compresso.
 */
export const ComprimiPdfIcon: React.FC<IconProps> = ({ className = 'h-14 w-14' }) => (
  <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
    <defs>
      <linearGradient id="comprimiGrad" x1="10" y1="30" x2="36" y2="54" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#F87171" />
        <stop offset="100%" stopColor="#DC2626" />
      </linearGradient>
    </defs>
    {/* Outer dashed uncompressed boundary */}
    <rect
      x="9"
      y="9"
      width="46"
      height="46"
      rx="11"
      stroke="#EF4444"
      strokeWidth="2.6"
      strokeDasharray="6 4.5"
      fill="#FEF2F2"
    />
    {/* Compressed compact core square */}
    <rect x="13" y="29" width="22" height="22" rx="6" fill="url(#comprimiGrad)" />
    {/* Compression arrow top-right -> bottom-left core */}
    <path
      d="M45 19L37 27M37 27H44M37 27V20"
      stroke="#DC2626"
      strokeWidth="2.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    {/* Subtle highlight lines inside core */}
    <path
      d="M19 37H29M19 42H26"
      stroke="white"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeOpacity="0.9"
    />
  </svg>
);

/**
 * Icona vettoriale personalizzata per Converti.PDF:
 * doppi fogli sovrapposti verde smeraldo con frecce di conversione bidirezionale.
 */
export const ConvertiPdfIcon: React.FC<IconProps> = ({ className = 'h-14 w-14' }) => (
  <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
    <defs>
      <linearGradient id="convertiGrad" x1="8" y1="18" x2="40" y2="52" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#34D399" />
        <stop offset="100%" stopColor="#059669" />
      </linearGradient>
    </defs>
    {/* Back outlined document sheet */}
    <rect
      x="24"
      y="10"
      width="30"
      height="36"
      rx="7"
      fill="white"
      stroke="#10B981"
      strokeWidth="2.6"
    />
    <path
      d="M36 20H47M36 26H47M36 32H44"
      stroke="#10B981"
      strokeWidth="2.2"
      strokeLinecap="round"
    />
    {/* Front emerald card */}
    <rect x="9" y="20" width="31" height="34" rx="8" fill="url(#convertiGrad)" />
    {/* Conversion swap arrows inside front badge */}
    <path
      d="M17.5 34.5H31.5M31.5 34.5L27.5 30.5M31.5 34.5L27.5 38.5"
      stroke="white"
      strokeWidth="2.3"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M31.5 42.5H17.5M17.5 42.5L21.5 38.5M17.5 42.5L21.5 46.5"
      stroke="white"
      strokeOpacity="0.88"
      strokeWidth="2.3"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/**
 * Icona vettoriale personalizzata per Sicurezza.PDF:
 * squircle ambra/oro con scudo di protezione e lucchetto centrale.
 */
export const SicurezzaPdfIcon: React.FC<IconProps> = ({ className = 'h-14 w-14' }) => (
  <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
    <defs>
      <linearGradient id="sicurezzaGrad" x1="8" y1="6" x2="56" y2="58" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#F59E0B" />
        <stop offset="100%" stopColor="#D97706" />
      </linearGradient>
    </defs>
    <rect x="6" y="6" width="52" height="52" rx="14" fill="url(#sicurezzaGrad)" />
    {/* Shield outline */}
    <path
      d="M32 14L46 19.5V30.5C46 39.2 40.1 46.7 32 49.5C23.9 46.7 18 39.2 18 30.5V19.5L32 14Z"
      fill="white"
      fillOpacity="0.22"
      stroke="white"
      strokeWidth="2.2"
      strokeLinejoin="round"
    />
    {/* Padlock body */}
    <rect x="24.5" y="29" width="15" height="12" rx="3" fill="white" />
    {/* Padlock shackle */}
    <path
      d="M27.5 29V25.5C27.5 23 29.5 21 32 21C34.5 21 36.5 23 36.5 25.5V29"
      stroke="white"
      strokeWidth="2.4"
      strokeLinecap="round"
    />
    {/* Keyhole */}
    <circle cx="32" cy="34.2" r="1.7" fill="#D97706" />
    <path d="M32 35.4V38" stroke="#D97706" strokeWidth="1.8" strokeLinecap="round" />
  </svg>
);

/**
 * Icona vettoriale personalizzata per Modelli.PDF:
 * squircle viola con foglio master preimpostato, intestazione e griglia modulare.
 */
export const ModelliPdfIcon: React.FC<IconProps> = ({ className = 'h-14 w-14' }) => (
  <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
    <defs>
      <linearGradient id="modelliGrad" x1="8" y1="6" x2="56" y2="58" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#8B5CF6" />
        <stop offset="100%" stopColor="#6D28D9" />
      </linearGradient>
    </defs>
    <rect x="6" y="6" width="52" height="52" rx="14" fill="url(#modelliGrad)" />
    {/* Back subtle layered master sheet */}
    <rect
      x="22"
      y="14"
      width="25"
      height="32"
      rx="4"
      fill="white"
      fillOpacity="0.22"
    />
    {/* Front Master sheet */}
    <rect x="17" y="18" width="26" height="32" rx="4.5" fill="white" />
    {/* Header band inside template */}
    <rect x="20.5" y="21.5" width="19" height="5.5" rx="1.5" fill="#7C3AED" />
    {/* Grid content blocks */}
    <rect x="20.5" y="29.5" width="9" height="7" rx="1.2" fill="#EDE9FE" stroke="#8B5CF6" strokeWidth="1.2" />
    <rect x="31.5" y="29.5" width="8" height="2.4" rx="1" fill="#C4B5FD" />
    <rect x="31.5" y="34" width="8" height="2.4" rx="1" fill="#DDD6FE" />
    {/* Bottom structured rows */}
    <rect x="20.5" y="39.5" width="19" height="2.4" rx="1" fill="#A78BFA" />
    <rect x="20.5" y="44" width="13" height="2.4" rx="1" fill="#DDD6FE" />
  </svg>
);

/**
 * Mini icona 2x2 con i colori dei servizi Hi.PDF.
 */
export const AllServicesGridIcon: React.FC<IconProps> = ({ className = 'h-4 w-4' }) => (
  <svg viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
    <rect x="2" y="2" width="7" height="7" rx="2" fill="#2563EB" />
    <rect x="11" y="2" width="7" height="7" rx="2" fill="#4F46E5" />
    <rect x="2" y="11" width="7" height="7" rx="2" fill="#EF4444" />
    <rect x="11" y="11" width="7" height="7" rx="2" fill="#10B981" />
  </svg>
);

/**
 * Icona principale Hi.PDF caricata dall'asset personalizzato dell'utente:
 * ritaglio calibrato sul riquadro arrotondato esterno (876×870 su 1200×1200) per eliminare il margine bianco esterno.
 */
export const HiPdfLogoIcon: React.FC<IconProps> = ({ className = 'h-11 w-11' }) => (
  <span
    aria-hidden="true"
    className={`relative inline-flex items-center justify-center overflow-hidden rounded-[17%] bg-white ring-1 ring-black/5 dark:ring-white/15 ${className}`}
  >
    <img
      src="/assets/aistudio/pdf-xchange-editor_5b15974b.jpg"
      alt=""
      draggable={false}
      className="h-full w-full scale-[1.39] object-cover object-center select-none"
    />
  </span>
);

import {
  Bold,
  Copy,
  Eraser,
  Image as ImageIcon,
  Italic,
  Lock,
  Pipette,
  RotateCcw,
  Trash2,
  Type,
  Unlock,
  X,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { FontFamilyKind, PdfImageRegion, PdfPageModel, TextBlock } from '../types/pdf';

interface InspectorPanelProps {
  activePage: PdfPageModel | null;
  activePageIndex: number;
  selectedPage: PdfPageModel | null;
  selectedPageIndex: number;
  selectedBlocks: TextBlock[];
  selectedImages?: PdfImageRegion[];
  onBeginEditSession: () => void;
  onUpdateBlocks: (
    pageId: string,
    blockIds: string[],
    patch: Partial<TextBlock>,
    historyLabel: string,
    recordHistory?: boolean
  ) => void;
  onDeleteBlocks: (pageId: string, blockIds: string[]) => void;
  onRestoreBlocks: (pageId: string, blockIds: string[]) => void;
  onDuplicateBlock: (pageId: string, blockId: string) => void;
  onSelectSingleBlock: (pageIndex: number, blockId: string) => void;
  onUpdateImages?: (
    pageId: string,
    imageIds: string[],
    patch: Partial<PdfImageRegion>,
    recordHistory?: boolean
  ) => void;
  onDeleteImages?: (pageId: string, imageIds: string[]) => void;
  onRestoreImages?: (pageId: string, imageIds: string[]) => void;
  onSelectSingleImage?: (pageIndex: number, imageId: string) => void;
  onSampleBackgroundForSelectedImages?: () => void;
  onSampleBackgroundForSelected: () => void;
  canEditImages?: boolean;
  onBlockedImageEdit?: () => void;
  onClose?: () => void;
}

export const InspectorPanel: React.FC<InspectorPanelProps> = React.memo(({
  activePage,
  activePageIndex,
  selectedPage,
  selectedPageIndex,
  selectedBlocks,
  selectedImages = [],
  onBeginEditSession,
  onUpdateBlocks,
  onDeleteBlocks,
  onRestoreBlocks,
  onDuplicateBlock,
  onSelectSingleBlock,
  onUpdateImages,
  onDeleteImages,
  onRestoreImages,
  onSelectSingleImage,
  onSampleBackgroundForSelectedImages,
  onSampleBackgroundForSelected,
  canEditImages = true,
  onBlockedImageEdit,
  onClose,
}) => {
  const hasAnySelection = selectedBlocks.length > 0 || selectedImages.length > 0;
  const effectivePage = hasAnySelection && selectedPage ? selectedPage : activePage;
  const effectivePageIndex = hasAnySelection && selectedPage ? selectedPageIndex : activePageIndex;

  const primaryBlock = selectedBlocks[0] ?? null;
  const primaryImage = selectedImages[0] ?? null;
  const targetPageId = primaryBlock?.pageId ?? effectivePage?.id ?? '';

  const [fontSizeInput, setFontSizeInput] = useState<string>(
    primaryBlock ? String(primaryBlock.fontSize) : '12'
  );
  const [lockImageAspect, setLockImageAspect] = useState(true);
  const [imgXInput, setImgXInput] = useState('');
  const [imgYInput, setImgYInput] = useState('');
  const [imgWInput, setImgWInput] = useState('');
  const [imgHInput, setImgHInput] = useState('');
  const editSessionStartedRef = useRef(false);

  useEffect(() => {
    if (primaryBlock) {
      setFontSizeInput(String(primaryBlock.fontSize));
    }
  }, [primaryBlock?.id, primaryBlock?.fontSize]);

  useEffect(() => {
    if (primaryImage) {
      setImgXInput(String(Math.round(primaryImage.x * 10) / 10));
      setImgYInput(String(Math.round(primaryImage.y * 10) / 10));
      setImgWInput(String(Math.round(primaryImage.width * 10) / 10));
      setImgHInput(String(Math.round(primaryImage.height * 10) / 10));
    }
  }, [primaryImage?.id, primaryImage?.x, primaryImage?.y, primaryImage?.width, primaryImage?.height]);

  useEffect(() => {
    editSessionStartedRef.current = false;
  }, [primaryBlock?.id, selectedBlocks.length, primaryImage?.id, selectedImages.length]);

  const orderedSelectedBlocks = useMemo(
    () =>
      [...selectedBlocks].sort((a, b) =>
        Math.abs(a.y - b.y) <= Math.min(a.height, b.height) * 0.55 ? a.x - b.x : a.y - b.y
      ),
    [selectedBlocks]
  );

  if (!effectivePage) return null;

  const selectedIds = selectedBlocks.map((b) => b.id);
  const selectedImgIds = selectedImages.map((img) => img.id);
  const anyDeleted = selectedBlocks.some((b) => b.isDeleted);
  const anyImgModifiedOrDeleted = selectedImages.some((img) => img.isModified || img.isDeleted);
  const allImgDeleted = selectedImages.length > 0 && selectedImages.every((img) => img.isDeleted);
  const activeBlocksOnPage = effectivePage.blocks.filter(
    (b) => !b.isDeleted && !(b.source === 'native' && b.originalText === '' && b.text === '')
  );
  const allImagesOnPage = effectivePage.images ?? [];
  const activeImagesOnPage = allImagesOnPage.filter((img) => !img.isDeleted);
  const modifiedOnPageCount =
    effectivePage.blocks.filter(
      (b) => b.isModified || b.isDeleted || b.source === 'added'
    ).length +
    allImagesOnPage.filter((img) => img.isModified || img.isDeleted).length;

  const ensureEditSession = () => {
    if (!editSessionStartedRef.current) {
      onBeginEditSession();
      editSessionStartedRef.current = true;
    }
  };

  const imageKindLabel = (kind: PdfImageRegion['kind']) =>
    kind === 'inline'
      ? 'Inline PDF'
      : kind === 'mask'
        ? 'Maschera PDF'
        : kind === 'segmented'
          ? 'Elemento estratto'
          : 'Immagine PDF';

  return (
    <aside className="flex h-full w-full flex-col bg-white dark:bg-slate-900 lg:w-64 lg:shrink-0 lg:border-l lg:border-slate-200 dark:lg:border-slate-800 xl:w-72">
      {/* Mobile/tablet sheet drag handle */}
      {onClose && (
        <div className="flex justify-center pt-2.5 md:hidden" aria-hidden="true">
          <span className="h-1 w-10 rounded-full bg-slate-300 dark:bg-slate-700" />
        </div>
      )}

      <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-4 py-2.5 dark:border-slate-800 lg:py-3">
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            {selectedBlocks.length > 0
              ? selectedBlocks.length === 1
                ? 'Proprietà Testo'
                : `${selectedBlocks.length} blocchi selezionati`
              : selectedImages.length > 0
                ? selectedImages.length === 1
                  ? 'Proprietà Immagine'
                  : `${selectedImages.length} immagini selezionate`
                : `Pagina ${effectivePageIndex + 1} · Ispezione`}
          </h2>
          {selectedBlocks.length > 0 && primaryBlock ? (
            <span className="font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400 md:hidden">
              Pag. {effectivePageIndex + 1} ·{' '}
              {primaryBlock.source === 'native'
                ? 'Testo PDF'
                : primaryBlock.source === 'ocr'
                  ? 'OCR'
                  : 'Aggiunto'}
            </span>
          ) : selectedImages.length > 0 && primaryImage ? (
            <span className="font-mono text-[11px] text-emerald-700 tabular-nums dark:text-emerald-400 md:hidden">
              Pag. {effectivePageIndex + 1} · {imageKindLabel(primaryImage.kind)}
            </span>
          ) : null}
        </div>

        {selectedBlocks.length > 0 && primaryBlock ? (
          <span className="hidden font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400 lg:inline">
            {primaryBlock.source === 'native'
              ? 'Testo PDF'
              : primaryBlock.source === 'ocr'
                ? 'OCR'
                : 'Aggiunto'}
          </span>
        ) : selectedImages.length > 0 && primaryImage ? (
          <span className="hidden font-mono text-xs text-emerald-700 tabular-nums dark:text-emerald-400 lg:inline">
            {imageKindLabel(primaryImage.kind)}
          </span>
        ) : null}

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white lg:hidden"
            aria-label="Chiudi pannello proprietà"
          >
            <X className="h-5 w-5" />
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto overscroll-contain p-4 pb-safe">
        {selectedBlocks.length > 0 && primaryBlock ? (
          <div className="space-y-5">
            {selectedBlocks.length === 1 ? (
              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Contenuto testuale
                  </label>
                  {primaryBlock.isDeleted && (
                    <button
                      type="button"
                      onClick={() => onRestoreBlocks(targetPageId, [primaryBlock.id])}
                      className="text-[11px] font-semibold uppercase tracking-wide text-blue-700 hover:underline dark:text-blue-400"
                    >
                      RIPRISTINA PER MODIFICARE
                    </button>
                  )}
                </div>
                <textarea
                  value={primaryBlock.text}
                  disabled={primaryBlock.isDeleted}
                  onFocus={ensureEditSession}
                  onBlur={() => {
                    editSessionStartedRef.current = false;
                  }}
                  onChange={(e) => {
                    ensureEditSession();
                    onUpdateBlocks(
                      targetPageId,
                      [primaryBlock.id],
                      { text: e.target.value, isModified: true },
                      'Modifica testo',
                      false
                    );
                  }}
                  rows={4}
                  placeholder="Inserisci il testo..."
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-base text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 disabled:bg-slate-50 disabled:text-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:placeholder:text-slate-500 dark:disabled:bg-slate-800/50 dark:disabled:text-slate-500 sm:text-sm"
                />
              </div>
            ) : (
              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Modifica testi selezionati ({orderedSelectedBlocks.length})
                  </span>
                </div>
                <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
                  {orderedSelectedBlocks.map((blk, idx) => (
                    <div key={blk.id} className="space-y-1">
                      <div className="flex items-center justify-between text-[11px] text-slate-400 dark:text-slate-500">
                        <span className="font-mono tabular-nums">Blocco {idx + 1}</span>
                        {blk.isDeleted && (
                          <button
                            type="button"
                            onClick={() => onRestoreBlocks(blk.pageId, [blk.id])}
                            className="font-semibold uppercase tracking-wide text-blue-700 hover:underline dark:text-blue-400"
                          >
                            RIPRISTINA
                          </button>
                        )}
                      </div>
                      <input
                        type="text"
                        value={blk.text}
                        disabled={blk.isDeleted}
                        onFocus={ensureEditSession}
                        onBlur={() => {
                          editSessionStartedRef.current = false;
                        }}
                        onChange={(e) => {
                          ensureEditSession();
                          onUpdateBlocks(
                            blk.pageId,
                            [blk.id],
                            { text: e.target.value, isModified: true },
                            'Modifica testo',
                            false
                          );
                        }}
                        placeholder="Inserisci il testo..."
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 disabled:bg-slate-50 disabled:text-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:disabled:bg-slate-800/50 dark:disabled:text-slate-500"
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Typography controls */}
            <div className="space-y-3 border-t border-slate-100 pt-4 dark:border-slate-800">
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300">
                Tipografia e Stile
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs text-slate-500 dark:text-slate-400">
                    Famiglia font
                  </label>
                  <select
                    value={
                      primaryBlock.useOriginalFont !== false &&
                      (primaryBlock.pdfFontName ||
                        primaryBlock.originalFontLabel ||
                        primaryBlock.pdfBaseFontName)
                        ? 'original'
                        : primaryBlock.fontFamily
                    }
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === 'original') {
                        onUpdateBlocks(
                          targetPageId,
                          selectedIds,
                          {
                            useOriginalFont: true,
                            isModified: true,
                          },
                          'Font originale'
                        );
                      } else {
                        onUpdateBlocks(
                          targetPageId,
                          selectedIds,
                          {
                            fontFamily: val as FontFamilyKind,
                            useOriginalFont: false,
                            isModified: true,
                          },
                          'Cambio font'
                        );
                      }
                    }}
                    className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-base font-medium text-slate-800 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 sm:min-h-0 sm:py-1.5 sm:text-xs"
                  >
                    {(primaryBlock.pdfFontName ||
                      primaryBlock.originalFontLabel ||
                      primaryBlock.pdfBaseFontName) && (
                      <option value="original">
                        Originale ({primaryBlock.originalFontLabel || 'Documento'})
                      </option>
                    )}
                    <option value="sans">Sans-serif (Helvetica)</option>
                    <option value="serif">Serif (Times)</option>
                    <option value="mono">Monospace (Courier)</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs text-slate-500 dark:text-slate-400">
                    Dimensione (pt)
                  </label>
                  <input
                    type="number"
                    min={4}
                    max={96}
                    step={0.5}
                    value={fontSizeInput}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setFontSizeInput(raw);
                      const val = parseFloat(raw);
                      if (!Number.isNaN(val) && val >= 4 && val <= 96) {
                        onUpdateBlocks(
                          targetPageId,
                          selectedIds,
                          { fontSize: val, isModified: true },
                          'Cambio dimensione'
                        );
                      }
                    }}
                    onBlur={() => {
                      const val = parseFloat(fontSizeInput);
                      if (Number.isNaN(val)) {
                        setFontSizeInput(String(primaryBlock.fontSize));
                      } else {
                        const clamped = Math.max(4, Math.min(96, val));
                        setFontSizeInput(String(clamped));
                        if (clamped !== primaryBlock.fontSize) {
                          onUpdateBlocks(
                            targetPageId,
                            selectedIds,
                            { fontSize: clamped, isModified: true },
                            'Cambio dimensione'
                          );
                        }
                      }
                    }}
                    className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono text-base text-slate-900 tabular-nums focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 sm:min-h-0 sm:py-1.5 sm:text-xs"
                  />
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    onUpdateBlocks(
                      targetPageId,
                      selectedIds,
                      { isBold: !primaryBlock.isBold, isModified: true },
                      'Grassetto'
                    )
                  }
                  className={`inline-flex min-h-[44px] flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-[11px] font-semibold uppercase tracking-wide shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-all duration-150 active:scale-[0.97] lg:min-h-0 lg:py-1.5 ${
                    primaryBlock.isBold
                      ? 'border-blue-500/80 bg-blue-50 text-blue-700 shadow-[0_1px_3px_rgba(37,99,235,0.12)] dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                      : 'border-slate-300/90 bg-white text-slate-700 hover:border-slate-400/80 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-slate-600 dark:hover:bg-slate-700'
                  }`}
                >
                  <Bold className="h-4 w-4 lg:h-3.5 lg:w-3.5" />
                  <span>GRASSETTO</span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    onUpdateBlocks(
                      targetPageId,
                      selectedIds,
                      { isItalic: !primaryBlock.isItalic, isModified: true },
                      'Corsivo'
                    )
                  }
                  className={`inline-flex min-h-[44px] flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-[11px] font-semibold uppercase tracking-wide shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-all duration-150 active:scale-[0.97] lg:min-h-0 lg:py-1.5 ${
                    primaryBlock.isItalic
                      ? 'border-blue-500/80 bg-blue-50 text-blue-700 shadow-[0_1px_3px_rgba(37,99,235,0.12)] dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                      : 'border-slate-300/90 bg-white text-slate-700 hover:border-slate-400/80 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-slate-600 dark:hover:bg-slate-700'
                  }`}
                >
                  <Italic className="h-4 w-4 lg:h-3.5 lg:w-3.5" />
                  <span>CORSIVO</span>
                </button>
              </div>

              {/* Color pickers */}
              <div className="grid grid-cols-2 gap-2.5 pt-1">
                <div>
                  <label className="mb-1 block text-xs text-slate-500 dark:text-slate-400">
                    Colore testo
                  </label>
                  <div className="flex min-h-[44px] items-center gap-2 rounded-lg border border-slate-300 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-800 lg:min-h-0 lg:px-2 lg:py-1">
                    <input
                      type="color"
                      value={primaryBlock.color}
                      onChange={(e) =>
                        onUpdateBlocks(
                          targetPageId,
                          selectedIds,
                          { color: e.target.value, isModified: true },
                          'Colore testo'
                        )
                      }
                      className="h-7 w-7 cursor-pointer border-0 bg-transparent p-0 lg:h-5 lg:w-6"
                    />
                    <span className="truncate font-mono text-xs text-slate-600 uppercase dark:text-slate-300">
                      {primaryBlock.color}
                    </span>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs text-slate-500 dark:text-slate-400">
                    Colore copertura
                  </label>
                  <div className="flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-300 px-2 py-1 dark:border-slate-700 dark:bg-slate-800 lg:min-h-0">
                    <input
                      type="color"
                      value={primaryBlock.backgroundColor}
                      onChange={(e) =>
                        onUpdateBlocks(
                          targetPageId,
                          selectedIds,
                          { backgroundColor: e.target.value },
                          'Colore sfondo'
                        )
                      }
                      className="h-7 w-7 cursor-pointer border-0 bg-transparent p-0 lg:h-5 lg:w-6"
                    />
                    <span className="flex-1 truncate font-mono text-xs text-slate-600 uppercase dark:text-slate-300">
                      {primaryBlock.backgroundColor}
                    </span>
                    <button
                      type="button"
                      onClick={onSampleBackgroundForSelected}
                      title="Campiona automaticamente colore sfondo dalla pagina"
                      className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded text-slate-500 hover:bg-slate-100 hover:text-blue-700 dark:text-slate-400 dark:hover:bg-slate-700 dark:hover:text-blue-400 lg:min-h-0 lg:min-w-0 lg:p-0.5"
                    >
                      <Pipette className="h-4 w-4 lg:h-3.5 lg:w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Block Actions */}
            <div className="space-y-2 border-t border-slate-100 pt-4 dark:border-slate-800">
              {selectedBlocks.length === 1 && !primaryBlock.isDeleted && (
                <button
                  type="button"
                  onClick={() => onDuplicateBlock(targetPageId, primaryBlock.id)}
                  className="flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-slate-300/90 bg-white px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-slate-700 shadow-[0_1px_2px_rgba(15,23,42,0.05)] transition-all duration-150 hover:border-slate-400/80 hover:bg-slate-50 hover:shadow-[0_2px_5px_-1px_rgba(15,23,42,0.08)] active:scale-[0.98] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-slate-600 dark:hover:bg-slate-700 whitespace-nowrap lg:min-h-0"
                >
                  <Copy className="h-4 w-4 lg:h-3.5 lg:w-3.5" />
                  <span>DUPLICA BLOCCO TESTO</span>
                </button>
              )}

              {(primaryBlock.isModified || anyDeleted) && primaryBlock.source !== 'added' && (
                <button
                  type="button"
                  onClick={() => onRestoreBlocks(targetPageId, selectedIds)}
                  className="flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-slate-300/90 bg-white px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-slate-700 shadow-[0_1px_2px_rgba(15,23,42,0.05)] transition-all duration-150 hover:border-slate-400/80 hover:bg-slate-50 hover:shadow-[0_2px_5px_-1px_rgba(15,23,42,0.08)] active:scale-[0.98] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-slate-600 dark:hover:bg-slate-700 whitespace-nowrap lg:min-h-0"
                >
                  <RotateCcw className="h-4 w-4 lg:h-3.5 lg:w-3.5" />
                  <span>RIPRISTINA TESTO ORIGINALE</span>
                </button>
              )}

              {!anyDeleted && (
                <button
                  type="button"
                  onClick={() => onDeleteBlocks(targetPageId, selectedIds)}
                  className="flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-red-200/90 bg-red-50/90 px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-red-700 shadow-[0_1px_2px_rgba(185,28,28,0.06)] transition-all duration-150 hover:border-red-300 hover:bg-red-100/90 hover:shadow-[0_2px_5px_-1px_rgba(185,28,28,0.12)] active:scale-[0.98] dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-300 dark:hover:bg-red-900/60 whitespace-nowrap lg:min-h-0"
                >
                  <Trash2 className="h-4 w-4 lg:h-3.5 lg:w-3.5" />
                  <span>
                    {selectedBlocks.length > 1
                      ? `CANCELLA ${selectedBlocks.length} BLOCCHI`
                      : 'CANCELLA QUESTO TESTO'}
                  </span>
                </button>
              )}
            </div>
          </div>
        ) : selectedImages.length > 0 && primaryImage ? (
          <div className="space-y-5">
            {/* Image Preview & Specs */}
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-700 dark:bg-slate-800/70">
              {selectedImages.length === 1 && primaryImage.imageDataUrl ? (
                <div className="mb-2.5 flex max-h-36 items-center justify-center overflow-hidden rounded-md border border-slate-200 bg-white p-2 dark:border-slate-700 dark:bg-slate-900">
                  <img
                    src={primaryImage.imageDataUrl}
                    alt="Anteprima immagine selezionata"
                    className="max-h-32 max-w-full object-contain"
                  />
                </div>
              ) : (
                <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                  <ImageIcon className="h-4 w-4" />
                  <span>
                    {selectedImages.length === 1
                      ? imageKindLabel(primaryImage.kind)
                      : `${selectedImages.length} immagini selezionate`}
                  </span>
                </div>
              )}
              <div className="space-y-1 text-[11px] text-slate-600 dark:text-slate-400">
                <div className="flex justify-between">
                  <span>Dimensioni pagina</span>
                  <span className="font-mono tabular-nums dark:text-slate-200">
                    {Math.round(primaryImage.width)} × {Math.round(primaryImage.height)} pt
                  </span>
                </div>
                {primaryImage.pixelWidth && primaryImage.pixelHeight && (
                  <div className="flex justify-between">
                    <span>Risoluzione nativa</span>
                    <span className="font-mono tabular-nums dark:text-slate-200">
                      {primaryImage.pixelWidth} × {primaryImage.pixelHeight} px
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* Position & Resize Inputs (Single Image) */}
            {selectedImages.length === 1 && onUpdateImages && !primaryImage.isDeleted && (
              <div className="space-y-3 border-t border-slate-100 pt-4 dark:border-slate-800">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300">
                    Posizione e Dimensione (pt)
                  </span>
                  <button
                    type="button"
                    onClick={() => setLockImageAspect((v) => !v)}
                    title={
                      lockImageAspect
                        ? 'Proporzioni bloccate (clicca per sbloccare)'
                        : 'Proporzioni libere (clicca per bloccare)'
                    }
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[10px] font-semibold uppercase tracking-wide transition-colors ${
                      lockImageAspect
                        ? 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                        : 'border-slate-200 bg-white text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400'
                    }`}
                  >
                    {lockImageAspect ? (
                      <Lock className="h-3 w-3" />
                    ) : (
                      <Unlock className="h-3 w-3" />
                    )}
                    <span>{lockImageAspect ? 'PROPORZIONI' : 'LIBERO'}</span>
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-500 dark:text-slate-400">
                      X (sinistra)
                    </label>
                    <input
                      type="number"
                      step={1}
                      value={imgXInput}
                      onFocus={(e) => {
                        if (!canEditImages) {
                          e.currentTarget.blur();
                          onBlockedImageEdit?.();
                          return;
                        }
                        ensureEditSession();
                      }}
                      onBlur={() => {
                        editSessionStartedRef.current = false;
                      }}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setImgXInput(raw);
                        const val = parseFloat(raw);
                        if (!Number.isNaN(val)) {
                          const clamped = Math.max(
                            0,
                            Math.min(effectivePage.width - primaryImage.width, val)
                          );
                          onUpdateImages(
                            targetPageId,
                            [primaryImage.id],
                            { x: Number(clamped.toFixed(2)), isModified: true },
                            false
                          );
                        }
                      }}
                      className="min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-sm text-slate-900 tabular-nums focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 lg:min-h-0 lg:text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-500 dark:text-slate-400">
                      Y (alto)
                    </label>
                    <input
                      type="number"
                      step={1}
                      value={imgYInput}
                      onFocus={(e) => {
                        if (!canEditImages) {
                          e.currentTarget.blur();
                          onBlockedImageEdit?.();
                          return;
                        }
                        ensureEditSession();
                      }}
                      onBlur={() => {
                        editSessionStartedRef.current = false;
                      }}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setImgYInput(raw);
                        const val = parseFloat(raw);
                        if (!Number.isNaN(val)) {
                          const clamped = Math.max(
                            0,
                            Math.min(effectivePage.height - primaryImage.height, val)
                          );
                          onUpdateImages(
                            targetPageId,
                            [primaryImage.id],
                            { y: Number(clamped.toFixed(2)), isModified: true },
                            false
                          );
                        }
                      }}
                      className="min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-sm text-slate-900 tabular-nums focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 lg:min-h-0 lg:text-xs"
                    />
                  </div>

                  {(() => {
                    const origW = primaryImage.originalRect?.width ?? primaryImage.width;
                    const origH = primaryImage.originalRect?.height ?? primaryImage.height;
                    const isThinHLine =
                      (primaryImage.id.startsWith('line_') || primaryImage.height <= 8) &&
                      primaryImage.width > primaryImage.height * 2.5;
                    const isThinVLine =
                      (primaryImage.id.startsWith('line_') || primaryImage.width <= 8) &&
                      primaryImage.height > primaryImage.width * 2.5;
                    const minImgW =
                      isThinVLine || origW <= 10 ? Math.max(0.25, Math.min(6, origW)) : 12;
                    const minImgH =
                      isThinHLine || origH <= 10 ? Math.max(0.25, Math.min(6, origH)) : 12;
                    return (
                      <>
                        <div>
                          <label className="mb-1 block text-[11px] text-slate-500 dark:text-slate-400">
                            Larghezza
                          </label>
                          <input
                            type="number"
                            min={minImgW}
                            step={minImgW < 10 ? 0.5 : 1}
                            value={imgWInput}
                            onFocus={(e) => {
                              if (!canEditImages) {
                                e.currentTarget.blur();
                                onBlockedImageEdit?.();
                                return;
                              }
                              ensureEditSession();
                            }}
                            onBlur={() => {
                              editSessionStartedRef.current = false;
                            }}
                            onChange={(e) => {
                              const raw = e.target.value;
                              setImgWInput(raw);
                              const val = parseFloat(raw);
                              if (!Number.isNaN(val) && val >= minImgW) {
                                const maxW = effectivePage.width - primaryImage.x;
                                const maxH = effectivePage.height - primaryImage.y;
                                let nextW = Math.min(maxW, val);
                                let nextH = primaryImage.height;
                                if (lockImageAspect && !isThinHLine) {
                                  const ratio =
                                    primaryImage.height / Math.max(0.1, primaryImage.width);
                                  nextH = nextW * ratio;
                                  if (nextH > maxH) {
                                    nextH = maxH;
                                    nextW = nextH / Math.max(0.01, ratio);
                                  }
                                  if (nextH < minImgH) {
                                    nextH = minImgH;
                                    nextW = nextH / Math.max(0.01, ratio);
                                  }
                                }
                                onUpdateImages(
                                  targetPageId,
                                  [primaryImage.id],
                                  {
                                    width: Number(nextW.toFixed(2)),
                                    height: Number(nextH.toFixed(2)),
                                    isModified: true,
                                  },
                                  false
                                );
                              }
                            }}
                            className="min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-sm text-slate-900 tabular-nums focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 lg:min-h-0 lg:text-xs"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] text-slate-500 dark:text-slate-400">
                            Altezza
                          </label>
                          <input
                            type="number"
                            min={minImgH}
                            step={minImgH < 10 ? 0.5 : 1}
                            value={imgHInput}
                            onFocus={(e) => {
                              if (!canEditImages) {
                                e.currentTarget.blur();
                                onBlockedImageEdit?.();
                                return;
                              }
                              ensureEditSession();
                            }}
                            onBlur={() => {
                              editSessionStartedRef.current = false;
                            }}
                            onChange={(e) => {
                              const raw = e.target.value;
                              setImgHInput(raw);
                              const val = parseFloat(raw);
                              if (!Number.isNaN(val) && val >= minImgH) {
                                const maxW = effectivePage.width - primaryImage.x;
                                const maxH = effectivePage.height - primaryImage.y;
                                let nextH = Math.min(maxH, val);
                                let nextW = primaryImage.width;
                                if (lockImageAspect && !isThinVLine) {
                                  const ratio =
                                    primaryImage.width / Math.max(0.1, primaryImage.height);
                                  nextW = nextH * ratio;
                                  if (nextW > maxW) {
                                    nextW = maxW;
                                    nextH = nextW / Math.max(0.01, ratio);
                                  }
                                  if (nextW < minImgW) {
                                    nextW = minImgW;
                                    nextH = nextW / Math.max(0.01, ratio);
                                  }
                                }
                                onUpdateImages(
                                  targetPageId,
                                  [primaryImage.id],
                                  {
                                    width: Number(nextW.toFixed(2)),
                                    height: Number(nextH.toFixed(2)),
                                    isModified: true,
                                  },
                                  false
                                );
                              }
                            }}
                            className="min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-sm text-slate-900 tabular-nums focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 lg:min-h-0 lg:text-xs"
                          />
                        </div>
                      </>
                    );
                  })()}
                </div>
              </div>
            )}

            {/* Background fill fallback control */}
            {onUpdateImages && (
              <div className="space-y-1.5 border-t border-slate-100 pt-4 dark:border-slate-800">
                <label className="block text-xs text-slate-500 dark:text-slate-400">
                  Colore copertura sfondo (se necessario)
                </label>
                <div className="flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-300 px-2 py-1 dark:border-slate-700 dark:bg-slate-800 lg:min-h-0">
                  <input
                    type="color"
                    value={primaryImage.backgroundColor || '#ffffff'}
                    onChange={(e) =>
                      onUpdateImages(
                        targetPageId,
                        selectedImgIds,
                        { backgroundColor: e.target.value },
                        true
                      )
                    }
                    className="h-7 w-7 cursor-pointer border-0 bg-transparent p-0 lg:h-5 lg:w-6"
                  />
                  <span className="flex-1 truncate font-mono text-xs text-slate-600 uppercase dark:text-slate-300">
                    {primaryImage.backgroundColor || '#ffffff'}
                  </span>
                  {onSampleBackgroundForSelectedImages && (
                    <button
                      type="button"
                      onClick={onSampleBackgroundForSelectedImages}
                      title="Campiona automaticamente colore sfondo dalla pagina"
                      className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded text-slate-500 hover:bg-slate-100 hover:text-emerald-700 dark:text-slate-400 dark:hover:bg-slate-700 dark:hover:text-emerald-400 lg:min-h-0 lg:min-w-0 lg:p-0.5"
                    >
                      <Pipette className="h-4 w-4 lg:h-3.5 lg:w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Image Actions */}
            <div className="space-y-2 border-t border-slate-100 pt-4 dark:border-slate-800">
              {anyImgModifiedOrDeleted && onRestoreImages && (
                <button
                  type="button"
                  onClick={() => onRestoreImages(targetPageId, selectedImgIds)}
                  className="flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-slate-300/90 bg-white px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-slate-700 shadow-[0_1px_2px_rgba(15,23,42,0.05)] transition-all duration-150 hover:border-slate-400/80 hover:bg-slate-50 hover:shadow-[0_2px_5px_-1px_rgba(15,23,42,0.08)] active:scale-[0.98] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-slate-600 dark:hover:bg-slate-700 whitespace-nowrap lg:min-h-0"
                >
                  <RotateCcw className="h-4 w-4 lg:h-3.5 lg:w-3.5" />
                  <span>RIPRISTINA IMMAGINE ORIGINALE</span>
                </button>
              )}

              {!allImgDeleted && onDeleteImages && (
                <button
                  type="button"
                  onClick={() => onDeleteImages(targetPageId, selectedImgIds)}
                  className="flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-red-200/90 bg-red-50/90 px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-red-700 shadow-[0_1px_2px_rgba(185,28,28,0.06)] transition-all duration-150 hover:border-red-300 hover:bg-red-100/90 hover:shadow-[0_2px_5px_-1px_rgba(185,28,28,0.12)] active:scale-[0.98] dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-300 dark:hover:bg-red-900/60 whitespace-nowrap lg:min-h-0"
                >
                  <Trash2 className="h-4 w-4 lg:h-3.5 lg:w-3.5" />
                  <span>
                    {selectedImages.length > 1
                      ? `ELIMINA ${selectedImages.length} IMMAGINI`
                      : 'ELIMINA DEFINITIVAMENTE'}
                  </span>
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-5">
            {/* Page Summary */}
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-700 dark:bg-slate-800/70">
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Stato Pagina {effectivePageIndex + 1}
              </div>
              <div className="mt-2 space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                <div className="flex justify-between">
                  <span>Dimensioni</span>
                  <span className="font-mono tabular-nums dark:text-slate-200">
                    {Math.round(effectivePage.width)} × {Math.round(effectivePage.height)} pt
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Blocchi riconosciuti</span>
                  <span className="font-mono tabular-nums dark:text-slate-200">
                    {activeBlocksOnPage.length}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Immagini riconosciute</span>
                  <span className="font-mono tabular-nums dark:text-slate-200">
                    {activeImagesOnPage.length}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Modifiche / rimozioni</span>
                  <span className="font-mono tabular-nums dark:text-slate-200">
                    {modifiedOnPageCount}
                  </span>
                </div>
              </div>
            </div>


            {/* Recognized images list */}
            {allImagesOnPage.length > 0 && (
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300">
                    Immagini riconosciute
                  </span>
                  <span className="font-mono text-xs text-slate-400 tabular-nums dark:text-slate-500">
                    {activeImagesOnPage.length}
                  </span>
                </div>
                <div className="max-h-52 space-y-1.5 overflow-y-auto pr-1 lg:space-y-1">
                  {allImagesOnPage.map((img, idx) => (
                    <div
                      key={img.id}
                      className={`flex min-h-[44px] items-center justify-between gap-2 rounded-md border px-2 py-1.5 text-xs transition-colors lg:min-h-0 ${
                        img.isDeleted
                          ? 'border-red-100 bg-red-50/40 text-red-600 line-through dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-400'
                          : img.isModified
                            ? 'border-emerald-200 bg-emerald-50/50 text-slate-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-100'
                            : 'border-transparent bg-slate-50 text-slate-700 hover:border-slate-200 hover:bg-white dark:bg-slate-800/80 dark:text-slate-200 dark:hover:border-slate-700 dark:hover:bg-slate-800'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onSelectSingleImage?.(effectivePageIndex, img.id)}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      >
                        {img.imageDataUrl ? (
                          <img
                            src={img.imageDataUrl}
                            alt={`Immagine ${idx + 1}`}
                            className="h-6 w-6 shrink-0 rounded border border-slate-200 bg-white object-contain dark:border-slate-700"
                          />
                        ) : (
                          <ImageIcon className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium">Immagine {idx + 1}</div>
                          <div className="font-mono text-[10px] text-slate-400 tabular-nums dark:text-slate-500">
                            {Math.round(img.width)} × {Math.round(img.height)} pt
                          </div>
                        </div>
                      </button>

                      {!img.isDeleted && onDeleteImages ? (
                        <button
                          type="button"
                          onClick={() => onDeleteImages(effectivePage.id, [img.id])}
                          title="Elimina definitivamente questa immagine"
                          aria-label={`Elimina immagine ${idx + 1}`}
                          className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/60 dark:hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      ) : img.isDeleted && onRestoreImages ? (
                        <button
                          type="button"
                          onClick={() => onRestoreImages(effectivePage.id, [img.id])}
                          title="Ripristina immagine"
                          aria-label={`Ripristina immagine ${idx + 1}`}
                          className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded text-amber-600 hover:bg-amber-50 dark:text-amber-400 dark:hover:bg-amber-950/60"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                        </button>
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Recognized text list */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300">
                  Testo riconosciuto nella pagina
                </span>
                <span className="font-mono text-xs text-slate-400 tabular-nums dark:text-slate-500">
                  {effectivePage.blocks.length}
                </span>
              </div>

              {effectivePage.blocks.filter(
                (b) => !(b.source === 'native' && b.originalText === '' && b.text === '')
              ).length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-200 px-3 py-6 text-center text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
                  Nessun blocco di testo rilevato. Usa OCR nella barra in basso oppure seleziona lo strumento
                  “Aggiungi testo”.
                </div>
              ) : (
                <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1 lg:space-y-1">
                  {effectivePage.blocks
                    .filter(
                      (b) => !(b.source === 'native' && b.originalText === '' && b.text === '')
                    )
                    .map((block) => (
                    <button
                      key={block.id}
                      type="button"
                      onClick={() => onSelectSingleBlock(effectivePageIndex, block.id)}
                      className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-md border px-2.5 py-2 text-left text-xs transition-colors lg:min-h-0 lg:py-1.5 ${
                        block.isDeleted
                          ? 'border-red-100 bg-red-50/40 text-red-600 line-through dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-400'
                          : block.isModified || block.source === 'added'
                            ? 'border-blue-200 bg-blue-50/40 text-slate-900 dark:border-blue-800 dark:bg-blue-950/50 dark:text-blue-100'
                            : 'border-transparent bg-slate-50 text-slate-700 hover:border-slate-200 hover:bg-white dark:bg-slate-800/80 dark:text-slate-200 dark:hover:border-slate-700 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span className="flex items-center gap-1.5 truncate">
                        {block.isDeleted ? (
                          <Eraser className="h-3.5 w-3.5 shrink-0 text-red-500 dark:text-red-400 lg:h-3 lg:w-3" />
                        ) : (
                          <Type className="h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-slate-500 lg:h-3 lg:w-3" />
                        )}
                        <span className="truncate">{block.text || '(vuoto)'}</span>
                      </span>
                      <span className="shrink-0 font-mono text-[11px] text-slate-400 tabular-nums dark:text-slate-500">
                        {Math.round(block.fontSize)}pt
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
});

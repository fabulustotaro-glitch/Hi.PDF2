import {
  Bold,
  Check,
  CheckSquare,
  Copy,
  Image as ImageIcon,
  Italic,
  Palette,
  Pencil,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { FontFamilyKind, PdfImageRegion, TextBlock } from '../types/pdf';
import { useAnchoredFloatingMenu } from '../utils/useViewportClamp';

interface QuickSelectionBarProps {
  selectedBlocks: TextBlock[];
  selectedImages?: PdfImageRegion[];
  pageIndex: number;
  totalActiveBlocksOnPage: number;
  onDeleteSelected: () => void;
  onRestoreSelected: () => void;
  onDeleteSelectedImages?: () => void;
  onRestoreSelectedImages?: () => void;
  onSelectAllOnPage: () => void;
  onClearSelection: () => void;
  onUpdateStyle: (patch: Partial<TextBlock>) => void;
  onOpenInspector?: () => void;
}

const QUICK_COLORS = ['#0f172a', '#1d4ed8', '#15803d', '#b91c1c', '#475569', '#ffffff'];

export const QuickSelectionBar: React.FC<QuickSelectionBarProps> = ({
  selectedBlocks,
  selectedImages = [],
  pageIndex,
  totalActiveBlocksOnPage,
  onDeleteSelected,
  onRestoreSelected,
  onDeleteSelectedImages,
  onRestoreSelectedImages,
  onSelectAllOnPage,
  onClearSelection,
  onUpdateStyle,
  onOpenInspector,
}) => {
  const [copied, setCopied] = useState(false);
  const [styleOpen, setStyleOpen] = useState(false);
  const primaryFontSize = selectedBlocks[0]?.fontSize;
  const primaryBlockId = selectedBlocks[0]?.id;
  const [fontSizeInput, setFontSizeInput] = useState<string>(
    primaryFontSize ? String(primaryFontSize) : '12'
  );
  const { triggerRef: styleTriggerRef, menuRef: styleMenuRef } = useAnchoredFloatingMenu<
    HTMLButtonElement,
    HTMLDivElement
  >(styleOpen, { align: 'right', fallbackWidth: 288 });

  useEffect(() => {
    if (primaryFontSize !== undefined) {
      setFontSizeInput(String(primaryFontSize));
    }
  }, [primaryBlockId, primaryFontSize]);

  useEffect(() => {
    if (selectedBlocks.length === 0) {
      setStyleOpen(false);
    }
  }, [selectedBlocks.length]);

  useEffect(() => {
    if (!styleOpen) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        (!styleTriggerRef.current || !styleTriggerRef.current.contains(target)) &&
        (!styleMenuRef.current || !styleMenuRef.current.contains(target))
      ) {
        setStyleOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setStyleOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [styleOpen, styleTriggerRef, styleMenuRef]);

  const actionBtnClass =
    'inline-flex min-h-[38px] shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200/90 bg-white px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-700 shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-colors duration-100 hover:border-slate-300 hover:bg-slate-50 hover:text-slate-950 active:scale-[0.97] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-slate-600 dark:hover:bg-slate-700 dark:hover:text-white whitespace-nowrap sm:min-h-[30px] sm:py-1';

  if (selectedBlocks.length === 0 && selectedImages.length > 0) {
    const anyImageModifiedOrDeleted = selectedImages.some(
      (img) => img.isModified || img.isDeleted
    );
    const allImagesDeleted = selectedImages.every((img) => img.isDeleted);

    return (
      <div className="absolute inset-x-0 top-0 z-30 border-b border-slate-200/90 bg-white px-3 py-1.5 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:px-4">
        <div className="mx-auto flex max-w-4xl flex-col items-center justify-center gap-1.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-center sm:gap-2.5">
          <div className="flex w-full items-center justify-between gap-2 text-xs sm:w-auto sm:justify-center">
            <div className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200/80 bg-emerald-50/80 px-2.5 py-1 dark:border-emerald-800/70 dark:bg-emerald-950/50">
              <ImageIcon className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400" />
              <span className="font-mono font-semibold text-emerald-700 tabular-nums dark:text-emerald-400">
                {selectedImages.length}{' '}
                {selectedImages.length === 1 ? 'immagine' : 'immagini'}
              </span>
              <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">
                ·
              </span>
              <span className="font-mono text-slate-500 tabular-nums dark:text-slate-400">
                Pag. {pageIndex + 1}
              </span>
            </div>

            <button
              type="button"
              onClick={onClearSelection}
              title="Deseleziona tutto"
              aria-label="Deseleziona tutto"
              className="inline-flex min-h-[38px] min-w-[38px] cursor-pointer items-center justify-center rounded-lg text-slate-500 transition-all duration-150 hover:bg-slate-100 hover:text-slate-700 active:scale-[0.95] dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200 sm:hidden"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <span aria-hidden="true" className="hidden h-4 w-px bg-slate-200 dark:bg-slate-700 sm:block" />

          <div className="flex w-full items-center justify-start gap-1.5 overflow-x-auto pb-0.5 sm:w-auto sm:flex-wrap sm:justify-center sm:overflow-visible sm:pb-0">
            {onOpenInspector && (
              <button
                type="button"
                onClick={onOpenInspector}
                className={`${actionBtnClass} border-emerald-200/90 bg-emerald-50/90 text-emerald-800 hover:border-emerald-300 hover:bg-emerald-100/80 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 dark:hover:bg-emerald-900/60 lg:hidden`}
              >
                <span
                  aria-hidden="true"
                  className="flex h-4.5 w-4.5 items-center justify-center rounded-[5px] bg-gradient-to-br from-emerald-500 to-emerald-700 text-white"
                >
                  <Pencil className="h-2.5 w-2.5" />
                </span>
                <span>DIMENSIONI</span>
              </button>
            )}

            {anyImageModifiedOrDeleted && onRestoreSelectedImages && (
              <button type="button" onClick={onRestoreSelectedImages} className={actionBtnClass}>
                <span
                  aria-hidden="true"
                  className="flex h-4.5 w-4.5 items-center justify-center rounded-[5px] bg-gradient-to-br from-amber-400 to-orange-500 text-white"
                >
                  <RotateCcw className="h-2.5 w-2.5" />
                </span>
                <span>RIPRISTINA</span>
              </button>
            )}

            {!allImagesDeleted && onDeleteSelectedImages && (
              <button
                type="button"
                onClick={onDeleteSelectedImages}
                className={`${actionBtnClass} border-red-200/90 bg-red-50/85 text-red-700 hover:border-red-300 hover:bg-red-100/80 hover:text-red-800 dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-300 dark:hover:bg-red-900/60`}
              >
                <span
                  aria-hidden="true"
                  className="flex h-4.5 w-4.5 items-center justify-center rounded-[5px] bg-gradient-to-br from-red-400 to-red-600 text-white"
                >
                  <Trash2 className="h-2.5 w-2.5" />
                </span>
                <span>
                  ELIMINA {selectedImages.length > 1 ? `(${selectedImages.length})` : ''}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={onClearSelection}
              title="Deseleziona tutto"
              aria-label="Deseleziona tutto"
              className="hidden cursor-pointer rounded-lg p-1.5 text-slate-400 transition-all duration-150 hover:bg-slate-100 hover:text-slate-700 active:scale-[0.94] dark:hover:bg-slate-800 dark:hover:text-slate-200 sm:inline-flex"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (selectedBlocks.length === 0) return null;

  const primary = selectedBlocks[0];
  const anyModifiedOrDeleted = selectedBlocks.some(
    (b) => (b.isModified || b.isDeleted) && b.source !== 'added'
  );
  const allDeleted = selectedBlocks.every((b) => b.isDeleted);

  const handleCopyText = async () => {
    const ordered = [...selectedBlocks]
      .filter((b) => !b.isDeleted)
      .sort((a, b) =>
        Math.abs(a.y - b.y) <= Math.min(a.height, b.height) * 0.55 ? a.x - b.x : a.y - b.y
      );

    let result = '';
    for (let i = 0; i < ordered.length; i++) {
      const curr = ordered[i];
      if (i > 0) {
        const prev = ordered[i - 1];
        const sameLine = Math.abs(curr.y - prev.y) <= Math.min(curr.height, prev.height) * 0.55;
        result += sameLine ? ' ' : '\n';
      }
      result += curr.text;
    }

    try {
      await navigator.clipboard.writeText(result);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard fallback ignored if blocked
    }
  };

  return (
    <div className="absolute inset-x-0 top-0 z-30 border-b border-slate-200/90 bg-white px-3 py-1.5 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:px-4">
      <div className="mx-auto flex max-w-4xl flex-col items-center justify-center gap-1.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-center sm:gap-2.5">
        <div className="flex w-full items-center justify-between gap-2 text-xs sm:w-auto sm:justify-center">
          <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200/80 bg-slate-50/90 px-2.5 py-1 dark:border-slate-700 dark:bg-slate-800">
            <span className="font-mono font-semibold text-blue-700 tabular-nums dark:text-blue-400">
              {selectedBlocks.length}{' '}
              {selectedBlocks.length === 1 ? 'blocco' : 'blocchi'}
            </span>
            <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">
              ·
            </span>
            <span className="font-mono text-slate-500 tabular-nums dark:text-slate-400">
              Pag. {pageIndex + 1}
            </span>
          </div>

          <button
            type="button"
            onClick={onClearSelection}
            title="Deseleziona tutto"
            aria-label="Deseleziona tutto"
            className="inline-flex min-h-[38px] min-w-[38px] cursor-pointer items-center justify-center rounded-lg text-slate-500 transition-all duration-150 hover:bg-slate-100 hover:text-slate-700 active:scale-[0.95] dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200 sm:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <span aria-hidden="true" className="hidden h-4 w-px bg-slate-200 dark:bg-slate-700 sm:block" />

        <div className="flex w-full items-center justify-start gap-1.5 overflow-x-auto pb-0.5 sm:w-auto sm:flex-wrap sm:justify-center sm:overflow-visible sm:pb-0">
          {onOpenInspector && (
            <button
              type="button"
              onClick={onOpenInspector}
              className={`${actionBtnClass} border-blue-200/90 bg-blue-50/90 text-blue-800 hover:border-blue-300 hover:bg-blue-100/80 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300 dark:hover:bg-blue-900/60 lg:hidden`}
            >
              <span
                aria-hidden="true"
                className="flex h-4.5 w-4.5 items-center justify-center rounded-[5px] bg-gradient-to-br from-blue-500 to-blue-700 text-white"
              >
                <Pencil className="h-2.5 w-2.5" />
              </span>
              <span>MODIFICA</span>
            </button>
          )}

          {selectedBlocks.length < totalActiveBlocksOnPage && (
            <button
              type="button"
              onClick={onSelectAllOnPage}
              className={actionBtnClass}
              title="Seleziona tutti i blocchi della pagina"
            >
              <span
                aria-hidden="true"
                className="flex h-4.5 w-4.5 items-center justify-center rounded-[5px] bg-gradient-to-br from-indigo-400 to-indigo-600 text-white"
              >
                <CheckSquare className="h-2.5 w-2.5" />
              </span>
              <span>TUTTO ({totalActiveBlocksOnPage})</span>
            </button>
          )}

          <button type="button" onClick={handleCopyText} className={actionBtnClass}>
            <span
              aria-hidden="true"
              className={`flex h-4.5 w-4.5 items-center justify-center rounded-[5px] text-white ${
                copied
                  ? 'bg-gradient-to-br from-emerald-400 to-emerald-600'
                  : 'bg-gradient-to-br from-blue-500 to-blue-700'
              }`}
            >
              {copied ? <Check className="h-2.5 w-2.5" /> : <Copy className="h-2.5 w-2.5" />}
            </span>
            <span>{copied ? 'COPIATO' : 'COPIA'}</span>
          </button>

          <div className="relative shrink-0">
            <button
              ref={styleTriggerRef}
              type="button"
              onClick={() => setStyleOpen((v) => !v)}
              className={`${actionBtnClass} ${
                styleOpen
                  ? 'border-blue-500 bg-blue-50/90 text-blue-900 ring-1 ring-blue-500/20 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-200'
                  : ''
              }`}
            >
              <span
                aria-hidden="true"
                className="flex h-4.5 w-4.5 items-center justify-center rounded-[5px] bg-gradient-to-br from-slate-600 to-slate-800 text-white"
              >
                <Palette className="h-2.5 w-2.5" />
              </span>
              <span>STILE</span>
            </button>

            {styleOpen &&
              typeof document !== 'undefined' &&
              createPortal(
                <div
                  ref={styleMenuRef}
                  className="fixed z-[70] w-72 max-w-[calc(100vw-1rem)] overflow-y-auto overscroll-contain rounded-xl border border-slate-200 bg-white p-4 shadow-xl dark:border-slate-700 dark:bg-slate-800 sm:p-3.5"
                >
                <div className="mb-3 flex items-center justify-between sm:mb-2.5">
                  <span className="text-xs font-semibold uppercase tracking-wide text-slate-900 dark:text-slate-100">
                    Stile per {selectedBlocks.length}{' '}
                    {selectedBlocks.length === 1 ? 'blocco' : 'blocchi'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setStyleOpen(false)}
                    aria-label="Chiudi menu stile"
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-700 dark:hover:text-slate-200 sm:min-h-0 sm:min-w-0 sm:p-0.5"
                  >
                    <X className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                  </button>
                </div>

                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-1 block text-[11px] text-slate-500 dark:text-slate-400">Font</label>
                      <select
                        value={
                          primary.useOriginalFont !== false &&
                          (primary.pdfFontName ||
                            primary.originalFontLabel ||
                            primary.pdfBaseFontName)
                            ? 'original'
                            : primary.fontFamily
                        }
                        onChange={(e) => {
                          const val = e.target.value;
                          if (val === 'original') {
                            onUpdateStyle({ useOriginalFont: true, isModified: true });
                          } else {
                            onUpdateStyle({
                              fontFamily: val as FontFamilyKind,
                              useOriginalFont: false,
                              isModified: true,
                            });
                          }
                        }}
                        className="min-h-[44px] w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-base text-slate-800 focus:border-blue-600 focus:outline-none dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 sm:min-h-0 sm:text-xs"
                      >
                        {(primary.pdfFontName ||
                          primary.originalFontLabel ||
                          primary.pdfBaseFontName) && (
                          <option value="original">
                            Originale ({primary.originalFontLabel || 'PDF'})
                          </option>
                        )}
                        <option value="sans">Sans-serif</option>
                        <option value="serif">Serif</option>
                        <option value="mono">Monospace</option>
                      </select>
                    </div>

                    <div>
                      <label className="mb-1 block text-[11px] text-slate-500 dark:text-slate-400">
                        Dimensione (pt)
                      </label>
                      <input
                        type="number"
                        min={6}
                        max={96}
                        step={0.5}
                        value={fontSizeInput}
                        onChange={(e) => {
                          const raw = e.target.value;
                          setFontSizeInput(raw);
                          const val = parseFloat(raw);
                          if (!Number.isNaN(val) && val >= 6 && val <= 96) {
                            onUpdateStyle({ fontSize: val, isModified: true });
                          }
                        }}
                        onBlur={() => {
                          const val = parseFloat(fontSizeInput);
                          if (Number.isNaN(val)) {
                            setFontSizeInput(String(primary.fontSize));
                          } else {
                            const clamped = Math.max(6, Math.min(96, val));
                            setFontSizeInput(String(clamped));
                            if (clamped !== primary.fontSize) {
                              onUpdateStyle({ fontSize: clamped, isModified: true });
                            }
                          }
                        }}
                        className="min-h-[44px] w-full rounded-md border border-slate-300 bg-white px-2 py-1 font-mono text-base text-slate-900 tabular-nums focus:border-blue-600 focus:outline-none dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 sm:min-h-0 sm:text-xs"
                      />
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateStyle({ isBold: !primary.isBold, isModified: true })
                      }
                      className={`inline-flex min-h-[44px] flex-1 cursor-pointer items-center justify-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wide shadow-2xs transition-all duration-150 active:scale-[0.97] sm:min-h-0 ${
                        primary.isBold
                          ? 'border-blue-500/80 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                          : 'border-slate-200 text-slate-700 hover:border-slate-300 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      <Bold className="h-3.5 w-3.5" />
                      <span>GRASSETTO</span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        onUpdateStyle({ isItalic: !primary.isItalic, isModified: true })
                      }
                      className={`inline-flex min-h-[44px] flex-1 cursor-pointer items-center justify-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wide shadow-2xs transition-all duration-150 active:scale-[0.97] sm:min-h-0 ${
                        primary.isItalic
                          ? 'border-blue-500/80 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                          : 'border-slate-200 text-slate-700 hover:border-slate-300 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      <Italic className="h-3.5 w-3.5" />
                      <span>CORSIVO</span>
                    </button>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-[11px] text-slate-500 dark:text-slate-400">
                      Colore testo
                    </label>
                    <div className="flex items-center gap-2 sm:gap-1.5">
                      {QUICK_COLORS.map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          onClick={() => onUpdateStyle({ color: hex, isModified: true })}
                          style={{ backgroundColor: hex }}
                          title={hex}
                          className={`h-8 w-8 rounded-md border transition-transform hover:scale-105 sm:h-6 sm:w-6 ${
                            primary.color.toLowerCase() === hex
                              ? 'border-blue-600 ring-2 ring-blue-600/30'
                              : 'border-slate-300 dark:border-slate-600'
                          }`}
                        />
                      ))}
                      <input
                        type="color"
                        value={primary.color}
                        onChange={(e) => onUpdateStyle({ color: e.target.value, isModified: true })}
                        className="ml-auto h-8 w-9 cursor-pointer rounded border border-slate-300 bg-transparent p-0 dark:border-slate-600 sm:h-6 sm:w-7"
                        title="Colore personalizzato"
                      />
                    </div>
                  </div>
                </div>
              </div>,
                document.body
              )}
          </div>

          {anyModifiedOrDeleted && (
            <button type="button" onClick={onRestoreSelected} className={actionBtnClass}>
              <span
                aria-hidden="true"
                className="flex h-4.5 w-4.5 items-center justify-center rounded-[5px] bg-gradient-to-br from-amber-400 to-orange-500 text-white"
              >
                <RotateCcw className="h-2.5 w-2.5" />
              </span>
              <span>RIPRISTINA</span>
            </button>
          )}

          {!allDeleted && (
            <button
              type="button"
              onClick={onDeleteSelected}
              className={`${actionBtnClass} border-red-200/90 bg-red-50/85 text-red-700 hover:border-red-300 hover:bg-red-100/80 hover:text-red-800 dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-300 dark:hover:bg-red-900/60`}
            >
              <span
                aria-hidden="true"
                className="flex h-4.5 w-4.5 items-center justify-center rounded-[5px] bg-gradient-to-br from-red-400 to-red-600 text-white"
              >
                <Trash2 className="h-2.5 w-2.5" />
              </span>
              <span>
                ELIMINA {selectedBlocks.length > 1 ? `(${selectedBlocks.length})` : ''}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={onClearSelection}
            title="Deseleziona tutto"
            aria-label="Deseleziona tutto"
            className="hidden cursor-pointer rounded-lg p-1.5 text-slate-400 transition-all duration-150 hover:bg-slate-100 hover:text-slate-700 active:scale-[0.94] dark:hover:bg-slate-800 dark:hover:text-slate-200 sm:inline-flex"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
};

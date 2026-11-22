import React from 'react';
import { ChevronLeft, X } from 'lucide-react';
import { useBackHandler } from '../lib/backStack';
import { useSwipeDownDismiss } from '../lib/useSwipeDownDismiss';
import { useBodyScrollLock } from '../lib/useBodyScrollLock';

interface SheetProps {
  onClose: () => void;
  /** What the phone's Back does (default: close), matching the header's ‹ when it has one */
  onBack?: () => void;
  /** Tailwind max-width class for the sheet, e.g. `max-w-md`. */
  maxWidthClassName?: string;
  /** Tailwind max-height class for the sheet, e.g. `max-h-[88vh]`. */
  maxHeightClassName?: string;
  /**
   * Render prop receiving the ref for the sheet's scrollable body, so swipe-down only
   * engages when that body is scrolled to the top.
   */
  children: (scrollContainerRef: (node: HTMLElement | null) => void) => React.ReactNode;
}

/**
 * Shared modal shell: backdrop, bottom sheet on mobile (dialog on desktop), and the
 * swipe-down-to-dismiss handle. Render only while open.
 */
export const Sheet: React.FC<SheetProps> = ({
  onClose,
  onBack,
  maxWidthClassName = 'max-w-md',
  maxHeightClassName = 'max-h-[88vh]',
  children,
}) => {
  useBodyScrollLock();
  useBackHandler(true, onBack ?? onClose);
  const {
    sheetStyle,
    backdropStyle,
    sheetRef,
    scrollContainerRef,
    bindSheetTouch,
    bindHandleTouch,
  } = useSwipeDownDismiss({ onClose });

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-0 sm:p-4 animate-jelly-backdrop overscroll-contain"
      style={backdropStyle}
      onClick={onClose}
    >
      <div
        ref={sheetRef}
        {...bindSheetTouch}
        style={sheetStyle}
        className={`w-full ${maxWidthClassName} ${maxHeightClassName} bg-white dark:bg-zinc-900 rounded-t-3xl sm:rounded-3xl shadow-2xl border border-zinc-200/80 dark:border-zinc-800 overflow-hidden flex flex-col animate-jelly-sheet overscroll-contain touch-manipulation`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobile Swipe-Down Handle Pill */}
        <div
          {...bindHandleTouch}
          className="w-full pt-2.5 pb-1 flex justify-center sm:hidden cursor-grab active:cursor-grabbing shrink-0 touch-none select-none"
        >
          <div className="w-10 h-1.5 rounded-full bg-zinc-300 dark:bg-zinc-700 pointer-events-none" />
        </div>

        {children(scrollContainerRef)}
      </div>
    </div>
  );
};

interface SheetHeaderProps {
  icon?: React.ReactNode;
  title: React.ReactNode;
  /** Extra content rendered after the title (e.g. a badge). */
  children?: React.ReactNode;
  onClose: () => void;
  /** Shows "‹ backLabel" on the left: back to the sheet this one was opened from */
  onBack?: () => void;
  backLabel?: string;
}

/** Standard compact header: icon + title on the left, close button on the right. */
export const SheetHeader: React.FC<SheetHeaderProps> = ({ icon, title, children, onClose, onBack, backLabel }) => (
  <div className="px-5 pt-3 sm:pt-4 pb-3 flex items-center justify-between gap-2 border-b border-zinc-100 dark:border-zinc-800 touch-none select-none">
    {onBack && <BackButton onClick={onBack} label={backLabel ?? 'Back'} />}
    <div className={`flex items-center gap-2 min-w-0 ${onBack ? 'flex-1 justify-center' : ''}`}>
      {/* With a ‹ on the left there's no room for the icon */}
      {!onBack && icon}
      <h2 className={`font-bold text-sm text-zinc-900 dark:text-zinc-100 ${onBack ? 'truncate' : ''}`}>{title}</h2>
      {children}
    </div>
    <CloseButton onClick={onClose} />
  </div>
);

export const CloseButton: React.FC<{ onClick: () => void; className?: string; iconClassName?: string }> = ({
  onClick,
  className = '-mr-1.5',
  iconClassName = 'w-4 h-4',
}) => (
  <button
    type="button"
    onClick={onClick}
    className={`p-1.5 rounded-full text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors ${className}`}
    aria-label="Close"
  >
    <X className={iconClassName} />
  </button>
);

/**
 * The top-left "‹ Label" of a sheet: back one step, undo the last answer ("Back"), or back to the
 * sheet it was opened from (that sheet's name). ✕ on the right always closes everything. The visible
 * text is small; the tap area is 44px tall.
 */
export const BackButton: React.FC<{ onClick: () => void; label: string; className?: string; labelClassName?: string }> = ({
  onClick,
  label,
  className = '-ml-2.5',
  labelClassName = 'max-w-[8rem]',
}) => (
  <button
    type="button"
    onClick={onClick}
    aria-label={label === 'Back' ? 'Back' : `Back to ${label}`}
    className={`h-11 min-w-11 pl-1 pr-2.5 -my-2 rounded-full inline-flex items-center gap-0.5 text-sm font-semibold text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-zinc-50 hover:bg-zinc-100 dark:hover:bg-zinc-800 active:scale-95 transition shrink-0 ${className}`}
  >
    <ChevronLeft className="w-5 h-5" aria-hidden="true" />
    <span className={`truncate ${labelClassName}`}>{label}</span>
  </button>
);

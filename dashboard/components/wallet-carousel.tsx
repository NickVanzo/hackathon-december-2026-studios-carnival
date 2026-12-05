"use client";

import { type MouseEvent, type ReactNode, type RefObject, useEffect, useRef } from "react";

export interface Slide {
  readonly key: string;
  readonly content: ReactNode;
}

interface Props {
  readonly slides: readonly Slide[];
  readonly index: number;
  readonly onIndex: (index: number) => void;
}

function slidesOf(track: HTMLElement): HTMLElement[] {
  return [...track.children].filter((c): c is HTMLElement => c instanceof HTMLElement);
}

/** The slide whose left edge is nearest the scroll position; the last once scrolled to the end. */
function slideAt(track: HTMLElement): number {
  const slides = slidesOf(track);
  if (track.scrollLeft >= track.scrollWidth - track.clientWidth - 1) return slides.length - 1;
  let nearest = 0;
  let nearestDistance = Number.POSITIVE_INFINITY;
  slides.forEach((slide, i) => {
    const distance = Math.abs(slide.offsetLeft - track.scrollLeft);
    if (distance < nearestDistance) {
      nearest = i;
      nearestDistance = distance;
    }
  });
  return nearest;
}

/** The slides on screen: the current one and the neighbour peeking in beside it. */
function visibleSlides(track: HTMLElement, index: number): HTMLElement[] {
  const slides = slidesOf(track);
  const peek = index === slides.length - 1 ? index - 1 : index + 1;
  return [slides[index], slides[peek]].filter((s): s is HTMLElement => s !== undefined);
}

/** Keeps the track as tall as the cards on screen, so a short pair leaves no gap below it. */
function useFitHeight(track: RefObject<HTMLDivElement | null>, index: number): void {
  useEffect(() => {
    const el = track.current;
    if (el === null) return;
    const visible = visibleSlides(el, index);
    const fit = (): void => {
      const padding = parseFloat(getComputedStyle(el).paddingBottom);
      const tallest = Math.max(0, ...visible.map((slide) => slide.offsetHeight));
      el.style.height = `${tallest + padding}px`;
    };
    fit();
    const observer = new ResizeObserver(fit);
    for (const slide of visible) observer.observe(slide);
    return () => observer.disconnect();
  }, [track, index]);
}

/** Fade the side where a neighbouring card peeks in: the right, or the left on the last slide. */
function trackClass(index: number, count: number): string {
  if (count < 2) return "carousel-track";
  return index === count - 1 ? "carousel-track fade-left" : "carousel-track fade-right";
}

/** Horizontal, swipeable carousel of wallet cards that shows the edge of the next card. */
export function WalletCarousel({ slides, index, onIndex }: Props) {
  const track = useRef<HTMLDivElement>(null);
  useFitHeight(track, index);

  useEffect(() => {
    const el = track.current;
    const slide = el === null ? undefined : slidesOf(el)[index];
    if (el === null || slide === undefined || slideAt(el) === index) return;
    el.scrollTo({ left: slide.offsetLeft });
  }, [index]);

  function onScroll(): void {
    const el = track.current;
    if (el === null) return;
    const at = slideAt(el);
    if (at !== index) onIndex(at);
  }

  return (
    <div className="carousel" aria-roledescription="carousel">
      <div ref={track} className={trackClass(index, slides.length)} onScroll={onScroll}>
        {slides.map((slide, i) => (
          <CarouselSlide
            key={slide.key}
            label={`${i + 1} of ${slides.length}`}
            active={i === index}
            onActivate={() => onIndex(i)}
          >
            {slide.content}
          </CarouselSlide>
        ))}
      </div>
      {slides.length > 1 && <CarouselNav count={slides.length} index={index} onIndex={onIndex} />}
    </div>
  );
}

/** A peeking (inactive) slide only brings itself into view when clicked. */
function CarouselSlide({
  label,
  active,
  onActivate,
  children,
}: {
  readonly label: string;
  readonly active: boolean;
  readonly onActivate: () => void;
  readonly children: ReactNode;
}) {
  function captureClick(e: MouseEvent<HTMLDivElement>): void {
    if (active) return;
    e.preventDefault();
    e.stopPropagation();
    onActivate();
  }
  return (
    <div
      className={active ? "carousel-slide" : "carousel-slide peek"}
      role="group"
      aria-roledescription="slide"
      aria-label={label}
      onClickCapture={captureClick}
    >
      {children}
    </div>
  );
}

function CarouselNav({ count, index, onIndex }: Omit<Props, "slides"> & { count: number }) {
  return (
    <div className="carousel-nav">
      <ArrowButton
        label="Previous wallet"
        disabled={index === 0}
        onClick={() => onIndex(index - 1)}
      >
        <path d="M10 4l-4 4 4 4" />
      </ArrowButton>
      {Array.from({ length: count }, (_, i) => (
        <button
          key={i}
          type="button"
          className="dot"
          aria-label={`Show wallet ${i + 1}`}
          aria-current={i === index}
          onClick={() => onIndex(i)}
        />
      ))}
      <ArrowButton
        label="Next wallet"
        disabled={index === count - 1}
        onClick={() => onIndex(index + 1)}
      >
        <path d="M6 4l4 4-4 4" />
      </ArrowButton>
    </div>
  );
}

function ArrowButton({
  label,
  disabled,
  onClick,
  children,
}: {
  readonly label: string;
  readonly disabled: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      className="icon"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor"
        strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {children}
      </svg>
    </button>
  );
}

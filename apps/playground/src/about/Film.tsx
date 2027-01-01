"use client";
import { useEffect, useRef, useState } from "react";
import styles from "./about.module.css";

/** A film without sound. It comes and plays when it is in sight, and waits for a click when somebody wants less motion. */
export function Film({ name, about, note, isSquare = false }: { name: string; about: string; /** What the film itself says, for a phone, where that is too small to read. */ note?: string; /** It is a square that stands beside something, and not a part of the page. */ isSquare?: boolean }) {
  const film = useRef<HTMLVideoElement>(null);
  /** Someone who stopped it does not want it to start again by itself. */
  const isStopped = useRef(false);
  const [isPlaying, setPlaying] = useState(false);

  useEffect(() => {
    isStopped.current = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const sight = new IntersectionObserver(
      (seen) => {
        const { isIntersecting } = seen.at(-1)!;
        if (!isIntersecting) film.current!.pause();
        else if (!isStopped.current) void film.current!.play().catch(() => {});
      },
      { threshold: 0.4 },
    );
    sight.observe(film.current!);
    return () => sight.disconnect();
  }, []);

  const press = () => {
    isStopped.current = isPlaying;
    if (isPlaying) film.current!.pause();
    else void film.current!.play().catch(() => {});
  };

  return (
    <figure className={styles.film} data-square={isSquare || undefined}>
      {/* preload controls the film itself. Lazy loading also defers its poster. */}
      <video {...{ loading: "lazy" }} ref={film} src={`/about/${name}.mp4`} poster={`/about/${name}.webp`} width={isSquare ? 800 : 1600} height={isSquare ? 800 : 900} aria-label={about} preload="none" muted loop playsInline onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} />
      <button type="button" onClick={press}>
        {isPlaying ? "Pause" : "Play"}
      </button>
      {note && <figcaption>{note}</figcaption>}
    </figure>
  );
}

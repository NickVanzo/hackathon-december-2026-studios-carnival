"use client";

import { useEffect, useRef } from "react";

import styles from "@/components/carousel/water-carousel.module.css";
import { CAROUSEL_ITEMS } from "@/components/carousel/media";
import { mountCarousel } from "@/components/carousel/scene";

/** Full-bleed 3D ring of video panels above a rippling, reflective water floor. */
export function WaterCarousel() {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (host === null) return;
    try {
      return mountCarousel(host, CAROUSEL_ITEMS);
    } catch (err) {
      console.error("Water carousel could not start (WebGL unavailable?)", err);
      return undefined;
    }
  }, []);

  return <div ref={hostRef} className={styles["stage"]} aria-hidden="true" />;
}

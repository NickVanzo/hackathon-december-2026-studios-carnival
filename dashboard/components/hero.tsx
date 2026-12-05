"use client";

import { WaterCarousel } from "@/components/carousel/water-carousel";
import styles from "@/components/hero.module.css";

interface HeroProps {
  readonly providerMissing: boolean;
  readonly error: string | null;
  readonly onConnect: () => void;
}

export function Hero({ providerMissing, error, onConnect }: HeroProps) {
  return (
    <section className={styles["hero"]}>
      <WaterCarousel />
      <div className={styles["actions"]}>
        <button
          type="button"
          className={styles["cta"]}
          disabled={providerMissing}
          onClick={onConnect}
        >
          Connect your wallet to join
        </button>
        {providerMissing && <p className={styles["note"]}>MetaMask not found</p>}
        {error !== null && <p className={styles["note"]}>{error}</p>}
      </div>
    </section>
  );
}

"use client";

import { WaterCarousel } from "@/components/carousel/water-carousel";
import styles from "@/components/hero.module.css";
import { ProjectStory } from "@/components/project-story";

interface HeroProps {
  /** Already connected: the button goes back to the dashboard instead of connecting. */
  readonly connected: boolean;
  readonly error: string | null;
  readonly onConnect: () => void;
}

export function Hero({ connected, error, onConnect }: HeroProps) {
  return (
    <div className={styles["page"]}>
      <div className={styles["backdrop"]}>
        <WaterCarousel />
        <div className={styles["veil"]} />
      </div>
      <section className={styles["hero"]}>
        <h1 className={styles["title"]}>Carnival Security</h1>
        <div className={styles["actions"]}>
          <button
            type="button"
            className={connected ? `${styles["cta"]} ${styles["compact"]}` : styles["cta"]}
            onClick={onConnect}
          >
            {connected ? "Dashboard" : "Connect your wallet to join"}
          </button>
          <p className={styles["powered"]}>Powered by MPC technology</p>
          {error !== null && <p className={styles["note"]}>{error}</p>}
        </div>
        <span className={styles["cue"]} aria-hidden="true" />
      </section>
      <ProjectStory />
    </div>
  );
}

import styles from "@/components/project-story.module.css";

interface Chapter {
  readonly eyebrow: string;
  readonly title: string;
  readonly body: string;
}

const CHAPTERS: readonly Chapter[] = [
  {
    eyebrow: "Agent",
    title: "An AI agent that trades for you.",
    body: "Claude swaps HBAR and USDC on Hedera, within limits you set.",
  },
  {
    eyebrow: "Guardrails",
    title: "Two layers of limits.",
    body: "Hard limits live on-chain in your vault. Soft limits tighten with the news and the market.",
  },
  {
    eyebrow: "Keys",
    title: "No single key.",
    body: "A 2-of-3 MPC wallet: the agent can sign, but never alone.",
  },
  {
    eyebrow: "Identity",
    title: "One name to install.",
    body: "The agent's settings are ENS records. Claude needs only the name.",
  },
  {
    eyebrow: "Record",
    title: "Every decision, on record.",
    body: "Each trade, and each blocked trade, is published to Hedera Consensus Service.",
  },
];

/** The scroll-down story under the hero: one short chapter per screen, then the sponsors. */
export function ProjectStory() {
  return (
    <div className={styles["story"]}>
      {CHAPTERS.map((chapter) => (
        <section key={chapter.eyebrow} className={styles["chapter"]}>
          <div className={styles["reveal"]}>
            <p className={styles["eyebrow"]}>{chapter.eyebrow}</p>
            <h2 className={styles["title"]}>{chapter.title}</h2>
            <p className={styles["body"]}>{chapter.body}</p>
          </div>
        </section>
      ))}
      <footer className={styles["footer"]}>
        <p className={`${styles["reveal"]} ${styles["powered"]}`}>
          Powered by <strong>Hedera</strong> and <strong>ENS</strong>
        </p>
      </footer>
    </div>
  );
}

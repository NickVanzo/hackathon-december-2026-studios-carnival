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
    body: "Claude swaps HBAR and USDC on Hedera from a vault you own. It can trade inside the limits you set, and it can never withdraw.",
  },
  {
    eyebrow: "Guardrails",
    title: "Two layers of limits.",
    body: "Hard limits live in the vault contract: a cap per trade and per day that no prompt can talk its way past. Soft limits read the news and the market before each swap, and shrink or block the trade when things look bad.",
  },
  {
    eyebrow: "Keys",
    title: "No single key.",
    body: "The wallet's key is split into three shares, and every signature needs two. The agent holds one and a co-signer holds another, so a stolen file alone signs nothing. The third is your recovery share.",
  },
  {
    eyebrow: "Identity",
    title: "A name that carries the rules.",
    body: "Each agent has an ENS name whose records hold its vault, its settings and its public key. Claude installs from the name alone, and the co-signer reads it before every signature: pause the name, and the agent stops.",
  },
  {
    eyebrow: "Record",
    title: "Every decision, on record.",
    body: "Each trade, and each trade the guardrails blocked, is published with its reason to Hedera Consensus Service, where anyone can read it and nobody can edit it.",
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
        <div className={styles["reveal"]}>
          <p className={styles["lookup"]}>
            Have an agent&apos;s name? <a href="/agent">Check its vault, limits and keys</a>, no wallet needed.
          </p>
          <p className={styles["powered"]}>
            Powered by <strong>Hedera</strong> and <strong>ENS</strong>
          </p>
        </div>
      </footer>
    </div>
  );
}

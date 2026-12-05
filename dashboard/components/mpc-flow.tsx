import styles from "@/components/mpc-flow.module.css";

/** Each share's slice of the key, as a wedge of radius 12 centred on its node. */
const AGENT_SLICE = "M 0 0 L -10.39 6 A 12 12 0 0 1 0 -12 Z";
const SIGNER_SLICE = "M 0 0 L 0 -12 A 12 12 0 0 1 10.39 6 Z";
const YOU_SLICE = "M 0 0 L 10.39 6 A 12 12 0 0 1 -10.39 6 Z";

interface ShareNodeProps {
  readonly cx: number;
  readonly cy: number;
  readonly labelY: number;
  readonly label: string;
}

/** A share holder: a thin ring with its name underneath. */
function ShareNode({ cx, cy, labelY, label }: ShareNodeProps) {
  return (
    <>
      <circle className={styles["node"]} cx={cx} cy={cy} r={24} />
      <text className={styles["label"]} x={cx} y={labelY} textAnchor="middle">
        {label}
      </text>
    </>
  );
}

interface WedgeProps {
  readonly cx: number;
  readonly cy: number;
  readonly d: string;
  readonly lit: string | undefined;
}

/** The slice of the key a share holds, filled inside its node and lit when that share signs. */
function Wedge({ cx, cy, d, lit }: WedgeProps) {
  return (
    <g className={lit} transform={`translate(${cx} ${cy})`}>
      <path className={styles["wedge"]} d={d} />
    </g>
  );
}

/** The key as three dashed 120-degree arcs with a small key glyph; never assembled. */
function Key() {
  return (
    <g className={styles["appear"]}>
      <path className={styles["key"]} d="M 197.6 162.2 A 30 30 0 0 1 221.86 120.2" />
      <path className={styles["key"]} d="M 228.14 120.2 A 30 30 0 0 1 252.4 162.2" />
      <path className={styles["key"]} d="M 249.27 167.6 A 30 30 0 0 1 200.73 167.6" />
      <g className={styles["glyph"]}>
        <circle cx={218.5} cy={150} r={3.5} />
        <path d="M 222 150 H 233 M 229 150 V 154 M 233 150 V 153" />
      </g>
    </g>
  );
}

/** The three shares, the edges between them, and their key slices. */
function Shares() {
  return (
    <g className={styles["appear"]}>
      <line className={styles["edge"]} x1={130} y1={80} x2={320} y2={80} />
      <line className={styles["edge"]} x1={130} y1={80} x2={225} y2={245} />
      <line className={styles["edge"]} x1={320} y1={80} x2={225} y2={245} />
      <ShareNode cx={130} cy={80} labelY={44} label="Agent" />
      <Wedge cx={130} cy={80} d={AGENT_SLICE} lit={styles["wedge-signer"]} />
      <ShareNode cx={320} cy={80} labelY={44} label="Co-signer" />
      <Wedge cx={320} cy={80} d={SIGNER_SLICE} lit={styles["wedge-signer"]} />
      <ShareNode cx={225} cy={245} labelY={284} label="You" />
      <Wedge cx={225} cy={245} d={YOU_SLICE} lit={styles["wedge-you"]} />
    </g>
  );
}

/** The Agent-to-Hedera route and the Hedera block the signed trade lands on. */
function Settlement() {
  return (
    <g className={styles["appear"]}>
      <line className={styles["route"]} x1={130} y1={80} x2={50} y2={200} />
      <rect className={styles["hedera"]} x={16} y={200} width={68} height={52} rx={8} />
      <text className={styles["label"]} x={50} y={230} textAnchor="middle">
        Hedera
      </text>
      <text className={styles["confirm"]} x={94} y={222}>
        ✓
      </text>
      <text className={styles["count-two"]} x={112} y={222}>
        2 of 3
      </text>
    </g>
  );
}

/** The lock on the route: the solo trade stops here, and it opens once both have signed. */
function Lock() {
  return (
    <g className={styles["appear"]}>
      <path className={styles["shackle"]} d="M 86 136 V 132 A 4 4 0 0 1 94 132 V 136" />
      <rect className={styles["lock"]} x={84} y={136} width={12} height={9} rx={2} />
      <text className={styles["deny"]} x={72} y={134} textAnchor="end">
        ✕
      </text>
      <text className={styles["count-one"]} x={72} y={152} textAnchor="end">
        1 of 3
      </text>
    </g>
  );
}

/**
 * One trade signed 2-of-3 by the agent and the co-signer, acted out by CSS keyframes on one
 * shared loop. Decorative only: the chapter text carries the meaning.
 */
export function MpcFlow() {
  return (
    <svg className={styles["flow"]} viewBox="0 0 400 320" aria-hidden="true">
      <Settlement />
      <Key />
      <Shares />
      <Lock />
      <line className={styles["link"]} x1={154} y1={80} x2={296} y2={80} />
      <text className={styles["ens"]} x={352} y={84}>
        ENS ✓
      </text>
      <path className={styles["signature"]} d="M 211 80 q 3.5 -8 7 0 t 7 0 t 7 0 t 7 0" />
      <circle className={styles["pulse-out"]} cx={154} cy={80} r={2.5} />
      <circle className={styles["pulse-back"]} cx={296} cy={80} r={2.5} />
      <circle className={styles["trade"]} cx={130} cy={80} r={3.5} />
      <circle className={styles["ring"]} cx={225} cy={245} r={34} />
      <text className={styles["recovery"]} x={267} y={250}>
        recovery
      </text>
    </svg>
  );
}

export interface CarouselItem {
  readonly src: string;
  readonly keyword: string;
  readonly tagline: string;
}

const HEDERA = "sponsored by Hedera";
const ENS = "sponsored by ENS";

export const CAROUSEL_ITEMS: readonly CarouselItem[] = [
  { src: "/videos/carnival-dance.mp4", keyword: "Safety", tagline: HEDERA },
  { src: "/videos/15990782.mp4", keyword: "Identity", tagline: ENS },
  { src: "/videos/carnival-dance.mp4", keyword: "Finality", tagline: HEDERA },
  { src: "/videos/29246600.mp4", keyword: "Clarity", tagline: ENS },
  { src: "/videos/carnival-dance.mp4", keyword: "Transparency", tagline: HEDERA },
  { src: "/videos/35665420.mp4", keyword: "Reputation", tagline: ENS },
  { src: "/videos/4175895.mp4", keyword: "Security", tagline: "powered by MPC" },
];

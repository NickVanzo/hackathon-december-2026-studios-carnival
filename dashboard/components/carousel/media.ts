export interface CarouselItem {
  readonly src: string;
  readonly keyword: string;
  readonly tagline: string;
}

const HEDERA = "sponsored by Hedera";
const ENS = "sponsored by ENS";

export const CAROUSEL_ITEMS: readonly CarouselItem[] = [
  { src: "/videos/5155583.mp4", keyword: "Safety", tagline: HEDERA },
  { src: "/videos/38214440.mp4", keyword: "Identity", tagline: ENS },
  { src: "/videos/31486758.mp4", keyword: "Finality", tagline: HEDERA },
  { src: "/videos/854701.mp4", keyword: "Clarity", tagline: ENS },
  { src: "/videos/18545188.mp4", keyword: "Transparency", tagline: HEDERA },
  { src: "/videos/33739036.mp4", keyword: "Reputation", tagline: ENS },
  { src: "/videos/31486758.mp4", keyword: "Security", tagline: "powered by MPC" },
];

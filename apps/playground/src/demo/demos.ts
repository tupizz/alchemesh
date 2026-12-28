/** The demos that a visitor can choose. The page gets a demo when somebody chooses it. */
import type { Demo } from "./demo.ts";

export interface Listed {
  id: string;
  /** What its project is called. */
  name: string;
  /** The first request, which is also what the card says. */
  ask: string;
  /** Its card has a film of five seconds beside its picture. */
  hasClip?: true;
  load: () => Promise<{ demo: Demo }>;
}

/** `npm run demo-pictures` takes the picture of each one, after a change or for a new demo. */
export const DEMOS: readonly Listed[] = [
  { id: "fifteen-people", name: "Fifteen people", ask: "15 people, each with a face of their own", hasClip: true, load: () => import("./fifteen-people.ts") },
  { id: "camper-van", name: "Camper van", ask: "A little toy camper van", load: () => import("./camper-van.ts") },
  { id: "planetary-gear", name: "Planetary gear", ask: "A planetary gear that turns, 4 to 1", load: () => import("./planetary-gear.ts") },
  { id: "bearing-holder", name: "Bearing holder", ask: "A holder for a 608 bearing, 80 mm long, with two 5.5 mm holes", load: () => import("./bearing-holder.ts") },
  { id: "park-bench", name: "Park bench", ask: "Someone waves beside a park bench", load: () => import("./park-bench.ts") },
  { id: "crossing", name: "Crossing", ask: "Someone crosses the street, waves and walks back", load: () => import("./crossing.ts") },
  { id: "filmed-talk", name: "Filmed talk", ask: "Two people talk in a café, for a video. Start with the room", load: () => import("./filmed-talk.ts") },
  { id: "tulip-field", name: "Tulip field", ask: "A field of 10,000 tulips, with a windmill", load: () => import("./tulip-field.ts") },
  { id: "robot-arm", name: "Robot arm", ask: "A robot arm that reaches for a cup", load: () => import("./robot-arm.ts") },
  { id: "bar-chart", name: "Bar chart", ask: "A chart of our visitors: Jan 140, Feb 220, Mar 310, Apr 270, May 400", load: () => import("./bar-chart.ts") },
  { id: "shop-sign", name: "Shop sign", ask: "A round shop sign from corner-cafe.svg", load: () => import("./shop-sign.ts") },
];

/** What a visitor sees before asking for more. In a tall column the first of them has the large picture. */
export const FIRST = DEMOS.slice(0, 3);

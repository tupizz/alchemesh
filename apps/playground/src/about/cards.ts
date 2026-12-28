/** The demos that have a card on the page. The van and the robot arm already stand in the workshop. */
import { DEMOS } from "../demo/demos.ts";

export const CARDS = ["fifteen-people", "crossing", "planetary-gear"].map((id) => DEMOS.find((demo) => demo.id === id)!);

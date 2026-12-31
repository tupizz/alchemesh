/** Days on which many more people come than on others, in UTC. */
const DAYS = ["2027-01-05", "2027-01-06"];

/** `day` is as in 2027-01-05. */
export const isBusy = (day: string): boolean => DAYS.includes(day);

import { Visits, type VisitsEnv } from "../../../src/visits/visits.ts";

const visits = new Visits(process.env as VisitsEnv);

export const POST = (request: Request) => visits.count(request);

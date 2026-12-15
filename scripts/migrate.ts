import { getDatabase } from "../src/db/client.ts";

getDatabase().$client.close();

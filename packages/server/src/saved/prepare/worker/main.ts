import { taskFormats } from "../../../server/drivers.js";
import { checkSelection } from "../../check/content/check.js";

import { serveJobs } from "./serve.js";

serveJobs(taskFormats, checkSelection);

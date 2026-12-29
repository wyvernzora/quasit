import * as api from "@quasit/api";

import { via } from "../api/client.js";

/** Delete the secret `name`; the server answers the same whether it held one or not. */
export const deleteSecret = (name: string) => api.deleteSecret(encodeURIComponent(name), { via });

import { request } from "../api/client.js";

/** The path of a secret the server keeps, its name escaped as one segment. */
const secretPath = (name: string) => "/secrets/" + encodeURIComponent(name);

/** Delete the secret `name`; the server answers the same whether it held one or not. */
export const deleteSecret = (name: string) => request<undefined>(secretPath(name), { method: "DELETE" });
